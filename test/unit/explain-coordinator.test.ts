import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import type { ExplainCoordinator } from "../../src/extension/services/explainCoordinator";
import type { Profile } from "../../src/extension/connection/profile";
test("ordinary execution is independent of estimates, samples statistics configuration, and respects cancellation/trust", async () => {
  const bundle = await build({
    entryPoints: ["src/extension/services/explainCoordinator.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    packages: "external",
    external: ["./sqlServerScripts", "./otherScriptSessions", "./otherScripts"],
  });
  const profile: Profile = {
    id: "p",
    name: "test",
    type: "sqlserver",
    host: "localhost",
    port: 1433,
    database: "test",
    user: "test",
    ssl: "disable",
  };
  let statistics = false,
    selected: Profile | undefined = profile,
    trust = true,
    changeTrust = false,
    opens = 0,
    pickers = 0;
  let release: () => void = () => {};
  let gate: Promise<void> | undefined;
  const calls: unknown[][] = [];
  const execute = async (...args: unknown[]) => {
    calls.push(args);
    (args[6] as () => void)();
    if (statistics)
      (args[5] as (batch: unknown) => void)({
        items: [{ plan: { id: "script-plan" } }],
      });
    await gate;
    (args[6] as () => void)();
  };
  const stub = {
    workspace: {
      get isTrusted() {
        return trust;
      },
      getConfiguration: () => ({ get: () => statistics }),
    },
    window: {
      activeTextEditor: {
        document: { getText: () => "CREATE FUNCTION body" },
        selection: { isEmpty: true },
      },
    },
  };
  const module = {
    exports: {} as { ExplainCoordinator: typeof ExplainCoordinator },
  };
  const require = createRequire(import.meta.url);
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    (id: string) =>
      id === "vscode"
        ? stub
        : id === "./sqlServerScripts"
          ? {
              splitSqlServerScript: (sql: string) => [sql],
              executeSqlServerScript: execute,
            }
          : id === "./otherScriptSessions"
            ? { splitOtherScript: () => [], withOtherScript: () => {} }
            : id === "./otherScripts"
              ? { executeOtherScript: execute }
              : require(id),
    module,
    module.exports,
  );
  type Args = ConstructorParameters<typeof ExplainCoordinator>;
  const coordinator = new module.exports.ExplainCoordinator(
    {
      active: async () => {
        pickers++;
        return selected;
      },
      profiles: () => [profile],
      password: async () => {
        if (changeTrust) trust = false;
        return "secret";
      },
    } as unknown as Args[0],
    {
      openInBackground: async () => {
        opens++;
      },
      showBatch: () => {
        opens++;
      },
    } as unknown as Args[1],
    {} as Args[2],
    () => {},
  );
  coordinator.explain = async () => {
    throw Error("Ordinary runs must not require Explain");
  };
  await coordinator.runQuery();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][8], { liveStatistics: false });
  assert.equal(opens, 0);
  statistics = true;
  await coordinator.runQuery();
  assert.deepEqual(calls[1][8], { liveStatistics: true });
  assert.equal(opens, 0, "running a query must never open the plan viewer");
  assert.equal(coordinator.scriptPlan("script-plan")?.id, "script-plan");
  gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const running = coordinator.runQuery();
  await new Promise<void>((resolve) => setImmediate(resolve));
  await assert.rejects(coordinator.runQuery(), /already running/);
  release();
  await running;
  gate = undefined;
  changeTrust = true;
  await assert.rejects(coordinator.runQuery(), /trust or connection changed/);
  assert.equal(calls.length, 3);
  changeTrust = false;
  trust = true;
  selected = undefined;
  const before = pickers;
  await coordinator.runQuery();
  assert.equal(pickers, before + 1, "cancelling the picker must not reopen it");
  assert.equal(calls.length, 3);
});
