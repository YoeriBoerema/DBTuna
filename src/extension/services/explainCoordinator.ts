import { randomUUID } from "node:crypto";
import { UserFacingError } from "../../../packages/plan-core/src/errors";
import * as vscode from "vscode";
import type { ConnectionManager } from "../connection/connectionManager";
import type { PanelManager } from "../webview/panelManager";
import type { ExecutionManager } from "./executionManager";
import { prepareBatch, explainBatch } from "./batchExplain";
import { databaseConnector } from "../connectors/registry";
import { safeErrorMessage } from "../../../packages/plan-core/src/errors";
export class ExplainCoordinator {
  private activeBatch?: AbortController;
  constructor(
    private connections: ConnectionManager,
    private panels: PanelManager,
    private execution: ExecutionManager,
    private cancelAll: () => void,
  ) {}
  cancel() {
    this.activeBatch?.abort();
  }
  async runQuery() {
    const batch = await this.explain(true);
    if (!batch || this.panels.batch?.id !== batch.id) return;
    const item = batch.items.length === 1 ? batch.items[0] : undefined;
    if (
      item &&
      (item.status === "error" ||
        item.status === "skipped" ||
        item.status === "cancelled")
    )
      throw new UserFacingError(item.error);

    if (
      batch.items.length !== 1 ||
      batch.items[0].status !== "complete" ||
      !batch.items[0].plan
    )
      throw new UserFacingError(
        "Run Query requires one supported SELECT or INSERT. Select a single statement and try again.",
      );
    await this.execution.run(batch.items[0].plan.id, randomUUID(), true);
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
    if (forExecution && statements.length !== 1)
      throw new UserFacingError(
        "Select one statement to run and collect its results and actual plan.",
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
