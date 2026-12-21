import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { build } from "esbuild";
import { createRequire } from "node:module";
import type { TestDatabases } from "../../src/extension/services/testDatabases";

test("VS Code database controls require trust, preserve CLI action/root, serialize operations and confirm removal", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "dbtuna-ui-"));
  t.after(() => {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    rmSync(directory, { recursive: true, force: true });
  });
  const root = join(directory, "checkout with spaces & shell characters");
  mkdirSync(join(root, "test/integration"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      name: "dbtuna",
      scripts: {
        "test:databases:up": "node test/integration/deployed-databases.mjs up",
      },
    }),
  );
  writeFileSync(
    join(root, "test/integration/deployed-databases.mjs"),
    `import {appendFileSync} from 'node:fs';
    if(process.env.ELECTRON_RUN_AS_NODE!=='1') throw Error('Wrong runtime mode');
    appendFileSync(new URL('../../calls.txt',import.meta.url),process.argv[2]+'\\n');
    console.log('Managed '+process.argv[2]);
    if(process.argv[2]==='run') process.exitCode=2;
  `,
  );
  const output: string[] = [];
  let remove = false;
  const vscode = {
    workspace: {
      isTrusted: true,
      workspaceFolders: [
        { name: "DBTuna", uri: { scheme: "file", fsPath: root } },
      ],
    },
    ProgressLocation: { Notification: 15 },
    window: {
      createOutputChannel: () => ({
        show() {},
        append: (text: string) => output.push(text),
        appendLine: (text: string) => output.push(text),
        dispose() {},
      }),
      withProgress: async (_options: unknown, run: () => Promise<void>) =>
        run(),
      showWarningMessage: async () => (remove ? "Stop and Remove" : undefined),
      showInformationMessage: async () => {},
      showOpenDialog: async () => [{ scheme: "file", fsPath: root }],
    },
  };
  const bundled = await build({
    entryPoints: ["src/extension/services/testDatabases.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    packages: "external",
  });
  const module = { exports: {} as { TestDatabases: typeof TestDatabases } };
  const require = createRequire(import.meta.url);
  new Function("require", "module", "exports", bundled.outputFiles[0].text)(
    (id: string) => (id === "vscode" ? vscode : require(id)),
    module,
    module.exports,
  );
  const controls = new module.exports.TestDatabases();
  t.after(() => controls.dispose());
  vscode.workspace.isTrusted = false;
  await assert.rejects(() => controls.manage("up"), /Trust/);
  vscode.workspace.isTrusted = true;
  await assert.rejects(() => controls.manage("up"), /dependencies/);
  mkdirSync(join(root, "node_modules/tsx"), { recursive: true });
  writeFileSync(join(root, "node_modules/tsx/package.json"), "{}");
  const pending = controls.manage("up");
  await assert.rejects(() => controls.manage("up"), /already running/);
  await pending;
  const calls = () =>
    readFileSync(join(root, "calls.txt"), "utf8").trim().split("\n");
  assert.deepEqual(calls(), ["up"]);
  await controls.manage("down");
  assert.deepEqual(calls(), ["up"]);
  remove = true;
  await controls.manage("down");
  assert.deepEqual(calls(), ["up", "down"]);
  unlinkSync(join(root, "node_modules/tsx/package.json"));
  await assert.rejects(() => controls.manage("run"), /dependencies/);
  mkdirSync(join(root, "node_modules/tsx"), { recursive: true });
  writeFileSync(join(root, "node_modules/tsx/package.json"), "{}");
  await assert.rejects(() => controls.manage("run"), /operation failed/);
  await controls.manage("up");
  assert.deepEqual(calls(), ["up", "down", "run", "up"]);
  assert.ok(output.some((line) => line.includes("Managed up")));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "other" }));
  await assert.rejects(() => controls.manage("up"), /DBTuna repository root/);
  assert.deepEqual(calls(), ["up", "down", "run", "up"]);
});
