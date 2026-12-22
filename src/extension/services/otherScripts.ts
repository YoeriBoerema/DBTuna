import { resultData } from "./resultData";
import { randomUUID } from "node:crypto";
import {
  validateBatch,
  type PlanBatch,
} from "../../../packages/plan-core/src/batch";
import type { QueryResultsEvent } from "../../../packages/plan-core/src/queryResults";
import {
  safeErrorMessage,
  UserFacingError,
} from "../../../packages/plan-core/src/errors";
import type { Profile } from "../connection/profile";
import { withOtherScript } from "./otherScriptSessions";
export async function executeOtherScript(
  profile: Profile,
  password: string | undefined,
  statements: string[],
  signal: AbortSignal,
  results: (event: QueryResultsEvent) => void,
  plans: (batch: PlanBatch) => void,
  check: () => void,
  connect = withOtherScript,
) {
  const batchId = randomUUID();
  const requests = statements.map(() => randomUUID());
  const state: PlanBatch = {
    kind: "dbtuna-batch",
    schemaVersion: "1.0",
    id: batchId,
    connectionLabel: profile.name,
    items: [],
  };
  type Outcome = QueryResultsEvent extends infer E
    ? E extends QueryResultsEvent
      ? Omit<E, "requestId">
      : never
    : never;
  const emit = (index: number, event: Outcome) =>
    results({
      requestId: requests[index],
      batchId,
      statementIndex: index + 1,
      connectionLabel: profile.name,
      ...event,
    });
  statements.forEach((_sql, index) => emit(index, { status: "pending" }));
  emit(0, { status: "running" });
  let collectedIds: string[] = [];
  let index = 0,
    started = false;
  try {
    await connect(profile, password, signal, async (query) => {
      for (; index < statements.length; index++) {
        check();
        if (signal.aborted) throw new UserFacingError("Script cancelled.");
        emit(index, { status: "running" });
        const start = Date.now();
        started = true;
        const collected = await query(statements[index]);
        collectedIds = collected.results.sets.flatMap((set) =>
          set.dataId ? [set.dataId] : [],
        );
        check();
        if (signal.aborted) throw new UserFacingError("Script cancelled.");
        let planId: string | undefined;
        for (const plan of collected.plans) {
          plan.id = `${batchId}:${state.items.length + 1}`;
          plan.application.executionAvailable = false;
          plan.application.executionUnavailableReason =
            "Run the SQL from the editor to execute it.";
          try {
            const candidate = validateBatch({
              ...state,
              items: [
                ...state.items,
                {
                  index: state.items.length + 1,
                  sql: plan.query || statements[index],
                  status: "complete",
                  plan,
                },
              ],
            });
            state.items = candidate.items;
            planId ||= plan.id;
          } catch {
            /* Optional plans must fit shared budgets. */
          }
        }
        if (!planId && state.items.length < 20)
          state.items.push({
            index: state.items.length + 1,
            sql: statements[index],
            status: "skipped",
            error: "Statement completed without an available execution plan.",
          });
        plans({ ...state, items: [...state.items] });
        emit(index, {
          status: "complete",
          elapsedMs: Date.now() - start,
          results: collected.results,
          ...(planId ? { planId } : {}),
        });
        started = false;
        collectedIds = [];
      }
    });
  } catch (error) {
    collectedIds.forEach((id) => resultData.drop(id));
    if (index < statements.length)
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
    for (; index < statements.length; index++)
      emit(index, {
        status: "skipped",
        error: "Not executed because the script stopped.",
      });
  }
}
