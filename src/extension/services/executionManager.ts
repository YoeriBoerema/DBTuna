import type {
  QueryResults,
  QueryResultsEvent,
} from "../../../packages/plan-core/src/queryResults";
import type { QueryPlan } from "../../../packages/plan-core/src/types";
import { validate } from "../../../packages/plan-core/src/schema";
import { sameConnection, type Profile } from "../connection/profile";
import type { ConnectionManager } from "../connection/connectionManager";
import { databaseConnector } from "../connectors/registry";
import type { ExtensionToWebview, ExecutionOutcome } from "../webview/messages";
import { executionQuery } from "./executionQuery";
import {
  UserFacingError,
  safeErrorMessage,
} from "../../../packages/plan-core/src/errors";
type ExecutionPlatform = {
  results?: (event: QueryResultsEvent) => void;
  trusted: () => boolean;
  confirm?: (details: {
    profile: Profile;
    sql: string;
    kind: "SELECT" | "INSERT";
  }) => Promise<boolean>;
  exportPlan: (plan: QueryPlan) => Promise<void>;
};
type ActualCollector = (
  profile: Profile,
  password: string | undefined,
  sql: string,
  signal: AbortSignal,
) => Promise<{ raw: unknown; version?: string; results?: QueryResults }>;
type ExecutionBinding = {
  plan: QueryPlan;
  profile: Profile;
  batchSql?: string;
};
type PreparedQuery = ReturnType<typeof executionQuery>;
const collectActual: ActualCollector = (profile, password, sql, signal) =>
  databaseConnector(profile.type).collectActual(profile, password, sql, signal);
