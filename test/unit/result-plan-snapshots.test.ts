import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import type * as vscode from "vscode";
import type { ResultPlanSnapshots } from "../../src/extension/webview/resultPlanSnapshots";
import type { ExtensionToWebview } from "../../src/extension/webview/messages";
import { PostgresAdapter } from "../../packages/adapter-postgres/src/postgresAdapter";

test("retained result plans reopen independently without SQL, shared state or restored permissions", async () => {
  const panels: {
    messages: ExtensionToWebview[];
    close: () => void;
    receive: (message: unknown) => void;
  }[] = [];
  let globalCommands = 0;
  const stub = {
    Uri: { joinPath: () => "resource" },
    ViewColumn: { Beside: -2 },
    commands: {
      executeCommand: () => {
        globalCommands++;
      },
    },
    window: {
      createWebviewPanel: () => {
        const state = {
          messages: [] as ExtensionToWebview[],
          close: () => {},
          receive: (() => {}) as (message: unknown) => void,
        };
        panels.push(state);
        return {
          webview: {
            asWebviewUri: () => "resource",
            cspSource: "resource",
            postMessage: (message: ExtensionToWebview) => {
              state.messages.push(message);
              return Promise.resolve(true);
            },
            onDidReceiveMessage: (listener: typeof state.receive) => {
              state.receive = listener;
            },
          },
          onDidDispose: (listener: () => void) => {
            state.close = listener;
          },
          onDidChangeViewState: () => {},
          reveal: () => {},
          dispose: () => state.close(),
        };
      },
    },
  };
  const bundle = await build({
    entryPoints: ["src/extension/webview/resultPlanSnapshots.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    packages: "external",
  });
  const module = {
    exports: {} as { ResultPlanSnapshots: typeof ResultPlanSnapshots },
  };
  const require = createRequire(import.meta.url);
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    (id: string) => (id === "vscode" ? stub : require(id)),
    module,
    module.exports,
  );
  const original = new PostgresAdapter().parse([
    {
      Plan: {
        "Node Type": "Result",
        "Total Cost": 1,
        "Actual Rows": 7,
        "Actual Loops": 1,
      },
    },
  ]);
  original.application.planKind = "actual";
  original.application.executionAvailable = true;
  const store = new module.exports.ResultPlanSnapshots(
    { extensionUri: "extension" } as unknown as vscode.ExtensionContext,
    () => original,
  );
  const capture = (requestId: string, planId: string) =>
    store.capture({
      requestId,
      planId,
      status: "complete",
      elapsedMs: 1,
      results: { sets: [] },
    });
  capture("first", "p1");
  original.nodes[0].label = "Second execution";
  capture("second", "p2");
  store.open("p1", "first");
  panels[0].receive({ type: "WEBVIEW_READY" });
  const first = panels[0].messages.find(
    (message) => message.type === "PLAN_LOADED",
  );
  assert.ok(first?.type === "PLAN_LOADED");
  assert.equal(first.payload.application.planKind, "actual");
  assert.equal(first.payload.application.executionAvailable, false);
  assert.equal(first.payload.nodes[0].actuals?.rows, 7);
  assert.notEqual(first.payload.nodes[0].label, "Second execution");
  assert.equal(original.application.executionAvailable, true);
  panels[0].close();
  store.open("p1", "first");
  assert.equal(panels.length, 2);
  panels[1].receive({ type: "WEBVIEW_READY" });
  assert.ok(
    panels[1].messages.some(
      (message) =>
        message.type === "PLAN_LOADED" &&
        message.payload.nodes[0].actuals?.rows === 7,
    ),
  );
  store.open("p2", "second");
  panels[2].receive({ type: "WEBVIEW_READY" });
  assert.ok(
    panels[2].messages.some(
      (message) =>
        message.type === "PLAN_LOADED" &&
        message.payload.nodes[0].label === "Second execution",
    ),
  );
  const count = panels.length;
  store.open("wrong-plan", "first");
  assert.equal(panels.length, count);
  panels[1].receive({
    type: "RUN_ACTUAL",
    planId: original.id,
    requestId: "forged",
  });
  panels[1].receive({ type: "LOAD_SAMPLE" });
  panels[1].receive({ type: "IMPORT_PLAN" });
  assert.equal(
    globalCommands,
    0,
    "inspection cannot invoke global commands or authorize SQL",
  );
  store.forget("first");
  store.open("p1", "first");
  assert.equal(panels.length, count);
  store.open("p2", "second");
  assert.equal(
    panels.length,
    count,
    "forgetting one result must not close another viewer",
  );
  for (let i = 0; i < 21; i++) capture("bounded" + i, "bounded-plan" + i);
  store.open("bounded-plan0", "bounded0");
  assert.equal(panels.length, count, "old snapshots must be bounded");
  store.dispose();
});
