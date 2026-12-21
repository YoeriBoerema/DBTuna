import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import type { ExplainCoordinator } from "../../src/extension/services/explainCoordinator";
import type { PlanBatch } from "../../packages/plan-core/src/batch";
import { databaseError } from "../../src/extension/connection/databaseErrors";
import { PostgresAdapter } from "../../packages/adapter-postgres/src/postgresAdapter";

test("Run Query preserves controlled planning diagnostics instead of claiming SELECT is unsupported", async () => {
  const bundle = await build({
    entryPoints: ["src/extension/services/explainCoordinator.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    packages: "external",
  });
  const module = {
    exports: {} as { ExplainCoordinator: typeof ExplainCoordinator },
  };
  const require = createRequire(import.meta.url);
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    (id: string) => (id === "vscode" ? {} : require(id)),
    module,
    module.exports,
  );
  const batch: PlanBatch = {
    kind: "dbtuna-batch",
    schemaVersion: "1.0",
    id: "batch",
    items: [],
  };
  const calls: unknown[][] = [];
  type Arguments = ConstructorParameters<typeof ExplainCoordinator>;
  const coordinator = new module.exports.ExplainCoordinator(
    {} as Arguments[0],
    { batch } as Arguments[1],
    {
      run: async (...args: unknown[]) => {
        calls.push(args);
      },
    } as unknown as Arguments[2],
    () => {},
  );
  coordinator.explain = async (forExecution) => {
    assert.equal(forExecution, true);
    return batch;
  };
  const error = databaseError({
    errorNum: 902,
    message: "ORA-00902: invalid datatype",
  });
  assert.equal(error.message, "ORA-00902: invalid datatype");
  assert.ok(!error.message.includes("private"));
  for (const status of ["error", "skipped", "cancelled"] as const) {
    batch.items = [
      {
        index: 1,
        sql: "SELECT CAST(1 AS text) FROM dual",
        status,
        error: error.message,
      },
    ];
    await assert.rejects(coordinator.runQuery(), { message: error.message });
  }
  assert.equal(calls.length, 0);
  const plan = new PostgresAdapter().parse([
    { Plan: { "Node Type": "Result", "Total Cost": 1 } },
  ]);
  batch.items = [{ index: 1, sql: "SELECT 1", status: "complete", plan }];
  await coordinator.runQuery();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], plan.id);
  assert.equal(calls[0][2], true);
  batch.items.push({ ...batch.items[0], index: 2 });
  await assert.rejects(coordinator.runQuery(), /requires one supported/);
  assert.equal(calls.length, 1);
});
