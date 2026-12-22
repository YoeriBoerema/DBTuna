import { snapshotPlan } from "../../../packages/plan-core/src/snapshots";
import { doomHtml } from "./doomHtml";
import * as vscode from "vscode";
import { randomBytes } from "node:crypto";
import type { QueryPlan } from "../../../packages/plan-core/src/types";
import type { PlanBatch } from "../../../packages/plan-core/src/batch";
import {
  webviewMessageSchema,
  type ExtensionToWebview,
  type ExecutionResult,
  type WebviewToExtension,
} from "./messages";
export class PanelManager implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private focusedPlan?: string;
  private ready = false;
  private doomActive = false;
  private state?: ExtensionToWebview;
  private executions = new Map<
    string,
    { start: ExecutionResult; latest: ExecutionResult }
  >();
  private needsExecutionReplay = false;
  plan?: QueryPlan;
  batch?: PlanBatch;
  get isOpen() {
    return !!this.panel && !this.doomActive;
  }
  findPlan(id: string) {
    return this.plan?.id === id
      ? this.plan
      : this.batch?.items.find((item) => item.plan?.id === id)?.plan;
  }
  constructor(
    private context: vscode.ExtensionContext,
    private cancel: () => void = () => {},
    private assist: (message: WebviewToExtension) => void = () => {},
    private inspection = false,
  ) {}
  open(viewColumn: vscode.ViewColumn = vscode.ViewColumn.Beside) {
    if (this.panel) {
      this.panel.reveal(viewColumn, true);
      return;
    }
    const root = vscode.Uri.joinPath(this.context.extensionUri, "dist");
    const panel = vscode.window.createWebviewPanel(
      "dbtuna.plan",
      "DBTuna · Execution plan",
      { viewColumn, preserveFocus: true },
      {
        enableScripts: true,
        localResourceRoots: [root],
        retainContextWhenHidden: true,
      },
    );
    this.panel = panel;
    this.ready = false;
    this.renderPlan(panel);
    panel.onDidDispose(() => {
      this.cancel();
      this.panel = undefined;
      this.ready = false;
      this.doomActive = false;
      this.executions.clear();
      this.needsExecutionReplay = false;
    });
    panel.onDidChangeViewState((event) => {
      if (
        event.webviewPanel.visible &&
        this.ready &&
        this.needsExecutionReplay &&
        !this.doomActive
      )
        this.replayExecutions();
    });
    panel.webview.onDidReceiveMessage((message: unknown) =>
      this.receiveMessage(panel, message),
    );
  }
  async openInBackground(editor: vscode.TextEditor) {
    const column = editor.viewColumn ?? vscode.ViewColumn.Active;
    const selections = [...editor.selections];
    this.open(column);
    if (!editor.document.isClosed) {
      const restored = await vscode.window.showTextDocument(editor.document, {
        viewColumn: column,
        preserveFocus: false,
        preview: false,
      });
      restored.selections = selections;
    }
  }
  resultSnapshot(planId: string, requestId: string): QueryPlan | undefined {
    const execution = this.executions.get(planId)?.latest;
    if (execution?.requestId === requestId && execution.status === "complete")
      return execution.actualPlan;
    const plan = this.findPlan(planId);
    // Script collectors publish their optional actual/estimated plan directly
    // in the current batch, with a unique plan ID for each statement.
    if (!execution) return plan;
  }
  focusPlan(planId: string) {
    if (!this.findPlan(planId)) return;
    this.focusedPlan = planId;
    this.panel?.reveal(undefined, false);
    this.post({ type: "FOCUS_PLAN", planId });
  }
  private replayExecutions() {
    for (const [planId, execution] of this.executions) {
      if (!this.findPlan(planId)) continue;
      void this.panel?.webview.postMessage(execution.start);
      if (execution.latest !== execution.start)
        void this.panel?.webview.postMessage(execution.latest);
    }
    this.needsExecutionReplay = false;
    if (this.focusedPlan)
      this.post({ type: "FOCUS_PLAN", planId: this.focusedPlan });
  }
  private receiveMessage(panel: vscode.WebviewPanel, input: unknown) {
    const parsed = webviewMessageSchema.safeParse(input);
    if (!parsed.success) return;
    const message = parsed.data;
    if (this.inspection && message.type !== "WEBVIEW_READY") {
      if (
        (message.type === "EXPORT_PLAN" || message.type === "EXPORT_ACTUAL") &&
        this.plan
      )
        void this.exportInspection(this.plan).catch(() =>
          vscode.window.showErrorMessage("DBTuna: Could not export this plan."),
        );
      return;
    }
    if (this.doomActive) {
      if (message.type === "EXIT_DOOM") this.restorePlan(panel);
      return;
    }
    switch (message.type) {
      case "AI_ANALYZE":
      case "AI_CANCEL":
      case "RUN_ACTUAL":
      case "CANCEL_ACTUAL":
      case "EXPORT_ACTUAL":
        this.assist(message);
        break;
      case "WEBVIEW_READY":
        this.ready = true;
        if (this.state) void panel.webview.postMessage(this.state);
        this.replayExecutions();
        break;
      case "AI_SETTINGS":
        void vscode.commands.executeCommand("dbtuna.aiAssistance");
        break;
      case "EXPORT_PLAN":
        void vscode.commands.executeCommand("dbtuna.exportPlan");
        break;
      case "IMPORT_PLAN":
        void vscode.commands.executeCommand("dbtuna.importPlan");
        break;
      case "LOAD_SAMPLE":
        void vscode.commands.executeCommand("dbtuna.loadSamplePlan");
        break;
      case "CANCEL_BATCH":
        this.cancel();
        break;
    }
  }
  private async exportInspection(plan: QueryPlan) {
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file("dbtuna-actual-plan.json"),
      filters: { JSON: ["json"] },
    });
    if (uri)
      await vscode.workspace.fs.writeFile(
        uri,
        Buffer.from(JSON.stringify(plan, null, 2)),
      );
  }
  private restorePlan(panel: vscode.WebviewPanel) {
    this.doomActive = false;
    this.ready = false;
    this.renderPlan(panel);
  }
  private renderPlan(panel: vscode.WebviewPanel) {
    const root = vscode.Uri.joinPath(this.context.extensionUri, "dist");
    const js = panel.webview.asWebviewUri(
      vscode.Uri.joinPath(root, "webview.js"),
    );
    const css = panel.webview.asWebviewUri(
      vscode.Uri.joinPath(root, "webview.css"),
    );
    const nonce = randomBytes(24).toString("base64");
    panel.iconPath = vscode.Uri.joinPath(
      this.context.extensionUri,
      "media",
      "icon.svg",
    );
    panel.webview.html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${panel.webview.cspSource} 'unsafe-inline'; img-src ${panel.webview.cspSource} data:; font-src ${panel.webview.cspSource};"><link rel="stylesheet" href="${css}"><title>DBTuna</title></head><body><div id="root"></div><script nonce="${nonce}" src="${js}"></script></body></html>`;
  }
  showDoom() {
    this.open();
    this.doomActive = true;
    this.ready = false;
    this.cancel();
    this.disableExecution();
    const panel = this.panel!;
    const root = vscode.Uri.joinPath(this.context.extensionUri, "dist");
    panel.webview.html = doomHtml({
      cspSource: panel.webview.cspSource,
      root: panel.webview
        .asWebviewUri(vscode.Uri.joinPath(root, "doom"))
        .toString(),
      script: panel.webview
        .asWebviewUri(vscode.Uri.joinPath(root, "doom.js"))
        .toString(),
      style: panel.webview
        .asWebviewUri(vscode.Uri.joinPath(root, "doom.css"))
        .toString(),
      nonce: randomBytes(24).toString("base64"),
    });
    panel.reveal(vscode.ViewColumn.Beside, false);
  }
  private disableExecution() {
    this.executions.clear();
    this.needsExecutionReplay = false;
    const disableRun = (plan: QueryPlan) => {
      plan.application.snapshotId = crypto.randomUUID();
      plan.application.executionAvailable = false;
      plan.application.executionUnavailableReason =
        "Run Explain again to enable execution.";
    };
    if (this.plan) disableRun(this.plan);
    this.batch?.items.forEach((item) => {
      if (item.plan) disableRun(item.plan);
    });
    if (this.batch) {
      this.batch = {
        ...this.batch,
        items: this.batch.items.map((item) =>
          item.status === "pending" || item.status === "running"
            ? {
                index: item.index,
                sql: item.sql,
                status: "cancelled" as const,
                error: "Batch cancelled.",
              }
            : item,
        ),
      };
      this.state = { type: "BATCH_LOADED", payload: this.batch };
    } else if (this.plan)
      this.state = { type: "PLAN_LOADED", payload: this.plan };
  }
  post(message: ExtensionToWebview) {
    if (
      message.type === "EXECUTION_RESULT" &&
      this.findPlan(message.planId) &&
      !this.doomActive
    ) {
      if (message.status === "running") {
        // Rehydration updates display state only; it cannot authorize execution.
        const start = { ...message, hostInitiated: true };
        this.executions.set(message.planId, { start, latest: start });
      } else {
        const execution = this.executions.get(message.planId);
        if (execution?.start.requestId === message.requestId)
          execution.latest = message;
      }
      if (!this.panel?.visible) this.needsExecutionReplay = true;
    }
    if (this.ready && !this.doomActive)
      void this.panel?.webview.postMessage(message);
  }
  send(message: ExtensionToWebview) {
    if (!this.panel) this.open();
    if (this.doomActive) this.restorePlan(this.panel!);
    this.state = message;
    this.post(message);
  }
  show(plan: QueryPlan, viewColumn = vscode.ViewColumn.Beside) {
    this.executions.clear();
    this.needsExecutionReplay = false;
    this.batch = undefined;
    this.plan = snapshotPlan(plan);
    this.open(viewColumn);
    this.send({ type: "PLAN_LOADED", payload: this.plan });
  }
  showBatch(batch: PlanBatch) {
    if (this.batch?.id !== batch.id) this.executions.clear();
    const ids = new Set(
      batch.items.flatMap((item) => (item.plan ? [item.plan.id] : [])),
    );
    for (const id of this.executions.keys())
      if (!ids.has(id)) this.executions.delete(id);
    this.plan = undefined;
    this.batch = batch;
    this.send({ type: "BATCH_LOADED", payload: batch });
  }
  dispose() {
    this.panel?.dispose();
  }
}
