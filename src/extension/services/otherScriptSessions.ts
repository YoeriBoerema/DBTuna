import {
  describePostgresQuery,
  collectPostgresRowsAndPlan,
} from "../connection/postgresResults";
import { preparePostgresExecution } from "../sql/executionPreparation";
import { DATA_LIMITS, resultData } from "./resultData";
import { Readable } from "node:stream";
import { Query, type Client } from "pg";
import oracledb from "oracledb";
import { randomBytes } from "node:crypto";
import { PostgresAdapter } from "../../../packages/adapter-postgres/src/postgresAdapter";
import { OracleAdapter } from "../../../packages/adapter-oracle/src/oracleAdapter";
import type { QueryPlan } from "../../../packages/plan-core/src/types";
import { DATABASE_TIMEOUTS } from "../../../packages/plan-core/src/limits";
import { withClient, clientConfig } from "../connection/postgresClient";
import {
  withOracle,
  rows,
  columns,
  runtimeColumns,
  discard,
} from "../connection/oracleClient";
import type { Profile } from "../connection/profile";
import { databaseError } from "../connection/databaseErrors";
import { ResultCollector } from "./resultCollector";
import { splitSqlBatch } from "../sql/batchSelection";
import { splitOracle, maskOracle } from "../sql/oracleSelection";
import { validateSql } from "../sql/statementSelection";
export type ScriptResult = {
  results: ResultCollector["results"];
  plans: QueryPlan[];
};
export type ScriptQuery = (sql: string) => Promise<ScriptResult>;

