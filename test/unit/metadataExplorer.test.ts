import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import type { DatabaseExplorer as Explorer } from "../../src/extension/metadata/databaseExplorer";
import type { Profile } from "../../src/extension/connection/profile";
import type { MetadataEntry } from "../../src/extension/metadata/catalog";
const profile: Profile = {
  id: "test",
  name: "Test connection",
  type: "postgresql",
  host: "localhost",
  port: 5432,
  database: "test",
  user: "test",
  ssl: "disable",
};

async function loadExplorer(trusted = true) {
  const bundle = await build({
    entryPoints: ["src/extension/metadata/databaseExplorer.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    packages: "external",
    plugins: [
      {
        name: "vscode-stub",
        setup(builder) {
          builder.onResolve({ filter: /^vscode$/ }, () => ({
            path: "vscode",
            namespace: "stub",
          }));
          builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
            contents: `exports.workspace={isTrusted:${trusted}};exports.EventEmitter=class {event=()=>({dispose(){}});fire(){}dispose(){}};exports.TreeItem=class{constructor(label,state){this.label=label;this.collapsibleState=state}};exports.TreeItemCollapsibleState={None:0,Collapsed:1};exports.ThemeIcon=class{};`,
          }));
        },
      },
    ],
  });
  const module = { exports: {} as { DatabaseExplorer: typeof Explorer } };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  return module.exports.DatabaseExplorer;
}

test("explorer loads lazily, caches folders and discards cancelled stale metadata", async () => {
  const DatabaseExplorer = await loadExplorer();
  let calls = 0;
  let signal: AbortSignal | undefined;
  let resolve: ((entries: MetadataEntry[]) => void) | undefined;
  const explorer = new DatabaseExplorer(
    {
      profiles: () => [profile],
      password: async () => "secret",
      activeProfile: () => profile,
    },
    async (_p, _password, _kind, _scope, requestSignal) => {
      calls++;
      signal = requestSignal;
      return new Promise((done) => {
        resolve = done;
      });
    },
  );
  try {
    const roots = await explorer.getChildren();
    assert.equal(calls, 0);
    assert.equal(roots[0].label, "Test connection");
    assert.equal(
      explorer.getTreeItem(roots[0]).description,
      "postgresql · test · Active",
    );
    assert.equal(
      explorer.getTreeItem(roots[0]).contextValue,
      "dbtuna.database",
    );
    const pending = explorer.getChildren(roots[0]);
    await new Promise((done) => setImmediate(done));
    const same = explorer.getChildren(roots[0]);
    assert.equal(calls, 1);
    resolve!([{ name: "public", detail: "" }]);
    const schemas = await pending;
    assert.equal(explorer.getTreeItem(schemas[0]).contextValue, undefined);
    assert.deepEqual(await same, schemas);
    await explorer.getChildren(roots[0]);
    assert.equal(calls, 1);
    const tablesPending = explorer.getChildren(schemas[0]);
    await new Promise((done) => setImmediate(done));
    explorer.refresh();
    assert.equal(signal!.aborted, true);
    resolve!([{ name: "stale", detail: "" }]);
    assert.deepEqual(await tablesPending, []);
    const reloaded = explorer.getChildren(roots[0]);
    await new Promise((done) => setImmediate(done));
    assert.equal(calls, 3);
    resolve!([{ name: "fresh", detail: "" }]);
    assert.equal((await reloaded)[0].label, "fresh");
  } finally {
    explorer.dispose();
  }
});

test("explorer preserves schema and table scope through folders and renders native details as text", async () => {
  const DatabaseExplorer = await loadExplorer();
  const calls: string[] = [];
  const schema = "odd' schema";
  const table = "<script>table</script>";
  const explorer = new DatabaseExplorer(
    { profiles: () => [profile], password: async () => "secret" },
    async (selected, password, kind, scope) => {
      assert.equal(selected, profile);
      assert.equal(password, "secret");
      calls.push(kind);
      if (kind === "schemas") return [{ name: schema, detail: "" }];
      assert.equal(scope.schema, schema);
      if (kind === "tables") return [{ name: table, detail: "native table" }];
      assert.equal(scope.table, table);
      return [{ name: "MixedCase", detail: "numeric(12,3) NOT NULL" }];
    },
  );
  try {
    const [root] = await explorer.getChildren();
    const [owner] = await explorer.getChildren(root);
    const [entity] = await explorer.getChildren(owner);
    const folders = await explorer.getChildren(entity);
    assert.deepEqual(calls, ["schemas", "tables"]);
    assert.deepEqual(
      folders.map((node) => node.label),
      [
        "Columns",
        "Primary keys",
        "Foreign keys",
        "Unique constraints",
        "Indexes",
      ],
    );
    assert.equal(new Set(folders.map((node) => node.id)).size, 5);
    assert.equal(explorer.getTreeItem(entity).label, table);
    const [column] = await explorer.getChildren(folders[0]);
    const item = explorer.getTreeItem(column);
    assert.equal(item.tooltip, "MixedCase\nnumeric(12,3) NOT NULL");
    assert.equal(item.collapsibleState, 0);
    assert.deepEqual(await explorer.getChildren(column), []);
  } finally {
    explorer.dispose();
  }
});

test("explorer hides driver errors, retries failed reads and caches empty folders", async () => {
  const DatabaseExplorer = await loadExplorer();
  let calls = 0;
  const explorer = new DatabaseExplorer(
    { profiles: () => [profile], password: async () => "secret" },
    async () => {
      if (++calls === 1) throw Error("private connection credentials");
      return [];
    },
  );
  try {
    const [root] = await explorer.getChildren();
    const [error] = await explorer.getChildren(root);
    assert.equal(
      error.label,
      "Could not read metadata — check connection/permissions, then Refresh",
    );
    const [empty] = await explorer.getChildren(root);
    assert.equal(
      empty.label,
      "No visible objects (permissions may limit results)",
    );
    await explorer.getChildren(root);
    assert.equal(calls, 2);
  } finally {
    explorer.dispose();
  }
});

test("untrusted explorer shows saved connections without retrieving credentials or metadata", async () => {
  const DatabaseExplorer = await loadExplorer(false);
  const explorer = new DatabaseExplorer(
    {
      profiles: () => [profile],
      password: async () => {
        throw Error("Must not retrieve credentials");
      },
    },
    async () => {
      throw Error("Must not read metadata");
    },
  );
  try {
    const [root] = await explorer.getChildren();
    const [notice] = await explorer.getChildren(root);
    assert.equal(root.label, profile.name);
    assert.equal(
      notice.label,
      "Trust the workspace to browse database metadata",
    );
    assert.deepEqual(await explorer.getChildren(notice), []);
  } finally {
    explorer.dispose();
  }
});
