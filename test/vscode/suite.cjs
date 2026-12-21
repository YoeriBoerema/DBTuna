const vscode = require("vscode");
const assert = require("node:assert/strict");
exports.run = async () => {
  assert.ok(
    Number(process.versions.node.split(".")[0]) >= 22,
    "The extension host must supply Node.js 22 or later.",
  );
  const ext = vscode.extensions.getExtension("dbtuna-local.dbtuna");
  assert.ok(ext);
  await ext.activate();
  const commands = await vscode.commands.getCommands();
  for (const id of [
    "explainQuery",
    "runQuery",
    "clearQueryResults",
    "importPlan",
    "exportPlan",
    "addConnection",
    "selectConnection",
    "manageConnections",
    "modifyConnection",
    "makeActiveConnection",
    "startTestDatabases",
    "runTestDatabases",
    "stopTestDatabases",
    "testConnection",
    "removeConnection",
    "loadSamplePlan",
    "aiAssistance",
    "aiSetApiKey",
    "aiSelectModel",
    "aiRemoveApiKey",
    "refreshExplorer",
    "showExplorer",
    "visualizeRelationships",
  ])
    assert.ok(commands.includes("dbtuna." + id));
  assert.ok(commands.includes("dbtuna.doom"));
  assert.ok(
    ext.packageJSON.contributes.views.explorer.some(
      (view) => view.id === "dbtuna.databaseExplorer",
    ),
  );
  assert.ok(
    ext.packageJSON.contributes.viewsContainers.panel.some(
      (container) => container.id === "dbtuna-query-results",
    ),
  );
  assert.ok(
    ext.packageJSON.contributes.views["dbtuna-query-results"].some(
      (view) => view.id === "dbtuna.queryResults" && view.type === "webview",
    ),
  );
  assert.ok(
    ext.packageJSON.contributes.viewsContainers.panel.every((container) =>
      /^[a-zA-Z0-9_-]+$/.test(container.id),
    ),
  );
  await vscode.commands.executeCommand("dbtuna.queryResults.focus");
  await vscode.commands.executeCommand("dbtuna.clearQueryResults");
  await vscode.commands.executeCommand("dbtuna.refreshExplorer");
  await vscode.commands.executeCommand("dbtuna.showExplorer");
  const inputs = [],
    errors = [];
  const originalInput = vscode.window.showInputBox;
  const originalPick = vscode.window.showQuickPick;
  const originalError = vscode.window.showErrorMessage;
  try {
    vscode.window.showQuickPick = async (items) => items[0];
    vscode.window.showInputBox = async (options) => {
      inputs.push(options.prompt);
      assert.equal(options.prompt, "Connection name");
      return "DOOMGUY";
    };
    vscode.window.showErrorMessage = async (message) => {
      errors.push(message);
    };
    await vscode.commands.executeCommand("dbtuna.addConnection");
    assert.deepEqual(inputs, ["Connection name"]);
    assert.deepEqual(errors, []);
    for (const engine of ["postgresql", "sqlserver", "oracle"]) {
      let checkedUsername = false;
      vscode.window.showQuickPick = async (items) =>
        items.find((item) => item.value === engine) || items[0];
      vscode.window.showInputBox = async (options) => {
        if (options.prompt === "Username") {
          assert.equal(options.value, "dbtuna");
          checkedUsername = true;
          return undefined; // Stop before any credentials are requested or saved.
        }
        return options.prompt === "Connection name"
          ? "Security test"
          : options.value;
      };
      await vscode.commands.executeCommand("dbtuna.addConnection");
      assert.equal(checkedUsername, true);
    }
  } finally {
    vscode.window.showInputBox = originalInput;
    vscode.window.showQuickPick = originalPick;
    vscode.window.showErrorMessage = originalError;
  }
  // Exercise the real Electron Node child runtime using a fixture checkout.
  // No Docker operation or actual deployment is started by this smoke test.
  assert.equal(vscode.workspace.workspaceFolders?.length ?? 0, 0);
  const fs = require("node:fs"),
    path = require("node:path");
  const work = path.resolve(__dirname, "../../work");
  fs.mkdirSync(work, { recursive: true });
  const fixture = fs.mkdtempSync(path.join(work, "database-command-smoke-"));
  fs.mkdirSync(path.join(fixture, "test/integration"), { recursive: true });
  fs.mkdirSync(path.join(fixture, "node_modules/tsx"), { recursive: true });
  fs.writeFileSync(path.join(fixture, "node_modules/tsx/package.json"), "{}");
  fs.writeFileSync(
    path.join(fixture, "package.json"),
    JSON.stringify({
      name: "dbtuna",
      scripts: {
        "test:databases:up": "node test/integration/deployed-databases.mjs up",
      },
    }),
  );
  fs.writeFileSync(
    path.join(fixture, "test/integration/deployed-databases.mjs"),
    "import {appendFileSync} from 'node:fs'; appendFileSync(new URL('../../calls.txt',import.meta.url),process.argv[2]+'\\n');",
  );
  const originalOpen = vscode.window.showOpenDialog,
    originalWarning = vscode.window.showWarningMessage;
  try {
    vscode.window.showOpenDialog = async () => [vscode.Uri.file(fixture)];
    vscode.window.showWarningMessage = async () => "Stop and Remove";
    await vscode.commands.executeCommand("dbtuna.startTestDatabases");
    await vscode.commands.executeCommand("dbtuna.runTestDatabases");
    await vscode.commands.executeCommand("dbtuna.stopTestDatabases");
    assert.deepEqual(
      fs
        .readFileSync(path.join(fixture, "calls.txt"), "utf8")
        .trim()
        .split("\n"),
      ["up", "run", "down"],
    );
  } finally {
    vscode.window.showOpenDialog = originalOpen;
    vscode.window.showWarningMessage = originalWarning;
    assert.ok(path.resolve(fixture).startsWith(work + path.sep));
    fs.rmSync(fixture, { recursive: true, force: true });
  }
  await vscode.commands.executeCommand("dbtuna.loadSamplePlan");
  const doc = await vscode.workspace.openTextDocument({
    language: "sql",
    content: "SELECT 1; SELECT 2;",
  });
  const editor = await vscode.window.showTextDocument(doc, {
    viewColumn: vscode.ViewColumn.One,
    preview: false,
  });
  // Verify placement with real VS Code tabs rather than only mocked APIs.
  const backgroundModule = path.join(work, "background-panel-smoke.cjs");
  require("esbuild").buildSync({
    entryPoints: [
      path.resolve(__dirname, "../../src/extension/webview/panelManager.ts"),
    ],
    outfile: backgroundModule,
    bundle: true,
    platform: "node",
    format: "cjs",
    packages: "external",
  });
  const { PanelManager } = require(backgroundModule);
  const manager = new PanelManager({ extensionUri: ext.extensionUri });
  const groupCount = vscode.window.tabGroups.all.length;
  try {
    await manager.openInBackground(editor);
    assert.equal(vscode.window.activeTextEditor?.document, doc);
    assert.equal(vscode.window.activeTextEditor?.viewColumn, editor.viewColumn);
    assert.equal(vscode.window.tabGroups.all.length, groupCount);
    const group = vscode.window.tabGroups.all.find(
      (g) => g.viewColumn === editor.viewColumn,
    );
    const backgroundPlans = () =>
      group.tabs.filter((tab) => tab.input instanceof vscode.TabInputWebview);
    const count = backgroundPlans().length;
    assert.ok(
      backgroundPlans().some(
        (tab) => !tab.isActive && tab.label === "DBTuna · Execution plan",
      ),
    );
    await manager.openInBackground(editor);
    assert.equal(backgroundPlans().length, count);
    assert.equal(vscode.window.activeTextEditor?.document, doc);
    console.log(
      "Background plan tab stays in the SQL editor group without splitting or stealing focus.",
    );
  } finally {
    manager.dispose();
  }
  assert.equal(doc.languageId, "sql");
  console.log(
    "DBTuna activation, eleven commands including AI Assistance, sample panel, SQL editor and special-name dispatch verified.",
  );
};