export function splitOtherScript(profile: Profile, sql: string) {
  if (profile.type === "postgresql") {
    const parts = splitSqlBatch(sql);
    // These are client commands, not SQL; reject before any script side effects.
    if (
      parts.some(
        (part) =>
          /^\s*\\/m.test(part) ||
          /^\s*COPY\b[\s\S]*\bFROM\s+STDIN\b/i.test(part),
      )
    )
      throw databaseError(
        Error("psql backslash commands and COPY FROM STDIN are not supported."),
      );
    return parts;
  }
  return splitOracle(sql, undefined, true).map((part) => {
    const mask = maskOracle(part).trim();
    if (
      /^(?:SPOOL|PROMPT|REM|WHENEVER|VARIABLE|EXEC(?:UTE)?|CONNECT|DISCONNECT|@)\b|^SET\s+(?:SERVEROUTPUT|DEFINE|SQLBLANKLINES|ECHO)\b/i.test(
        mask,
      )
    )
      throw databaseError(
        Error(
          "SQL*Plus client commands are not supported. Use SQL or a slash-delimited PL/SQL block.",
        ),
      );
    const block =
      /^(?:(?:<<[^<>]*>>\s*)?(?:BEGIN|DECLARE)|WITH\s+(?:FUNCTION|PROCEDURE)|CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:NON)?EDITIONABLE\s+)?(?:FUNCTION|PROCEDURE|PACKAGE|TRIGGER|TYPE|JAVA))\b/i.test(
        mask,
      );
    return block ? part : part.replace(/;\s*$/, "");
  });
}
function streamPostgres(
  client: Client,
  sql: string,
  collector: ResultCollector,
) {
  return new Promise<void>((resolve, reject) => {
    let started = false;
    const config = { text: sql, rowMode: "array" as const };
    const fieldTypes = (fields: { dataTypeID: number }[]) =>
      fields.map(
        (field) =>
          (
            ({
              16: "boolean",
              17: "binary",
              20: "bigint",
              21: "smallint",
              23: "integer",
              700: "float",
              701: "double",
              1700: "numeric",
              114: "json",
              3802: "json",
              1082: "date",
              1114: "timestamp",
              1184: "timestamp",
            }) as Record<number, string>
          )[field.dataTypeID] || "text",
      );
    const query = new Query(config, (error, result) => {
      if (error) {
        reject(databaseError(error));
        return;
      }
      if (!started && result.fields.length)
        collector.start(
          result.fields.map((field) => field.name),
          fieldTypes(result.fields),
        );
      if (result.rowCount !== null)
        collector.results.affectedRows = result.rowCount;
      resolve();
    });
    query.on("row", (values: unknown[], result) => {
      if (!started) {
        collector.start(
          (result?.fields || []).map((field) => field.name),
          fieldTypes(result?.fields || []),
        );
        started = true;
      }
      collector.row(values);
    });
    query.on("error", (error) => reject(databaseError(error)));
    client.query(query);
  });
}
export async function withOtherScript<T>(
  profile: Profile,
  password: string | undefined,
  signal: AbortSignal,
  action: (query: ScriptQuery) => Promise<T>,
  options: { liveStatistics?: boolean } = { liveStatistics: true },
) {
  if (profile.type === "postgresql")
    return withClient(
      clientConfig(profile, password),
      async (client) => {
        let transaction = "I";
        client.connection.on("readyForQuery", (message: { status: string }) => {
          transaction = message.status;
        });
        await client.query(
          `SET statement_timeout = '${DATABASE_TIMEOUTS.actualStatementMs}ms'`,
        );
        return action(async (sql) => {
          const collector = new ResultCollector(true);
          try {
            if (
              options.liveStatistics &&
              transaction === "I" &&
              !signal.aborted
            ) {
              let prepared:
                ReturnType<typeof preparePostgresExecution> | undefined;
              let fields: Awaited<ReturnType<typeof describePostgresQuery>> =
                [];
              let permitted = false;
              try {
                prepared = preparePostgresExecution({ query: sql });
                fields = await describePostgresQuery(client, prepared.sql);
                permitted =
                  (
                    await client.query(
                      "SELECT has_database_privilege(current_database(), 'TEMP') AS allowed",
                    )
                  ).rows[0].allowed === true;
              } catch {
                /* No business SQL has run; execute normally without instrumentation. */
              }
              if (prepared && fields.length && permitted) {
                await client.query("BEGIN");
                let captured:
                  | Awaited<ReturnType<typeof collectPostgresRowsAndPlan>>
                  | undefined;
                try {
                  captured = await collectPostgresRowsAndPlan(
                    client,
                    prepared.sql,
                    fields,
                    prepared.kind,
                    true,
                  );
                  await client.query("COMMIT");
                } catch (error) {
                  if (captured)
                    for (const set of captured.results.sets)
                      if (set.dataId) resultData.drop(set.dataId);
                  await client.query("ROLLBACK").catch(() => {});
                  throw error;
                }
                const plans: QueryPlan[] = [];
                try {
                  const plan = new PostgresAdapter().parse(captured.raw);
                  plan.query = sql;
                  plan.application.planKind = "actual";
                  plans.push(plan);
                } catch {
                  /* The statement succeeded; diagnostic parsing is optional. */
                }
                return { results: captured.results, plans };
              }
            }
            const notice = (message: { message?: string }) => {
              if (message.message) collector.message(message.message);
            };
            client.on("notice", notice);
            try {
              await streamPostgres(client, sql, collector);
            } finally {
              client.removeListener("notice", notice);
            }
            const plans: QueryPlan[] = [];
            // Diagnostic transactions never touch a script-owned transaction or replay SQL.
            let eligible = false;
            try {
              validateSql(sql);
              eligible = true;
            } catch {
              /* General SQL need not be explainable. */
            }
            if (
              options.liveStatistics &&
              transaction === "I" &&
              eligible &&
              !signal.aborted
            ) {
              try {
                await client.query("BEGIN READ ONLY");
                const estimate = await client.query(
                  "EXPLAIN (FORMAT JSON, VERBOSE TRUE) " + sql,
                );
                const plan = new PostgresAdapter().parse(
                  estimate.rows[0]["QUERY PLAN"],
                );
                plan.query = sql;
                plan.application.planKind = "estimated";
                plans.push(plan);
              } catch {
                /* Optional estimate is not execution success/failure. */
              } finally {
                await client.query("ROLLBACK").catch(() => {});
              }
            }
            return { results: collector.results, plans };
          } catch (error) {
            collector.dispose();
            throw error;
          }
        });
      },
      signal,
      DATABASE_TIMEOUTS.postgresActualClientMs,
      DATA_LIMITS.bytes + 1024 * 1024,
    );
  if (profile.type !== "oracle") throw Error("Unsupported script engine.");
  return withOracle(
    profile,
    password,
    async (connection, check) => {
      connection.callTimeout = DATABASE_TIMEOUTS.actualStatementMs;
      let instrumented = false;
      try {
        if (!options.liveStatistics)
          throw new Error("Instrumentation disabled");
        await rows(connection, "SELECT SQL_ID FROM V$SQL WHERE 1=0");
        await rows(
          connection,
          "SELECT ID FROM V$SQL_PLAN_STATISTICS_ALL WHERE 1=0",
        );
        await connection.execute("ALTER SESSION SET STATISTICS_LEVEL = ALL");
        instrumented = true;
      } catch {
        /* Run without diagnostic privileges. */
      }
      return action(async (sql) => {
        check();
        const prefix = `/* DBTuna_${randomBytes(12).toString("hex")} */ `;
        const collector = new ResultCollector(true);
        try {
          const result = await connection.execute<unknown[]>(
            prefix + sql,
            {},
            {
              autoCommit: true,
              resultSet: true,
              outFormat: oracledb.OUT_FORMAT_ARRAY,
              fetchArraySize: 128,
              prefetchRows: 128,
              fetchTypeHandler: (metadata) =>
                metadata.dbType === oracledb.DB_TYPE_NUMBER
                  ? { type: oracledb.STRING }
                  : undefined,
            },
          );
          const drain = async (cursor: oracledb.ResultSet<unknown[]>) => {
            try {
              collector.start(
                (cursor.metaData || []).map((field) => field.name),
                (cursor.metaData || []).map(
                  (field) => field.dbTypeName || "text",
                ),
              );
              for (;;) {
                check();
                const chunk = await cursor.getRows(128);
                for (const row of chunk) {
                  const values: unknown[] = [];
                  let lobBudget = 4 * DATA_LIMITS.cellCharacters;
                  for (const value of row) {
                    if (value instanceof Readable && lobBudget > 0) {
                      const chunks: Buffer[] = [];
                      let size = 0;
                      const limit = Math.min(
                        DATA_LIMITS.cellCharacters + 1,
                        lobBudget,
                      );
                      try {
                        for await (const chunk of value) {
                          check();
                          const part = Buffer.isBuffer(chunk)
                            ? chunk
                            : Buffer.from(String(chunk));
                          const take = part.subarray(
                            0,
                            Math.max(0, limit - size),
                          );
                          chunks.push(take);
                          size += take.length;
                          if (size >= limit) break;
                        }
                      } finally {
                        value.destroy();
                      }
                      lobBudget -= size;
                      const data = Buffer.concat(chunks);
                      values.push(
                        typeof value === "object" &&
                          "type" in value &&
                          value.type === oracledb.BLOB
                          ? data
                          : data.toString("utf8") +
                              (size >= limit ? "\n[LOB truncated]" : ""),
                      );
                    } else values.push(value);
                  }
                  collector.row(values);
                  await discard(row);
                }
                if (!chunk.length) break;
              }
            } finally {
              await cursor.close();
            }
          };
          try {
            if (result.resultSet) await drain(result.resultSet);
            if (result.rowsAffected !== undefined)
              collector.results.affectedRows = result.rowsAffected;
            for (const cursor of result.implicitResults || []) {
              if (cursor && !Array.isArray(cursor) && "getRows" in cursor)
                await drain(cursor as oracledb.ResultSet<unknown[]>);
            }
          } catch (error) {
            for (const cursor of result.implicitResults || [])
              await discard(cursor);
            throw error;
          }
          check();
          const plans: QueryPlan[] = [];
          if (instrumented)
            try {
              const cursors = await rows(
                connection,
                "SELECT SQL_ID, CHILD_NUMBER FROM V$SQL WHERE SUBSTR(SQL_TEXT, 1, :length) = :prefix AND EXECUTIONS > 0",
                { length: prefix.length, prefix },
              );
              if (cursors.length === 1) {
                const native = await rows(
                  connection,
                  `SELECT ${columns}, ${runtimeColumns} FROM V$SQL_PLAN_STATISTICS_ALL WHERE SQL_ID=:id AND CHILD_NUMBER=:child ORDER BY ID`,
                  {
                    id: cursors[0].SQL_ID as string,
                    child: cursors[0].CHILD_NUMBER as number,
                  },
                );
                if (native.length)
                  plans.push(
                    new OracleAdapter().parse({
                      kind: "dbtuna-oracle-native",
                      nativeVersion: 1,
                      query: sql,
                      version: connection.oracleServerVersionString,
                      planKind: "actual",
                      statementType:
                        maskOracle(sql)
                          .trim()
                          .match(/^\w+/)?.[0]
                          .toUpperCase() || "SELECT",
                      rows: native,
                    }),
                  );
              }
            } catch {
              /* Never replay successful SQL to obtain diagnostics. */
            }
          return { results: collector.results, plans };
        } catch (error) {
          collector.dispose();
          throw error;
        }
      });
    },
    signal,
    DATABASE_TIMEOUTS.actualStatementMs * 20,
  );
}
