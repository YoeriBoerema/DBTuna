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
  assert.equal(ext.packageJSON.contributes.viewsContainers.panel.length, 20);
  for (const slot of [1, 2, 3, 1, 2, 3]) {
    await vscode.commands.executeCommand(
      "setContext",
      "dbtuna.result" + slot,
      true,
    );
    await vscode.commands.executeCommand(
      (slot === 1 ? "dbtuna.queryResults" : "dbtuna.queryResults" + slot) +
        ".focus",
    );
    await vscode.commands.executeCommand(
      "setContext",
      "dbtuna.result" + slot,
      false,
    );
  }
  console.log(
    "Separate native Result 1, Result 2 and Result 3 panel containers repeatedly closed and reopened successfully.",
  );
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
  const retainedModule = path.join(work, "retained-plan-smoke.cjs");
  require("esbuild").buildSync({
    stdin: {
      contents:
        'export { ResultPlanSnapshots } from "./src/extension/webview/resultPlanSnapshots"; export { PostgresAdapter } from "./packages/adapter-postgres/src/postgresAdapter";',
      resolveDir: path.resolve(__dirname, "../.."),
      loader: "ts",
    },
    outfile: retainedModule,
    bundle: true,
    platform: "node",
    format: "cjs",
    packages: "external",
  });
  const { ResultPlanSnapshots, PostgresAdapter } = require(retainedModule);
  const snapshot = new PostgresAdapter().parse([
    {
      Plan: {
        "Node Type": "Result",
        "Total Cost": 1,
        "Actual Rows": 7,
        "Actual Loops": 1,
      },
    },
  ]);
  snapshot.application.planKind = "actual";
  const retained = new ResultPlanSnapshots(
    { extensionUri: ext.extensionUri },
    () => snapshot,
  );
  const allTabs = () =>
    vscode.window.tabGroups.all.flatMap((group) => group.tabs);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const originalCount = allTabs().length;
  const groupsBefore = vscode.window.tabGroups.all.length;
  const waitTabs = async (count) => {
    for (let i = 0; i < 50 && allTabs().length - originalCount !== count; i++)
      await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(allTabs().length - originalCount, count);
  };
  try {
    for (const id of ["first", "second"])
      retained.capture({
        requestId: id,
        planId: id,
        status: "complete",
        elapsedMs: 1,
        results: { sets: [] },
      });
    retained.open("first", "first");
    await waitTabs(1);
    const firstTab = vscode.window.tabGroups.activeTabGroup.activeTab;
    await vscode.window.tabGroups.close(firstTab);
    await waitTabs(0);
    retained.open("first", "first");
    await waitTabs(1);
    retained.open("second", "second");
    await waitTabs(2);
    assert.equal(vscode.window.tabGroups.all.length, groupsBefore);
    retained.forget("first");
    await waitTabs(1);
    retained.open("second", "second");
    await waitTabs(1);
    console.log(
      "Retained plans reopen after close in the same editor group, and sibling viewers remain independent.",
    );
  } finally {
    retained.dispose();
  }

  if (process.env.DBTUNA_MYSQL_VSCODE === "1") {
    const password = process.env.DBTUNA_MYSQL_TEST_PASSWORD;
    assert.ok(password);
    const mysql = require("mysql2/promise");
    const port = 55442 + Number(process.env.DBTUNA_TEST_PORT_OFFSET || 0);
    const db = await mysql.createConnection({
      host: "127.0.0.1",
      port,
      user: "dbtuna",
      password,
      database: "dbtuna_integration",
    });
    const originalInput = vscode.window.showInputBox,
      originalPick = vscode.window.showQuickPick;
    const originalWarning = vscode.window.showWarningMessage,
      originalError = vscode.window.showErrorMessage;
    const errors = [];
    const config = vscode.workspace.getConfiguration("dbtuna");
    const previousStatistics = config.inspect(
      "collectLiveStatistics",
    )?.globalValue;
    const planTabs = () =>
      vscode.window.tabGroups.all.flatMap((group) =>
        group.tabs.filter((tab) => tab.label === "DBTuna · Execution plan"),
      ).length;
    const initialPlanTabs = planTabs();
    let saved = false;
    try {
      await config.update(
        "collectLiveStatistics",
        true,
        vscode.ConfigurationTarget.Global,
      );
      vscode.window.showQuickPick = async (items) =>
        items.find(
          (item) => item?.value === "mysql" || item?.value === "disable",
        ) || items[0];
      vscode.window.showInputBox = async (options) =>
        ({
          "Connection name": "DBTuna isolated MySQL host test",
          Host: "127.0.0.1",
          Port: String(port),
          Database: "dbtuna_integration",
          Username: "dbtuna",
          "Password (stored in VS Code SecretStorage)": password,
        })[options.prompt];
      vscode.window.showErrorMessage = async (message) => {
        errors.push(message);
      };
      await vscode.commands.executeCommand("dbtuna.addConnection");
      saved = true;
      assert.deepEqual(errors, []);
      await db.query("CREATE TABLE dbtuna_vscode_counter (n INT NOT NULL)");
      await db.query("INSERT INTO dbtuna_vscode_counter VALUES (0)");
      await db.query(
        "CREATE PROCEDURE dbtuna_vscode_sets() BEGIN SELECT 1 AS a; SELECT 2 AS b; SELECT 3 AS c; END",
      );
      const editor = await vscode.window.showTextDocument(
        await vscode.workspace.openTextDocument({
          language: "sql",
          content:
            "UPDATE dbtuna_vscode_counter SET n=n+1; SELECT 1; SELECT 2; SELECT 3;",
        }),
      );
      await vscode.commands.executeCommand("dbtuna.runQuery");
      assert.deepEqual(errors, []);
      assert.equal(
        planTabs(),
        initialPlanTabs,
        "query execution must keep plans hidden",
      );
      assert.equal(
        (await db.query("SELECT n FROM dbtuna_vscode_counter"))[0][0].n,
        1,
      );
      await editor.edit((edit) =>
        edit.replace(
          new vscode.Range(0, 0, editor.document.lineCount, 0),
          "CALL dbtuna_vscode_sets();",
        ),
      );
      await vscode.commands.executeCommand("dbtuna.runQuery");
      assert.deepEqual(errors, []);
      for (let slot = 1; slot <= 3; slot++) {
        const id = "dbtuna.queryResults" + (slot === 1 ? "" : slot);
        await vscode.commands.executeCommand(id + ".focus", {
          preserveFocus: true,
        });
      }
      console.log(
        "MySQL bundled extension host executed scripts and reopened three native result views.",
      );
    } finally {
      await config.update(
        "collectLiveStatistics",
        previousStatistics,
        vscode.ConfigurationTarget.Global,
      );
      await db.query("DROP PROCEDURE IF EXISTS dbtuna_vscode_sets");
      await db.query("DROP TABLE IF EXISTS dbtuna_vscode_counter");
      await db.end();
      if (saved) {
        vscode.window.showQuickPick = async (items) =>
          items.includes("Remove Connection") ? "Remove Connection" : items[0];
        vscode.window.showWarningMessage = async () => "Remove";
        await vscode.commands.executeCommand("dbtuna.manageConnections");
      }
      vscode.window.showInputBox = originalInput;
      vscode.window.showQuickPick = originalPick;
      vscode.window.showWarningMessage = originalWarning;
      vscode.window.showErrorMessage = originalError;
    }
  }
  assert.equal(doc.languageId, "sql");
  console.log(
    "DBTuna activation, eleven commands including AI Assistance, sample panel, SQL editor and special-name dispatch verified.",
  );
};
