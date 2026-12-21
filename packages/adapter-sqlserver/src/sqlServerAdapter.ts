import { PLAN_LIMITS } from "../../plan-core/src/limits";
import { XMLParser, XMLValidator, XMLBuilder } from "fast-xml-parser";
import { decodeXmlValue } from "./xmlValues";
import {
  bounded,
  validate,
  type QueryPlan,
  type PlanNode,
} from "../../plan-core/src/schema";
import type { QueryPlanAdapter } from "../../adapter-sdk/src/adapter";
import {
  childOperators,
  isShowplanElement,
  normalizeOperator,
  stripAttributePrefixes,
  withoutOperators,
  type ShowplanElement,
} from "./showplanOperators";

const xmlValueOptions = {
  // Showplan adds wrapper elements around each operator in a deep join tree.
  maxNestedTags: PLAN_LIMITS.xmlDepth,
  processEntities: false,
  attributeValueProcessor: (_name: string, value: string) =>
    decodeXmlValue(value),
  tagValueProcessor: (_name: string, value: string) => decodeXmlValue(value),
};

export class SqlServerAdapter implements QueryPlanAdapter {
  readonly id = "sqlserver";
  readonly displayName = "SQL Server";
  canParse(v: unknown) {
    return typeof v === "string" && /<(?:[\w-]+:)?ShowPlanXML\b/.test(v);
  }
  private document(input: unknown): ShowplanElement {
    if (!this.canParse(input) || typeof input !== "string")
      throw Error("Expected SQL Server Showplan XML.");
    if (Buffer.byteLength(input) > PLAN_LIMITS.bytes)
      throw Error("Plan exceeds 5 MiB.");
    if (/<!DOCTYPE|<!ENTITY/i.test(input))
      throw Error("XML DTDs and entity declarations are not supported.");
    if (XMLValidator.validate(input) !== true)
      throw Error("Invalid Showplan XML.");
    const document = bounded(
      new XMLParser({
        ignoreAttributes: false,
        removeNSPrefix: true,
        parseAttributeValue: false,
        ...xmlValueOptions,
      }).parse(input),
    ) as ShowplanElement;
    const top = document.ShowPlanXML;
    if (!isShowplanElement(top)) throw Error("Missing ShowPlanXML root.");
    return top;
  }
  parseStatements(input: unknown): QueryPlan[] {
    const top = this.document(input);
    // Check the whole document before splitting; limits must not be bypassed by many statements.
    let operators = 0;
    const count = (value: unknown) => {
      for (const child of childOperators(value)) {
        if (++operators > PLAN_LIMITS.operators)
          throw Error("Maximum 1000 operators.");
        count(child);
      }
    };
    count(top);
    const statements: ShowplanElement[] = [];
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (!isShowplanElement(value)) return;
      for (const [key, child] of Object.entries(value)) {
        if (key === "StmtSimple") {
          for (const statement of Array.isArray(child) ? child : [child])
            if (
              isShowplanElement(statement) &&
              childOperators(statement).length
            )
              statements.push(statement);
        } else visit(child);
      }
    };
    visit(top);
    if (!statements.length)
      return [
        this.normalize(
          stripAttributePrefixes(top) as ShowplanElement,
          input as string,
        ),
      ];
    if (statements.length > PLAN_LIMITS.statements)
      throw Error("Explain at most 20 statements at a time.");
    const builder = new XMLBuilder({
      maxNestedTags: PLAN_LIMITS.xmlDepth,
      ignoreAttributes: false,
      suppressBooleanAttributes: false,
    });
    return statements.map((statement, index) => {
      const scoped = {
        ...top,
        "@_xmlns": "http://schemas.microsoft.com/sqlserver/2004/07/showplan",
        BatchSequence: { Batch: { Statements: { StmtSimple: statement } } },
      };
      // Serialization preserves scoped native export data; it is never reparsed for normalization.
      const plan = this.normalize(
        stripAttributePrefixes(scoped) as ShowplanElement,
        builder.build({ ShowPlanXML: scoped }),
      );
      plan.id += ":" + (index + 1);
      plan.query = String(statement["@_StatementText"] ?? "");
      plan.application.statementIndex = index + 1;
      plan.application.statementType = String(
        statement["@_StatementType"] ?? "",
      );
      return plan;
    });
  }
  parse(input: unknown): QueryPlan {
    return this.normalize(
      stripAttributePrefixes(this.document(input)) as ShowplanElement,
      input as string,
    );
  }
  private normalize(top: ShowplanElement, nativeXml: string): QueryPlan {
    const nodes: PlanNode[] = [],
      edges: QueryPlan["edges"] = [],
      roots: string[] = [];
    const walk = (raw: ShowplanElement, parent?: string) => {
      if (nodes.length >= PLAN_LIMITS.operators)
        throw Error("Maximum 1000 operators.");
      const id = String(nodes.length);
      nodes.push(normalizeOperator(raw, id));
      if (parent)
        edges.push({ id: parent + ">" + id, source: parent, target: id });
      else roots.push(id);
      for (const child of childOperators(raw)) walk(child, id);
    };
    for (const root of childOperators(top)) walk(root);
    if (!nodes.length)
      throw Error(
        "SQL Server returned no graphical operators. Temporary tables and some statement types cannot be planned without execution.",
      );
    return validate({
      schemaVersion: "1.0",
      id: "sqlserver-plan",
      database: { engine: "sqlserver", version: String(top.Build ?? "") },
      source: {
        format: "sqlserver-showplan-xml",
        synthetic: top.DBTunaSynthetic === "true",
      },
      rootNodeIds: roots,
      nodes,
      edges,
      metadata: {
        ...(withoutOperators(top) as ShowplanElement),
        costMeaning:
          "SQL Server estimated subtree cost; optimizer units, not milliseconds",
        nativeXml,
      },
    });
  }
}
