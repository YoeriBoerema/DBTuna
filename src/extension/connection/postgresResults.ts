import { randomBytes } from "node:crypto";
import { Client, Query, type FieldDef } from "pg";
import { RESULT_LIMITS } from "../../../packages/plan-core/src/queryResults";
import { ResultCollector } from "../services/resultCollector";
import { bounded } from "../../../packages/plan-core/src/schema";

// Parse/Describe provides column metadata without executing the statement.
// Generated CTAS column names preserve duplicate and unnamed output columns.
export function describePostgresQuery(
  client: Client,
  sql: string,
): Promise<FieldDef[]> {
  return new Promise((resolve, reject) => {
    const query = new Query({ text: sql }, (error, result) =>
      error ? reject(error) : resolve(result.fields),
    );
    query.submit = (connection) => {
      connection.parse({ text: sql, name: "", types: [] }, false);
      connection.describe({ type: "S", name: "" }, false);
      connection.sync();
    };
    client.query(query);
  });
}

export async function collectPostgresRowsAndPlan(
  client: Client,
  sql: string,
  fields: FieldDef[],
  kind: "SELECT" | "INSERT",
  retainData = false,
) {
  const query = sql.replace(/;\s*$/, "");
  const table = "dbtuna_result_" + randomBytes(12).toString("hex");
  const names = fields.map((_field, index) => "c" + index);
  const aliases = names.length ? "(" + names.join(",") + ")" : "";
  // Store display text so pseudo-types such as record/void are supported too.
  // Each original output expression is evaluated once, before conversion.
  const display = names.map((name) => name + "::text AS " + name).join(",");
  const source =
    kind === "INSERT"
      ? `WITH dbtuna_inserted AS (${query}) SELECT ${display} FROM dbtuna_inserted AS dbtuna_source${aliases}`
      : `SELECT ${display} FROM (${query}) AS dbtuna_source${aliases}`;
  const explained = await client.query(
    `EXPLAIN (ANALYZE TRUE, BUFFERS TRUE, FORMAT JSON, VERBOSE TRUE, COSTS TRUE) CREATE TEMP TABLE ${table} ${names.length ? "(" + names.join(",") + ")" : ""} ON COMMIT DROP AS ${source}`,
  );
  let raw: unknown;
  try {
    raw = bounded(explained.rows[0]["QUERY PLAN"]);
  } catch (error) {
    if (!retainData) throw error;
  }
  const collector = new ResultCollector(retainData);
  collector.start(
    fields.map((field) => field.name),
    fields.map((field) =>
      [20, 21, 23, 700, 701, 1700].includes(field.dataTypeID)
        ? "numeric"
        : [114, 3802].includes(field.dataTypeID)
          ? "json"
          : "text",
    ),
  );
  if (retainData) {
    try {
      await new Promise<void>((resolve, reject) => {
        const config = {
          text: `SELECT ${names.join(",")} FROM pg_temp.${table} ORDER BY ctid`,
          rowMode: "array" as const,
        };
        const read = new Query(config, (error) =>
          error ? reject(error) : resolve(),
        );
        read.on("row", (values: unknown[]) => collector.row(values));
        client.query(read);
      });
      collector.results.notice =
        "Live plan timings include one-time result materialization.";
      return { raw, results: collector.results };
    } catch (error) {
      collector.dispose();
      throw error;
    }
  }
  // Only bounded previews cross the wire; the user statement already completed
  // once in CTAS. Slicing cells on the server also bounds individual text fields.
  const projection = names
    .slice(0, RESULT_LIMITS.columns)
    .map((name) => `LEFT(${name}::text, ${RESULT_LIMITS.cellCharacters + 1})`)
    .join(",");
  const preview = await client.query(`WITH preview AS MATERIALIZED (
    SELECT to_json(ARRAY[${projection}]::text[]) AS cells, ctid FROM pg_temp.${table} ORDER BY ctid LIMIT ${RESULT_LIMITS.rows + 1}
  ), sized AS (
    SELECT cells, ctid, SUM(octet_length(cells::text) + 32) OVER (ORDER BY ctid) AS bytes FROM preview
  ) SELECT cells FROM sized WHERE bytes <= ${RESULT_LIMITS.bytes} ORDER BY ctid`);
  for (const row of preview.rows) collector.row(row.cells);
  // Count stored rows without re-executing the user statement.
  const count = await client.query(
    `SELECT COUNT(*)::text AS count FROM pg_temp.${table}`,
  );
  collector.results.sets[0].rowCount = Number(count.rows[0].count);
  collector.results.sets[0].truncated ||=
    collector.results.sets[0].rowCount > collector.results.sets[0].rows.length;
  collector.results.notice =
    "PostgreSQL captures results once in a transaction-local temporary table. Plan timings include result materialization.";
  return { raw, results: collector.results };
}
