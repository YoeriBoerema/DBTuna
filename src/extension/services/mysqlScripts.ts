import { randomUUID } from "node:crypto";
import type { PlanBatch } from "../../../packages/plan-core/src/batch";
import type { QueryResultsEvent } from "../../../packages/plan-core/src/queryResults";
import { validateBatch } from "../../../packages/plan-core/src/batch";
import {
  safeErrorMessage,
  UserFacingError,
} from "../../../packages/plan-core/src/errors";
import type { Profile } from "../connection/profile";
import { mysqlRows, withMysql } from "../connection/mysqlClient";
import { MysqlScript, mysqlMode, mysqlExplainable } from "../sql/mysqlScript";
import { MysqlAdapter } from "../../../packages/adapter-mysql/src/mysqlAdapter";
import { streamMysql } from "./mysqlResults";
import { ResultCollector } from "./resultCollector";
import { DATABASE_TIMEOUTS } from "../../../packages/plan-core/src/limits";

function statementHead(sql: string) {
  return sql.replace(
    /^(?:\s|#[^\n]*(?:\n|$)|--[\s\x00-\x1f][^\n]*(?:\n|$)|\/\*(?![!])[\s\S]*?\*\/)+/,
    "",
  );
}

export async function executeMysqlScript(
  profile: Profile,
  password: string | undefined,
  source: string,
  signal: AbortSignal,
  results: (event: QueryResultsEvent) => void,
  plans: (batch: PlanBatch) => void,
  check: () => void,
  liveStatistics: boolean,
) {
  const script = new MysqlScript(source),
    batchId = randomUUID();
  const deadline = new AbortController();
  const runSignal = AbortSignal.any([signal, deadline.signal]);
  const batch: PlanBatch = {
    kind: "dbtuna-batch",
    schemaVersion: "1.0",
    id: batchId,
    connectionLabel: profile.name,
    items: [],
  };
  let index = 0,
    requestId = "",
    started = false,
    transaction = false,
    mode = mysqlMode(""),
    canScanRemainder = false,
    pending = false;
  type Outcome = QueryResultsEvent extends infer E
    ? E extends QueryResultsEvent
      ? Omit<E, "requestId">
      : never
    : never;
  const emit = (event: Outcome) =>
    results({
      ...event,
      requestId,
      batchId,
      statementIndex: index,
      connectionLabel: profile.name,
    } as QueryResultsEvent);
  try {
    await withMysql(
      profile,
      password,
      runSignal,
      async (connection) => {
        const readMode = async () =>
          mysqlMode(
            String(
              (await mysqlRows(connection, "SELECT @@SESSION.sql_mode"))[0][0],
            ),
          );
        mode = await readMode();
        canScanRemainder = true;
        for (;;) {
          check();
          if (signal.aborted) throw new UserFacingError("Script cancelled.");
          const sql = script.next(mode);
          if (sql === undefined) break;
          if (index >= 20)
            throw new UserFacingError(
              "Scripts support at most 20 statements. Earlier statements may have executed.",
            );
          index++;
          requestId = randomUUID();
          pending = true;
          const head = statementHead(sql);
          if (
            /^SET\b/i.test(head) &&
            /\b(?:NAMES|CHARACTER\s+SET|character_set_client|character_set_connection|character_set_results)\b/i.test(
              head,
            )
          )
            throw new UserFacingError(
              "Changing the connection character set is unsupported. Remaining statements were not run.",
            );
          canScanRemainder =
            !(/^SET\b/i.test(head) && /\bsql_mode\b/i.test(head)) &&
            !/\/\*!/.test(sql);
          emit({ status: "running" });
          const collector = new ResultCollector(true),
            start = Date.now();
          const timer = setTimeout(
            () => deadline.abort(),
            DATABASE_TIMEOUTS.actualStatementMs,
          );
          timer.unref();
          started = true;
          try {
            await streamMysql(connection, sql, collector);
            clearTimeout(timer);
            if (runSignal.aborted)
              throw new UserFacingError("Script cancelled.");
            check();
            const elapsedMs = Date.now() - start;
            let planId: string | undefined;
            // Conservatively suppress diagnostics after transaction-control statements.
            if (
              /^(?:BEGIN|START\s+TRANSACTION|SAVEPOINT|COMMIT|ROLLBACK|RELEASE\s+SAVEPOINT|CALL)\b/i.test(
                head,
              ) ||
              (/^SET\b/i.test(head) &&
                /\b(?:autocommit|transaction)\b/i.test(head)) ||
              /\/\*!/.test(sql)
            )
              transaction = true;
            if (liveStatistics && !transaction && !signal.aborted) {
              try {
                mysqlExplainable(sql);
                const rows = await mysqlRows(
                  connection,
                  "EXPLAIN FORMAT=JSON " + sql,
                  [],
                  DATABASE_TIMEOUTS.estimateStatementMs,
                );
                const plan = new MysqlAdapter().parse(rows[0][0]);
                plan.query = sql;
                plan.id = batchId + ":" + (batch.items.length + 1);
                plan.application.executionAvailable = false;
                plan.application.executionUnavailableReason =
                  "Run SQL from the editor.";
                const candidate = validateBatch({
                  ...batch,
                  items: [
                    ...batch.items,
                    {
                      index: batch.items.length + 1,
                      sql,
                      status: "complete",
                      plan,
                    },
                  ],
                });
                batch.items = candidate.items;
                planId = plan.id;
                plans({ ...batch, items: [...batch.items] });
              } catch {
                /* Optional estimates never change execution success. */
              }
            }
            if (runSignal.aborted)
              throw new UserFacingError("Script cancelled.");
            emit({
              status: "complete",
              results: collector.results,
              elapsedMs,
              ...(planId ? { planId } : {}),
            });
            started = false;
            pending = false;
            if (
              (/\b(?:sql_mode|character_set_client)\b/i.test(sql) &&
                /^SET\b/i.test(head)) ||
              /\/\*!/.test(sql)
            ) {
              if (/\bcharacter_set_client\b/i.test(sql))
                throw new UserFacingError(
                  "Changing character_set_client is unsupported. Remaining statements were not run.",
                );
              mode = await readMode();
            }
            canScanRemainder = true;
          } catch (error) {
            collector.dispose();
            throw error;
          } finally {
            clearTimeout(timer);
          }
        }
      },
      20 * 35000,
    );
  } catch (error) {
    if (!pending) {
      index++;
      requestId = randomUUID();
    }
    emit({
      status: signal.aborted ? "cancelled" : "error",
      error:
        (deadline.signal.aborted && !signal.aborted
          ? "MySQL statement timed out."
          : safeErrorMessage(error, "MySQL script failed.")) +
        (started
          ? " Changes may already have committed; check the database before retrying."
          : ""),
    });
    if (canScanRemainder) {
      try {
        while (index < 20 && script.next(mode) !== undefined) {
          index++;
          requestId = randomUUID();
          emit({
            status: "skipped",
            error: "Not executed because the script stopped.",
          });
        }
      } catch {
        // The remainder may contain invalid client syntax.
      }
    }
  }
}