export class ExecutionManager {
  private bindings = new Map<string, ExecutionBinding>();
  private actuals = new Map<string, QueryPlan>();
  private seenRequests = new Set<string>();
  private active?: { id: string; abort: AbortController };
  constructor(
    private connections: Pick<ConnectionManager, "profiles" | "password">,
    private notify: (message: ExtensionToWebview) => void,
    private isCurrent: (id: string) => boolean,
    private platform: ExecutionPlatform,
    private collect: ActualCollector = collectActual,
  ) {}
  register(plan: QueryPlan, profile: Profile, batchSql?: string) {
    if (this.bindings.has(plan.id)) return;
    try {
      const capabilities = databaseConnector(profile.type).capabilities;
      if (capabilities && !capabilities.actualPlans)
        throw new UserFacingError(
          capabilities.actualUnavailableReason ||
            "Actual plans are unavailable.",
        );
      executionQuery(plan, batchSql);
      plan.application.executionAvailable = true;
    } catch (error) {
      plan.application.executionAvailable = false;
      plan.application.executionUnavailableReason = safeErrorMessage(
        error,
        "Unsupported query.",
      );
    }
    this.bindings.set(plan.id, { plan, profile: { ...profile }, batchSql });
  }
  findActual(id: string) {
    return [...this.actuals.values()].find((plan) => plan.id === id);
  }
  cancel(id?: string) {
    if (!id || this.active?.id === id) this.active?.abort.abort();
  }
  reset() {
    this.cancel();
    this.bindings.clear();
    this.actuals.clear();
    this.seenRequests.clear();
  }
  async export(planId: string) {
    const plan = this.actuals.get(planId);
    if (!plan || !this.isCurrent(planId)) return;
    await this.platform.exportPlan(plan);
  }
  private requireTrust() {
    if (!this.platform.trusted())
      throw new UserFacingError("Trust the workspace before executing SQL.");
  }
  private requireBinding(planId: string, expected?: ExecutionBinding) {
    const binding = this.bindings.get(planId);
    if (
      !binding ||
      (expected && binding !== expected) ||
      !this.isCurrent(planId)
    )
      throw new UserFacingError(
        "Run Explain again to enable execution on this live connection.",
      );
    return binding;
  }
  private requireCurrentProfile(
    binding: ExecutionBinding,
    changedMessage: string,
  ) {
    const profile = this.connections
      .profiles()
      .find((profile) => profile.id === binding.profile.id);
    if (!profile || !sameConnection(profile, binding.profile))
      throw new UserFacingError(changedMessage);
    return profile;
  }
  private assertStillAuthorized(
    planId: string,
    binding: ExecutionBinding,
    query: PreparedQuery,
    signal: AbortSignal,
  ) {
    if (signal.aborted)
      throw new UserFacingError("Execution cancelled before starting.");
    this.requireTrust();
    this.requireBinding(planId, binding);
    this.requireCurrentProfile(
      binding,
      "The connection changed. Run Explain again.",
    );
    const prepared = executionQuery(binding.plan, binding.batchSql);
    if (prepared.sql !== query.sql || prepared.kind !== query.kind)
      throw new UserFacingError("The query changed. Run Explain again.");
  }
  private prepareActualPlan(
    result: Awaited<ReturnType<ActualCollector>>,
    details: {
      estimated: QueryPlan;
      profile: Profile;
      kind: PreparedQuery["kind"];
      id: string;
      elapsedMs: number;
    },
    signal: AbortSignal,
  ) {
    const { estimated, profile, kind, id, elapsedMs } = details;
    const actual = databaseConnector(profile.type).selectActual(
      result.raw,
      estimated,
      kind,
    );
    if (signal.aborted) throw new UserFacingError("Execution cancelled.");
    if (!actual.nodes.some((node) => node.actuals))
      throw new UserFacingError(
        "Query ran but no actual runtime counters were returned.",
      );
    actual.id = id;
    actual.query = estimated.query;
    actual.application.planKind = "actual";
    actual.application.clientElapsedMs = elapsedMs;
    actual.application.connectionLabel = profile.name;
    actual.source.capturedAt = new Date().toISOString();
    if (result.version) actual.database.version = result.version;
    validate(actual);
    return actual;
  }
  async run(
    planId: string,
    requestId: string,
    hostInitiated = false,
    batch?: { batchId: string; statementIndex: number },
  ): Promise<boolean> {
    if (this.seenRequests.has(requestId)) return false;
    this.seenRequests.add(requestId);
    if (this.active) {
      this.platform.results?.({
        requestId,
        planId,
        ...batch,
        status: "error",
        error: "Another query execution is pending. Finish or cancel it first.",
      });
      this.notify({
        type: "EXECUTION_RESULT",
        planId,
        requestId,
        status: "error",
        error: "Another query execution is pending. Finish or cancel it first.",
      });
      return false;
    }
    const abort = new AbortController();
    this.active = { id: requestId, abort };
    let started = false;
    let connectionLabel: string | undefined;
    const notify = (change: ExecutionOutcome) => {
      this.notify({ type: "EXECUTION_RESULT", planId, requestId, ...change });
      if (change.status !== "complete")
        this.platform.results?.({
          requestId,
          connectionLabel,
          planId,
          ...batch,
          ...change,
        });
    };
    try {
      this.requireTrust();
      const binding = this.requireBinding(planId);
      const profile = this.requireCurrentProfile(
        binding,
        "The connection changed. Run Explain again before executing.",
      );
      connectionLabel = profile.name;
      const query = executionQuery(binding.plan, binding.batchSql);
      if (
        this.platform.confirm &&
        !(await this.platform.confirm({ profile: { ...profile }, ...query }))
      ) {
        notify({ status: "cancelled", error: "Execution was not approved." });
        return false;
      }
      // Revalidate the live binding before and after asynchronous credential retrieval.
      this.assertStillAuthorized(planId, binding, query, abort.signal);
      const password = await this.connections.password(profile);
      this.assertStillAuthorized(planId, binding, query, abort.signal);
      notify({
        status: "running",
        ...(hostInitiated ? { hostInitiated: true } : {}),
      });
      const start = Date.now();
      started = true;
      const result = await this.collect(
        profile,
        password,
        query.sql,
        abort.signal,
      );
      const elapsedMs = Date.now() - start;
      const actual = this.prepareActualPlan(
        result,
        {
          estimated: binding.plan,
          profile,
          kind: query.kind,
          id: `${planId}:actual:${requestId}`,
          elapsedMs,
        },
        abort.signal,
      );
      this.actuals.set(planId, actual);
      notify({ status: "complete", actualPlan: actual, elapsedMs });
      this.platform.results?.({
        requestId,
        connectionLabel,
        planId,
        ...batch,
        status: "complete",
        elapsedMs,
        results: result.results ?? { sets: [] },
      });
      return true;
    } catch (error) {
      notify({
        status: abort.signal.aborted ? "cancelled" : "error",
        error:
          safeErrorMessage(
            error,
            "Execution failed. Check SQL syntax, connection settings and database permissions.",
          ) +
          (started
            ? " Data may already have changed, even if the plan was not collected. Check the database before retrying."
            : ""),
      });
      return false;
    } finally {
      if (this.active?.abort === abort) this.active = undefined;
    }
  }
  dispose() {
    this.reset();
  }
}
