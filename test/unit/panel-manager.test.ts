import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import type * as VSCode from "vscode";
import type { PanelManager } from "../../src/extension/webview/panelManager";
import type { ExtensionToWebview } from "../../src/extension/webview/messages";
import type { PlanBatch } from "../../packages/plan-core/src/batch";
import { PostgresAdapter } from "../../packages/adapter-postgres/src/postgresAdapter";

test("background plan tabs preserve the SQL editor and replay hidden execution outcomes without stale results", async () => {
  const messages: ExtensionToWebview[] = [];
  const columns: number[] = [];
  let receive: (message: unknown) => void = () => {};
  let changed: (event: {
    webviewPanel: { visible: boolean };
  }) => void = () => {};
  let disposed = () => {};
  let created = 0;
  const editor = {
    viewColumn: 1,
    selections: [{ anchor: 4, active: 8 }],
    document: { isClosed: false },
  };
  const panel = {
    visible: false,
    webview: {
      cspSource: "test:",
      html: "",
      asWebviewUri: (uri: unknown) => uri,
      postMessage: (message: ExtensionToWebview) => {
        messages.push(message);
        return Promise.resolve(true);
      },
      onDidReceiveMessage: (listener: typeof receive) => {
        receive = listener;
      },
    },
    reveal: (column: number) => {
      columns.push(column);
    },
    onDidDispose: (listener: typeof disposed) => {
      disposed = listener;
    },
    onDidChangeViewState: (listener: typeof changed) => {
      changed = listener;
    },
    dispose: () => disposed(),
  };
  const restored: unknown[] = [];
  const vscode = {
    ViewColumn: { Active: -1, Beside: -2 },
    Uri: { joinPath: (...parts: unknown[]) => parts.join("/") },
    window: {
      createWebviewPanel: (
        _id: string,
        _title: string,
        options: { viewColumn: number },
      ) => {
        created++;
        columns.push(options.viewColumn);
        return panel;
      },
      showTextDocument: async (document: unknown, options: unknown) => {
        restored.push({ document, options });
        return editor;
      },
    },
  };
  const bundle = await build({
    entryPoints: ["src/extension/webview/panelManager.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    packages: "external",
  });
  const module = { exports: {} as { PanelManager: typeof PanelManager } };
  const require = createRequire(import.meta.url);
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    (id: string) => (id === "vscode" ? vscode : require(id)),
    module,
    module.exports,
  );
  const manager = new module.exports.PanelManager({
    extensionUri: "extension",
  } as unknown as VSCode.ExtensionContext);
  const selection = [...editor.selections];
  await manager.openInBackground(editor as unknown as VSCode.TextEditor);
  await manager.openInBackground(editor as unknown as VSCode.TextEditor);
  assert.equal(created, 1);
  assert.deepEqual(columns, [1, 1]);
  assert.deepEqual(editor.selections, selection);
  assert.deepEqual(restored[0], {
    document: editor.document,
    options: { viewColumn: 1, preserveFocus: false, preview: false },
  });
  const plan = new PostgresAdapter().parse([
    { Plan: { "Node Type": "Result", "Total Cost": 1 } },
  ]);
  const batch: PlanBatch = {
    kind: "dbtuna-batch",
    schemaVersion: "1.0",
    id: "batch",
    items: [{ index: 1, sql: "SELECT 1", status: "complete", plan }],
  };
  manager.showBatch(batch);
  assert.equal(
    manager.resultSnapshot(plan.id, "script-request"),
    plan,
    "optional script estimates must remain inspectable",
  );
  const running = {
    type: "EXECUTION_RESULT",
    planId: plan.id,
    requestId: "request",
    status: "running",
  } as const;
  const complete = {
    ...running,
    status: "complete",
    actualPlan: plan,
    elapsedMs: 42,
  } as const;
  manager.post(running);
  manager.post(complete);
  assert.equal(manager.resultSnapshot(plan.id, "request"), plan);
  assert.equal(
    manager.resultSnapshot(plan.id, "wrong-request"),
    undefined,
    "completed plans must match execution identity",
  );
  assert.equal(messages.length, 0);
  receive({ type: "WEBVIEW_READY" });
  assert.deepEqual(messages, [
    { type: "BATCH_LOADED", payload: batch },
    { ...running, hostInitiated: true },
    complete,
  ]);
  messages.length = 0;
  manager.post(running);
  manager.post(complete);
  messages.length = 0;
  panel.visible = true;
  changed({ webviewPanel: panel });
  assert.deepEqual(messages, [{ ...running, hostInitiated: true }, complete]);
  messages.length = 0;
  panel.visible = false;
  changed({ webviewPanel: panel });
  panel.visible = true;
  changed({ webviewPanel: panel });
  assert.equal(
    messages.length,
    0,
    "opening an unchanged tab must preserve the chosen plan mode",
  );
  manager.showBatch({ ...batch, id: "replacement" });
  messages.length = 0;
  receive({ type: "WEBVIEW_READY" });
  assert.equal(
    messages.length,
    1,
    "a replacement batch with the same plan ID must not inherit execution",
  );
  manager.open();
  assert.equal(
    columns.at(-1),
    -2,
    "explicit Explain can still open beside the editor",
  );
  manager.dispose();
});
