import { randomUUID } from "node:crypto";
import { SqlServerAdapter } from "../../../packages/adapter-sqlserver/src/sqlServerAdapter";
import {
  validateBatch,
  type PlanBatch,
} from "../../../packages/plan-core/src/batch";
import {
  DATABASE_TIMEOUTS,
  PLAN_LIMITS,
} from "../../../packages/plan-core/src/limits";
import {
  safeErrorMessage,
  UserFacingError,
} from "../../../packages/plan-core/src/errors";
import type {
  QueryResults,
  QueryResultsEvent,
} from "../../../packages/plan-core/src/queryResults";
import type { Profile } from "../connection/profile";
import { withSqlServer } from "../connection/sqlServerClient";
import { splitTsqlBatch, maskTsql } from "../sql/sqlServerSelection";
import { ResultCollector } from "./resultCollector";

type ScriptOutcome =
  | { status: "running" | "pending" }
  | {
      status: "complete";
      results: QueryResults;
      elapsedMs: number;
      planId?: string;
    }
  | { status: "error" | "cancelled" | "skipped"; error: string };

// GO delimits server batches; never split a module body or retry executed SQL.
export function splitSqlServerScript(sql: string) {
  const batches = splitTsqlBatch(sql);
  for (const batch of batches) {
    if (/^\s*(?:GO\b|:|!!)|\$\(/im.test(maskTsql(batch)))
      throw new UserFacingError(
        "SQLCMD directives and GO repetition counts are not supported.",
      );
  }
  return batches;
}
export async function executeSqlServerScript(
  profile: Profile,
  password: string | undefined,
  batches: string[],
  signal: AbortSignal,
  results: (event: QueryResultsEvent) => void,
  plans: (batch: PlanBatch) => void,
  check: () => void,
  connect = withSqlServer,
  options: { liveStatistics?: boolean } = { liveStatistics: true },
) {
  const batchId = randomUUID();
  const requests = batches.map(() => randomUUID());
  const state: PlanBatch = {
    kind: "dbtuna-batch",
    schemaVersion: "1.0",
    id: batchId,
    connectionLabel: profile.name,
    items: [],
  };
  const emit = (index: number, event: ScriptOutcome) =>
    results({
      requestId: requests[index],
      batchId,
      statementIndex: index + 1,
      connectionLabel: profile.name,
      ...event,
    });
  batches.forEach((_sql, index) => emit(index, { status: "pending" }));
  emit(0, { status: "running" });
  let index = 0;
  let started = false;
  let collecting: ResultCollector | undefined;
  try {
    await connect(
      profile,
      password,
      async (query) => {
        check();
        // A server can deny instrumentation. This never retries business SQL.
        const permission = options.liveStatistics
          ? await query(
              "SELECT HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'SHOWPLAN')",
            ).catch(() => [])
          : [];
        if (permission[0]?.[0] === 1)
          await query("SET STATISTICS XML ON").catch(() => {});
        for (; index < batches.length; index++) {
          check();
          if (signal.aborted) throw new UserFacingError("Script cancelled.");
          emit(index, { status: "running" });
          const collector = new ResultCollector(true);
          collecting = collector;
          const start = Date.now();
          started = true;
          const rows = await query(batches[index], {
            plansOnly: true,
            results: collector,
          });
          check();
          if (signal.aborted) throw new UserFacingError("Script cancelled.");
          const documents = rows
            .flat()
            .filter(
              (value): value is string =>
                typeof value === "string" && value.includes("ShowPlanXML"),
            );
          const parsed = [];
          for (const document of documents.slice(
            0,
            PLAN_LIMITS.actualDocuments,
          )) {
            try {
              parsed.push(...new SqlServerAdapter().parseStatements(document));
            } catch {
              /* Missing/unparseable instrumentation cannot invalidate successful SQL. */
            }
          }
          let firstId: string | undefined;
          for (const plan of parsed) {
            if (state.items.length >= PLAN_LIMITS.statements) break;
            plan.id = `${batchId}:${state.items.length + 1}`;
            plan.query ||= batches[index];
            plan.application.planKind = "actual";
            plan.application.executionAvailable = false;
            plan.application.executionUnavailableReason =
              "Run the script again from the SQL editor to execute it.";
            try {
              const candidate = validateBatch({
                ...state,
                items: [
                  ...state.items,
                  {
                    index: state.items.length + 1,
                    sql: plan.query,
                    status: "complete",
                    plan,
                  },
                ],
              });
              state.items = candidate.items;
              firstId ||= plan.id;
            } catch {
              /* Optional plans must fit the shared batch budget. */
            }
          }
          if (!parsed.length && state.items.length < PLAN_LIMITS.statements)
            state.items.push({
              index: state.items.length + 1,
              sql: batches[index],
              status: "skipped",
              error: "Batch completed without an available execution plan.",
            });
          plans({ ...state, items: [...state.items] });
          emit(index, {
            status: "complete",
            elapsedMs: Date.now() - start,
            results: collector.results,
            ...(firstId ? { planId: firstId } : {}),
          });
          started = false;
          collecting = undefined;
        }
      },
      signal,
      DATABASE_TIMEOUTS.actualStatementMs,
    );
  } catch (error) {
    collecting?.dispose();
    if (index < batches.length)
      emit(index, {
        status: signal.aborted ? "cancelled" : "error",
        error:
          safeErrorMessage(error, "Script execution failed.") +
          (started
            ? " Changes may already have committed; check the database before retrying."
            : ""),
      });
    index++;
  } finally {
    for (; index < batches.length; index++)
      emit(index, {
        status: "skipped",
        error: "Not executed because the script stopped.",
      });
  }
}
