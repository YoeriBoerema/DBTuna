import { bounded, validate } from "../../plan-core/src/schema";
import { PLAN_LIMITS } from "../../plan-core/src/limits";
import type {
  QueryPlan,
  PlanNode,
  OperatorCategory,
} from "../../plan-core/src/types";
import type { QueryPlanAdapter } from "../../adapter-sdk/src/adapter";

export class MysqlAdapter implements QueryPlanAdapter {
  readonly id = "mysql";
  readonly displayName = "MySQL";
  canParse(input: unknown) {
    return (
      !!input &&
      typeof input === "object" &&
      !Array.isArray(input) &&
      "query_block" in input
    );
  }
  parse(input: unknown): QueryPlan {
    const raw = bounded(input);
    if (!this.canParse(raw))
      throw Error("MySQL plan must contain a query_block.");
    const nodes: PlanNode[] = [],
      edges: QueryPlan["edges"] = [];
    const categories: Record<string, OperatorCategory> = {
      ALL: "TABLE_SCAN",
      index: "INDEX_ACCESS",
      range: "INDEX_ACCESS",
      ref: "INDEX_ACCESS",
      eq_ref: "INDEX_ACCESS",
      const: "INDEX_ACCESS",
      system: "TABLE_SCAN",
      nested_loop: "JOIN",
      ordering_operation: "SORT",
      grouping_operation: "AGGREGATE",
      materialized_from_subquery: "MATERIALIZE",
      duplicates_removal: "AGGREGATE",
    };
    const number = (v: unknown) => {
      if (typeof v !== "string" && typeof v !== "number") return undefined;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const walk = (value: unknown, key: string, parent?: string) => {
      if (!value || typeof value !== "object") return;
      if (Array.isArray(value)) {
        value.forEach((v) => walk(v, key, parent));
        return;
      }
      const obj = value as Record<string, unknown>;
      const structural = Object.entries(obj).filter(
        ([, v]) => v !== null && typeof v === "object",
      );
      const type = typeof obj.access_type === "string" ? obj.access_type : key;
      if (nodes.length >= PLAN_LIMITS.operators)
        throw Error("Maximum plan operators exceeded.");
      const id = String(nodes.length);
      const properties = Object.fromEntries(
        Object.entries(obj).filter(
          ([name, v]) =>
            name === "cost_info" ||
            v === null ||
            typeof v !== "object" ||
            (Array.isArray(v) &&
              v.every((item) => item === null || typeof item !== "object")),
        ),
      );
      const cost = obj.cost_info as Record<string, unknown> | undefined;
      const str = (v: unknown) => (typeof v === "string" ? v : undefined);
      nodes.push({
        id,
        nativeType: type,
        label: str(obj.table_name) ? type + " " + obj.table_name : type,
        category: categories[type] || "OTHER",
        object: { relation: str(obj.table_name), index: str(obj.key) },
        estimates: {
          totalCost: number(
            cost?.query_cost ?? cost?.prefix_cost ?? cost?.read_cost,
          ),
          rows: number(obj.rows_examined_per_scan),
        },
        properties,
      });
      if (parent !== undefined)
        edges.push({
          id: parent + ">" + id,
          source: parent,
          target: id,
          relationship: key,
        });
      for (const [childKey, child] of structural) {
        if (childKey !== "cost_info") walk(child, childKey, id);
      }
    };
    walk((raw as Record<string, unknown>).query_block, "query_block");
    return validate({
      schemaVersion: "1.0",
      id: "mysql-plan",
      database: { engine: "mysql" },
      source: { format: "mysql-json", synthetic: false },
      rootNodeIds: ["0"],
      nodes,
      edges,
      application: { planKind: "estimated" },
      metadata: {},
    });
  }
}
