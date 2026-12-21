import type { OperatorCategory, PlanNode } from "../../plan-core/src/types";

export type ShowplanElement = Record<string, unknown>;
export const isShowplanElement = (value: unknown): value is ShowplanElement =>
  !!value && typeof value === "object" && !Array.isArray(value);

function category(name: string): OperatorCategory {
  if (/Join|Nested Loops|Adaptive Join/i.test(name)) return "JOIN";
  if (/Seek|Lookup|Index Scan/i.test(name)) return "INDEX_ACCESS";
  if (/Constant Scan/i.test(name)) return "OTHER";
  if (/Scan/i.test(name)) return "TABLE_SCAN";
  if (/Sort/i.test(name)) return "SORT";
  if (/Aggregate/i.test(name)) return "AGGREGATE";
  if (/Hash/i.test(name)) return "HASH";
  if (/Parallelism|Exchange/i.test(name)) return "PARALLEL";
  if (/Spool/i.test(name)) return "MATERIALIZE";
  if (/Concatenation/i.test(name)) return "APPEND";
  if (/Top/i.test(name)) return "LIMIT";
  return "OTHER";
}

// Stop at each RelOp so a child keeps its own object, counters and properties.
export function childOperators(value: unknown): ShowplanElement[] {
  if (Array.isArray(value)) return value.flatMap(childOperators);
  if (!isShowplanElement(value)) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    key === "RelOp"
      ? (Array.isArray(child) ? child : [child]).filter(isShowplanElement)
      : childOperators(child),
  );
}

export function withoutOperators(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutOperators);
  if (!isShowplanElement(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "RelOp")
      .map(([key, child]) => [key, withoutOperators(child)]),
  );
}

function localElement(
  value: unknown,
  key: string,
): ShowplanElement | undefined {
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = localElement(child, key);
      if (found) return found;
    }
  } else if (isShowplanElement(value)) {
    if (isShowplanElement(value[key])) return value[key];
    for (const [name, child] of Object.entries(value)) {
      if (name === "RelOp") continue;
      const found = localElement(child, key);
      if (found) return found;
    }
  }
}

// Native normalization uses names without the XML parser's attribute prefix.
export function stripAttributePrefixes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripAttributePrefixes);
  if (!isShowplanElement(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key.startsWith("@_") ? key.slice(2) : key,
      stripAttributePrefixes(child),
    ]),
  );
}

function estimatedMetric(
  raw: ShowplanElement,
  key: string,
): number | undefined {
  if (raw[key] === undefined) return undefined;
  const value = Number(raw[key]);
  if (!Number.isFinite(value) || value < 0)
    throw Error("Invalid SQL Server metric: " + key);
  return value;
}

function runtimeMetric(
  threads: ShowplanElement[],
  key: string,
  aggregation: "sum" | "max" = "sum",
): number | undefined {
  if (!threads.length || threads.some((thread) => thread[key] === undefined))
    return undefined;
  const values = threads.map((thread) => Number(thread[key]));
  if (values.some((value) => !Number.isFinite(value) || value < 0))
    throw Error("Invalid actual SQL Server metric.");
  return aggregation === "max"
    ? Math.max(...values)
    : values.reduce((sum, value) => sum + value, 0);
}

function actualMetrics(raw: ShowplanElement): PlanNode["actuals"] {
  const counters = localElement(
    raw,
    "RunTimeInformation",
  )?.RunTimeCountersPerThread;
  const threads = (
    Array.isArray(counters) ? counters : counters ? [counters] : []
  ).filter(isShowplanElement);
  if (!threads.length) return undefined;
  return {
    rows: runtimeMetric(threads, "ActualRows"),
    loops: runtimeMetric(threads, "ActualExecutions"),
    rowsScope: "total",
    elapsedTimeMs: runtimeMetric(threads, "ActualElapsedms", "max"),
    cpuTimeMs: runtimeMetric(threads, "ActualCPUms"),
  };
}

function accessedObject(raw: ShowplanElement): PlanNode["object"] {
  const object = localElement(raw, "Object");
  if (!object) return undefined;
  const text = (key: string) =>
    typeof object[key] === "string" ? object[key] : undefined;
  return {
    schema: text("Schema"),
    relation: text("Table"),
    index: text("Index"),
    alias: text("Alias"),
  };
}

export function normalizeOperator(raw: ShowplanElement, id: string): PlanNode {
  if (typeof raw.PhysicalOp !== "string") throw Error("Missing PhysicalOp.");
  return {
    id,
    nativeType: raw.PhysicalOp,
    label: raw.PhysicalOp,
    category: category(raw.PhysicalOp + " " + String(raw.LogicalOp ?? "")),
    object: accessedObject(raw),
    estimates: {
      totalCost: estimatedMetric(raw, "EstimatedTotalSubtreeCost"),
      rows: estimatedMetric(raw, "EstimateRows"),
      rowWidth: estimatedMetric(raw, "AvgRowSize"),
      cpuCost: estimatedMetric(raw, "EstimateCPU"),
      ioCost: estimatedMetric(raw, "EstimateIO"),
      costScope: "subtree",
    },
    actuals: actualMetrics(raw),
    properties: withoutOperators(raw) as ShowplanElement,
  };
}
