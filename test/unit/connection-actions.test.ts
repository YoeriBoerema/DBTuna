import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import type { ConnectionManager } from "../../src/extension/connection/connectionManager";

test("Explorer actions resolve current profiles, test the selected engine, edit in place and confirm removal", async () => {
  const calls: string[] = [];
  const confirmation: { value?: string } = {};
  const vscode = {
    workspace: { isTrusted: true },
    EventEmitter: class {
      event = () => {};
      fire() {}
    },
    record: (profile: { id: string }) => calls.push(profile.id),
    window: {
      showInformationMessage: async () => {},
      showWarningMessage: async () => confirmation.value,
    },
  };
  const bundle = await build({
    entryPoints: ["src/extension/connection/connectionManager.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    packages: "external",
    plugins: [
      {
        name: "connection-stubs",
        setup(builder) {
          builder.onLoad(
            { filter: /(?:postgresClient|sqlServerClient|oracleClient)\.ts$/ },
            () => ({
              contents: `
        const vscode = require('vscode');
        exports.clientConfig = profile => profile;
        exports.withClient = async (profile, callback) => { vscode.record(profile); await callback({query:async()=>{}}); };
        exports.testSqlServer = exports.testOracle = async profile => vscode.record(profile);
      `,
            }),
          );
          builder.onLoad({ filter: /connectionWizard\.ts$/ }, () => ({
            contents: `exports.configureConnection = async profile => ({profile:{...profile,name:'Modified'},password:'updated-secret'});`,
          }));
        },
      },
    ],
  });
  const module = {
    exports: {} as { ConnectionManager: typeof ConnectionManager },
  };
  const require = createRequire(import.meta.url);
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    (id: string) => (id === "vscode" ? vscode : require(id)),
    module,
    module.exports,
  );
  const profiles = ["postgresql", "sqlserver", "oracle"].map((type, index) => ({
    id: String(index),
    name: type,
    type,
    host: "localhost",
    port: 1234,
    database: "test",
    user: "test",
    ssl: "disable",
  }));
  const settings = new Map<string, unknown>([
    ["connections", profiles],
    ["activeConnection", "0"],
  ]);
  const secrets = new Map(
    profiles.map((profile) => ["dbtuna.password." + profile.id, "secret"]),
  );
  const manager = new module.exports.ConnectionManager({
    subscriptions: [],
    globalState: {
      get: (key: string, fallback: unknown) => settings.get(key) ?? fallback,
      update: async (key: string, value: unknown) => {
        settings.set(key, value);
      },
    },
    secrets: {
      get: async (key: string) => secrets.get(key),
      store: async (key: string, value: string) => {
        secrets.set(key, value);
      },
      delete: async (key: string) => {
        secrets.delete(key);
      },
    },
  } as never);
  for (const profile of profiles) {
    const selected = manager.fromExplorer({
      kind: "schemas",
      profile: { id: profile.id, host: "untrusted override" },
    });
    assert.equal(selected.host, "localhost");
    await manager.test(selected);
  }
  assert.deepEqual(calls, ["0", "1", "2"]);
  assert.equal(settings.get("activeConnection"), "0");
  const savedSecrets = [...secrets];
  await manager.makeActive({
    kind: "schemas",
    profile: { id: "2", host: "ignored override" },
  });
  assert.equal(settings.get("activeConnection"), "2");
  assert.equal(manager.activeProfile()?.id, "2");
  assert.equal((await manager.active())?.id, "2");
  assert.equal(manager.activeProfile()?.host, "localhost");
  assert.deepEqual([...secrets], savedSecrets);
  assert.equal(calls.length, 3);
  await assert.rejects(
    () => manager.makeActive({ kind: "schemas", profile: { id: "missing" } }),
    /no longer available/,
  );
  assert.equal(settings.get("activeConnection"), "2");
  assert.throws(() =>
    manager.fromExplorer({ kind: "tables", profile: profiles[0] }),
  );
  assert.throws(() =>
    manager.fromExplorer({ kind: "schemas", profile: { id: "missing" } }),
  );
  vscode.workspace.isTrusted = false;
  await assert.rejects(() => manager.test(manager.profiles()[0]), /Trust/);
  assert.equal(calls.length, 3);
  vscode.workspace.isTrusted = true;
  await manager.edit(manager.profiles()[1]);
  const edited = manager.fromExplorer({
    kind: "schemas",
    profile: profiles[1],
  });
  assert.equal(edited.id, "1");
  assert.equal(edited.name, "Modified");
  assert.equal(secrets.get("dbtuna.password.1"), "updated-secret");
  await manager.remove(edited);
  assert.equal(manager.profiles().length, 3);
  confirmation.value = "Remove";
  await manager.remove(edited);
  assert.equal(manager.profiles().length, 2);
  assert.equal(secrets.has("dbtuna.password.1"), false);
  assert.equal(secrets.has("dbtuna.password.0"), true);
});
