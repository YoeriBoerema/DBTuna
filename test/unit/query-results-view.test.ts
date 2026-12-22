import * as retained from "../../src/extension/services/resultData";
import type { QueryResultsEvent } from "../../packages/plan-core/src/queryResults";
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import type { QueryResultsView } from "../../src/extension/webview/queryResultsView";
import type * as vscode from "vscode";
test("result runs close all previous native tabs before revealing new tabs and reject stale updates", async () => {
  const bundle = await build({
    entryPoints: ["src/extension/webview/queryResultsView.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    packages: "external",
    external: ["../services/resultData"],
  });
  const providers: { resolveWebviewView: (view: unknown) => void }[] = [];
  const commands: unknown[][] = [];
  let hideGate: Promise<void> | undefined;
  let clipboard = "";
  const exports: Buffer[] = [];
  const stub = {
    env: {
      clipboard: {
        writeText: async (text: string) => {
          clipboard = text;
        },
      },
    },
    workspace: {
      fs: {
        writeFile: async (_uri: unknown, content: Uint8Array) => {
          exports.push(Buffer.from(content));
        },
      },
    },
    Uri: { joinPath: () => "resource", file: (path: string) => path },
    window: {
      showSaveDialog: async () => "chosen-file",
      registerWebviewViewProvider: (
        _id: string,
        provider: (typeof providers)[number],
      ) => {
        providers.push(provider);
        return { dispose() {} };
      },
    },
    commands: {
      executeCommand: async (...args: unknown[]) => {
        commands.push(args);
        if (args[0] === "setContext" && args[2] === false) await hideGate;
      },
      registerCommand: () => ({ dispose() {} }),
    },
  };
  const module = {
    exports: {} as { QueryResultsView: typeof QueryResultsView },
  };
  const require = createRequire(import.meta.url);
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    (id: string) =>
      id === "vscode"
        ? stub
        : id === "../services/resultData"
          ? retained
          : require(id),
    module,
    module.exports,
  );
  const forgotten: string[] = [];
  const plans: string[] = [],
    cancelled: string[] = [];
  const results = new module.exports.QueryResultsView(
    { extensionUri: "extension" } as unknown as vscode.ExtensionContext,
    (id) => cancelled.push(id),
    (id, requestId) => plans.push(id + ":" + requestId),
    (id) => forgotten.push(id),
  );
  assert.equal(providers.length, 20);
  const messages: { payload: QueryResultsEvent[] }[][] = [];
  const receive: ((message: unknown) => void)[] = [];
  for (let slot = 0; slot < 20; slot++) {
    messages[slot] = [];
    providers[slot].resolveWebviewView({
      webview: {
        options: {},
        asWebviewUri: () => "resource",
        postMessage: (message: (typeof messages)[number][number]) => {
          messages[slot].push(structuredClone(message));
          return Promise.resolve(true);
        },
        onDidReceiveMessage: (listener: (typeof receive)[number]) => {
          receive[slot] = listener;
          return { dispose() {} };
        },
      },
      onDidDispose: () => {},
    });
  }
  const complete = {
    requestId: "one",
    batchId: "a",
    statementIndex: 1,
    planId: "plan-one",
    status: "complete" as const,
    results: { sets: [] },
    elapsedMs: 1,
  };
  await results.update({ ...complete, status: "pending" });
  await results.update(complete);
  await results.update({ requestId: "two", batchId: "a", status: "running" });
  assert.deepEqual(
    messages[0].at(-1)?.payload.map((event) => event.requestId),
    ["one"],
  );
  assert.deepEqual(
    messages[1].at(-1)?.payload.map((event) => event.requestId),
    ["two"],
  );
  receive[0]({ type: "PLAN", requestId: "two" });
  assert.deepEqual(plans, []);
  receive[0]({ type: "PLAN", requestId: "one" });
  assert.deepEqual(plans, ["plan-one:one"]);
  receive[1]({ type: "CANCEL" });
  assert.deepEqual(cancelled, ["two"]);
  for (let index = 2; index < 21; index++)
    await results.update({ ...complete, requestId: "request" + index });
  assert.deepEqual(
    messages[0].at(-1)?.payload.map((event) => event.requestId),
    ["request20"],
  );
  await results.update(complete);
  assert.deepEqual(
    messages[0].at(-1)?.payload.map((event) => event.requestId),
    ["request20"],
  );
  await results.clear();
  assert.deepEqual(messages[0].at(-1)?.payload, []);
  assert.equal(messages[1].at(-1)?.payload[0].status, "running");
  const before = commands.length;
  let releaseHide = () => {};
  hideGate = new Promise<void>((resolve) => {
    releaseHide = resolve;
  });
  const replacement = results.update({
    requestId: "new-first",
    batchId: "new-run",
    statementIndex: 1,
    status: "running",
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.ok(
    !commands
      .slice(before)
      .some((args) => args[0] === "setContext" && args[2] === true),
    "new tabs must wait for asynchronous closing",
  );
  releaseHide();
  await replacement;
  hideGate = undefined;
  assert.deepEqual(
    messages[0].at(-1)?.payload.map((event) => event.requestId),
    ["new-first"],
  );
  assert.deepEqual(messages[1].at(-1)?.payload, []);
  const updates = commands.slice(before);
  const show = updates.findIndex(
    (args) =>
      args[0] === "setContext" &&
      args[1] === "dbtuna.result1" &&
      args[2] === true,
  );
  assert.ok(show >= 0);
  for (let slot = 1; slot <= 20; slot++)
    assert.ok(
      updates
        .slice(0, show)
        .some(
          (args) =>
            args[0] === "setContext" &&
            args[1] === "dbtuna.result" + slot &&
            args[2] === false,
        ),
      "all old panels must close before a new one opens",
    );
  await results.update({
    requestId: "new-second",
    batchId: "new-run",
    statementIndex: 2,
    status: "pending",
  });
  await results.update({
    requestId: "new-first",
    batchId: "new-run",
    status: "complete",
    results: { sets: [] },
    elapsedMs: 1,
  });
  assert.deepEqual(
    messages[1].at(-1)?.payload,
    [],
    "queued statements do not reserve visible tabs",
  );
  await results.update({
    requestId: "new-second",
    batchId: "new-run",
    statementIndex: 2,
    status: "running",
  });
  assert.equal(messages[1].at(-1)?.payload[0].requestId, "new-second");
  await results.update({ ...complete, requestId: "late-unregistered-request" });
  assert.equal(messages[0].at(-1)?.payload[0].requestId, "new-first");
  assert.equal(messages[1].at(-1)?.payload[0].requestId, "new-second");
  await results.update({
    ...complete,
    requestId: "standalone",
    batchId: undefined,
  });
  assert.equal(messages[0].at(-1)?.payload[0].requestId, "standalone");
  assert.deepEqual(messages[1].at(-1)?.payload, []);
  await results.update({
    requestId: "new-second",
    batchId: "new-run",
    status: "cancelled",
    error: "late cancellation",
  });
  assert.equal(messages[0].at(-1)?.payload[0].requestId, "standalone");
  const multiple = {
    requestId: "three-selects",
    batchId: "three-selects-run",
    planId: "three-selects-plan",
    status: "complete" as const,
    elapsedMs: 30,
    results: {
      sets: [1, 2, 3].map((value) => ({
        columns: ["value" + value],
        rows: [[String(value)]],
        rowCount: 1,
        truncated: false,
      })),
    },
  };
  await results.update({ ...multiple, status: "running" });
  await results.update({
    requestId: "queued-after-multiple",
    batchId: "three-selects-run",
    status: "pending",
  });
  await results.update(multiple);
  for (let index = 0; index < 3; index++) {
    const displayed = messages[index].at(-1)?.payload[0];
    assert.equal(displayed?.status, "complete");
    if (displayed?.status === "complete") {
      assert.equal(
        displayed.results.sets.length,
        1,
        "one dataset per native panel",
      );
      assert.deepEqual(displayed.results.sets[0].rows, [[String(index + 1)]]);
      assert.deepEqual(displayed.results.sets[0].columns, [
        "value" + (index + 1),
      ]);
      assert.equal(displayed.requestId, "three-selects");
    }
  }
  for (const index of [0, 1, 2])
    receive[index]({ type: "PLAN", requestId: "three-selects" });
  assert.deepEqual(plans.slice(-3), [
    "three-selects-plan:three-selects",
    "three-selects-plan:three-selects",
    "three-selects-plan:three-selects",
  ]);
  receive[0]({ type: "CLEAR" });
  await results.update(multiple);
  assert.deepEqual(
    messages[0].at(-1)?.payload,
    [],
    "a duplicate completion must not reopen an individually closed dataset",
  );
  assert.equal(messages[1].at(-1)?.payload[0].status, "complete");
  assert.ok(
    !forgotten.includes("three-selects"),
    "closing one dataset must retain the shared execution snapshot",
  );
  await results.update({ requestId: "after-three", status: "running" });
  assert.deepEqual(messages[1].at(-1)?.payload, []);
  assert.deepEqual(messages[2].at(-1)?.payload, []);
  await results.update(multiple);
  assert.equal(messages[0].at(-1)?.payload[0].requestId, "after-three");
  assert.ok(
    forgotten.includes("three-selects"),
    "replacing the run releases its snapshot",
  );
  const id = retained.resultData.create(["id", "value"], ["bigint", "text"]);
  for (let index = 0; index < 1005; index++)
    retained.resultData.append(id, [
      String(index),
      index === 0 ? "x".repeat(8000) : "v" + index,
    ]);
  const cached: QueryResultsEvent = {
    requestId: "cached",
    batchId: "cached-run",
    status: "complete",
    elapsedMs: 1,
    results: {
      sets: [
        {
          columns: ["id", "value"],
          rows: [["0", "preview"]],
          rowCount: 1005,
          truncated: true,
          dataId: id,
          retainedRows: 1005,
        },
      ],
    },
  };
  await results.update(cached);
  const wait = () => new Promise<void>((resolve) => setImmediate(resolve));
  receive[0]({
    type: "FETCH",
    requestId: "cached",
    token: 7,
    offset: 1000,
    filter: "",
    descending: false,
  });
  await wait();
  const page = messages[0].at(-1) as unknown as {
    type: string;
    payload: { token: number; rows: string[][] };
  };
  assert.equal(page.type, "PAGE");
  assert.equal(page.payload.token, 7);
  assert.equal(page.payload.rows.length, 5);
  assert.equal(page.payload.rows[0][0], "1000");
  const count = messages[0].length;
  receive[0]({
    type: "FETCH",
    requestId: "wrong-query",
    token: 7,
    offset: 0,
    filter: "",
    descending: false,
  });
  await wait();
  assert.equal(messages[0].length, count);
  receive[0]({ type: "CELL", requestId: "cached", row: 0, column: 1 });
  await wait();
  assert.equal(
    (messages[0].at(-1) as unknown as { payload: { value: string } }).payload
      .value.length,
    8000,
  );
  receive[0]({
    type: "COPY",
    requestId: "cached",
    rows: [1, 2],
    columns: [0],
    headers: true,
  });
  await wait();
  assert.equal(clipboard, "id\r\n1\r\n2");
  receive[0]({
    type: "EXPORT",
    requestId: "cached",
    format: "json",
    filter: "v1004",
    descending: false,
  });
  await wait();
  assert.deepEqual(JSON.parse(exports[0].toString()).rows, [["1004", "v1004"]]);
  receive[0]({
    type: "COPY",
    requestId: "cached",
    rows: [],
    columns: [0, 1],
    headers: true,
  });
  await wait();
  assert.equal(clipboard, "id\tvalue");
  receive[0]({
    type: "EXPORT",
    requestId: "cached",
    format: "csv",
    selection: { rows: [], columns: [0], headers: true },
  });
  await wait();
  assert.equal(exports.at(-1)?.toString(), '"id"');
  receive[0]({
    type: "EXPORT",
    requestId: "cached",
    format: "json",
    selection: { rows: [2, 1], columns: [1], headers: true },
  });
  await wait();
  assert.deepEqual(JSON.parse(exports.at(-1)!.toString()), {
    columns: ["value"],
    columnTypes: ["text"],
    rows: [["v2"], ["v1"]],
  });
  receive[0]({
    type: "EXPORT",
    requestId: "cached",
    format: "csv",
    selection: { rows: [2, 1], columns: [1], headers: false },
  });
  await wait();
  assert.equal(exports.at(-1)?.toString(), '"v2"\r\n"v1"');
  const exportCount = exports.length;
  receive[0]({
    type: "EXPORT",
    requestId: "cached",
    format: "csv",
    selection: { rows: [], columns: [199], headers: true },
  });
  await wait();
  assert.equal(
    exports.length,
    exportCount,
    "invalid selection must not export data",
  );
  receive[0]({
    type: "EXPORT",
    requestId: "cached",
    format: "csv",
    selection: { rows: [1, 1], columns: [0], headers: true },
  });
  await wait();
  assert.equal(
    exports.length,
    exportCount,
    "duplicate row indices must not expand the export beyond retained data",
  );
  await results.update({ requestId: "after-cached", status: "running" });
  assert.equal(
    retained.resultData.get(id),
    undefined,
    "new runs release old retained datasets",
  );
  receive[0]({ type: "CELL", requestId: "cached", row: 0, column: 1 });
  await wait();
  assert.equal(messages[0].at(-1)?.payload[0].requestId, "after-cached");
  results.dispose();
});
