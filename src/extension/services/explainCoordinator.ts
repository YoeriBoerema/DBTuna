import { splitOtherScript, withOtherScript } from "./otherScriptSessions";
import { withSqlServer } from "../connection/sqlServerClient";
import { executeMysqlScript } from "./mysqlScripts";
import { executeOtherScript } from "./otherScripts";
import {
  executeSqlServerScript,
  splitSqlServerScript,
} from "./sqlServerScripts";
import { sameConnection, type Profile } from "../connection/profile";
import type { QueryResultsEvent } from "../../../packages/plan-core/src/queryResults";
import { UserFacingError } from "../../../packages/plan-core/src/errors";
import * as vscode from "vscode";
import type { ConnectionManager } from "../connection/connectionManager";
import type { PanelManager } from "../webview/panelManager";
import type { ExecutionManager } from "./executionManager";
import type { QueryPlan } from "../../../packages/plan-core/src/types";
import { prepareBatch, explainBatch } from "./batchExplain";
import { databaseConnector } from "../connectors/registry";
import { safeErrorMessage } from "../../../packages/plan-core/src/errors";
export class ExplainCoordinator {
  private activeBatch?: AbortController;
  private activeRun?: AbortController;
  private running = false;
  private scriptPlans = new Map<string, QueryPlan>();
  scriptPlan(id: string) {
    return this.scriptPlans.get(id);
  }
  constructor(
    private connections: ConnectionManager,
    private panels: PanelManager,
    private execution: ExecutionManager,
    private cancelAll: () => void,
    private results: (event: QueryResultsEvent) => void = () => {},
  ) {}
  cancel() {
    this.activeBatch?.abort();
    this.activeRun?.abort();
  }
  async runQuery() {
    if (this.running)
      throw new UserFacingError(
        "A query batch is already running. Finish or cancel it first.",
      );
    this.running = true;
    try {
      const profile = await this.connections.active?.();
      if (profile) {
        await this.runScript({ ...profile });
        return;
      }
    } finally {
      this.activeRun = undefined;
      this.running = false;
    }
  }
  private async runScript(profile: Profile) {
    if (!vscode.workspace.isTrusted)
      throw new UserFacingError("Trust this workspace to run SQL scripts.");
    const editor = vscode.window.activeTextEditor;
    if (!editor)
      throw new UserFacingError("Open a SQL editor to run a script.");
    const split =
      profile.type === "sqlserver"
        ? splitSqlServerScript
        : (sql: string) => splitOtherScript(profile, sql);
    const batches =
      profile.type === "mysql"
        ? []
        : split(
            editor.document.getText(
              editor.selection.isEmpty ? undefined : editor.selection,
            ),
          );
    this.cancelAll();
    const abort = new AbortController();
    this.activeRun = abort;
    const check = () => {
      const current = this.connections
        .profiles()
        .find((item) => item.id === profile.id);
      if (abort.signal.aborted) throw new UserFacingError("Script cancelled.");
      if (
        !vscode.workspace.isTrusted ||
        !current ||
        !sameConnection(profile, current)
      )
        throw new UserFacingError(
          "Workspace trust or connection changed. Run the script again after checking the connection.",
        );
    };
    check();
    const password = await this.connections.password(profile);
    check();
    const options = {
      liveStatistics: vscode.workspace
        .getConfiguration("dbtuna", editor.document.uri)
        .get<boolean>("collectLiveStatistics", false),
    };
    this.scriptPlans.clear();
    const showPlans = (
      batch: import("../../../packages/plan-core/src/batch").PlanBatch,
    ) => {
      for (const item of batch.items)
        if (item.plan) this.scriptPlans.set(item.plan.id, item.plan);
    };
    if (profile.type === "mysql") {
      await executeMysqlScript(
        profile,
        password,
        editor.document.getText(
          editor.selection.isEmpty ? undefined : editor.selection,
        ),
        abort.signal,
        this.results,
        showPlans,
        check,
        options.liveStatistics,
      );
      return;
    }
    if (profile.type === "sqlserver")
      await executeSqlServerScript(
        profile,
        password,
        batches,
        abort.signal,
        this.results,
        showPlans,
        check,
        withSqlServer,
        options,
      );
    else
      await executeOtherScript(
        profile,
        password,
        batches,
        abort.signal,
        this.results,
        showPlans,
        check,
        (p, pw, signal, action) =>
          withOtherScript(p, pw, signal, action, options),
      );
  }
  async explain(forExecution = false) {
    const { connections, panels, execution } = this;
    const cancel = this.cancelAll;

    if (!vscode.workspace.isTrusted)
      throw new UserFacingError(
        "Trust this workspace to use live database connections.",
      );
    const editor = vscode.window.activeTextEditor;
    if (!editor)
      throw new UserFacingError(
        "Click your SQL editor, select a statement, and run DBTuna: Explain Query again.",
      );
    const profile = await connections.active();
    if (!profile) return;
    const connector = databaseConnector(profile.type);
    const statements = connector.split(
      editor.document.getText(),
      editor.selection.isEmpty
        ? undefined
        : editor.document.getText(editor.selection),
    );
    const previous = panels.batch;
    cancel();
    this.activeBatch = undefined;
    if (previous)
      panels.showBatch({
        ...previous,
        items: previous.items.map((item) =>
          item.status === "pending" || item.status === "running"
            ? {
                ...item,
                status: "cancelled",
                error: "Replaced by a new Explain request.",
              }
            : item,
        ),
      });
    const batch = prepareBatch(statements, profile.type);
    if (forExecution) await panels.openInBackground(editor);
    if (!batch.items.some((item) => item.status === "pending")) {
      panels.showBatch(batch);
      return batch;
    }
    batch.connectionLabel = profile.name;
    const abort = new AbortController();
    this.activeBatch = abort;
    if (!forExecution) panels.open();
    panels.showBatch(batch);
    return await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "DBTuna: Planning queries",
        cancellable: true,
      },
      async (progress, token) => {
        const sub = token.onCancellationRequested(() => abort.abort());
        if (token.isCancellationRequested) abort.abort();
        try {
          const password = await connections.password(profile);
          let previousCompleted = 0;
          return await explainBatch(
            batch,
            async (sql, signal) => {
              const result = await connector.collectEstimated(
                profile,
                password,
                sql,
                signal,
              );
              const plans = connector.parse(result.raw);
              for (const plan of plans) {
                plan.query ||= sql;
                if (result.version) plan.database.version = result.version;
                plan.source.capturedAt = new Date().toISOString();
                plan.application.connectionLabel = profile.name;
              }
              return plans;
            },
            abort.signal,
            (update) => {
              if (this.activeBatch !== abort || !panels.isOpen) return;
              panels.showBatch(update);
              const completed = update.items.filter(
                (item) =>
                  !(item.status === "pending" || item.status === "running"),
              ).length;
              progress.report({
                message: `${completed}/${update.items.length} queries finished`,
                increment: Math.max(
                  0,
                  (100 * completed) / update.items.length - previousCompleted,
                ),
              });
              previousCompleted = (100 * completed) / update.items.length;
            },
            (plan, sourceSql) => {
              if (this.activeBatch === abort && panels.isOpen)
                execution.register(plan, profile, sourceSql);
            },
          );
        } catch (error) {
          if (this.activeBatch === abort && panels.isOpen)
            panels.showBatch({
              ...batch,
              items: batch.items.map((item) =>
                item.status === "pending"
                  ? {
                      ...item,
                      status: abort.signal.aborted ? "cancelled" : "error",
                      error: abort.signal.aborted
                        ? "Batch cancelled."
                        : safeErrorMessage(
                            error,
                            "Could not prepare database connection. Check credentials and permissions.",
                          ),
                    }
                  : item,
              ),
            });
        } finally {
          sub.dispose();
          if (this.activeBatch === abort) this.activeBatch = undefined;
        }
      },
    );
  }
}
