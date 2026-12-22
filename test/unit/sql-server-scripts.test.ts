import { test } from "node:test";
import assert from "node:assert/strict";
import {
  executeSqlServerScript,
  splitSqlServerScript,
} from "../../src/extension/services/sqlServerScripts";
import type { QueryResultsEvent } from "../../packages/plan-core/src/queryResults";
import type { Profile } from "../../src/extension/connection/profile";
import type { withSqlServer } from "../../src/extension/connection/sqlServerClient";
const profile: Profile = {
  id: "test",
  name: "test",
  type: "sqlserver",
  host: "127.0.0.1",
  port: 1433,
  database: "test",
  user: "test",
  ssl: "disable",
  authentication: "default",
};
test("script splitting preserves modules, strings, comments and GO batch context", () => {
  const sql =
    "CREATE OR ALTER FUNCTION dbo.f(@a int) RETURNS int AS BEGIN IF @a IS NULL RETURN 0; RETURN @a; END\nGO -- end\nCREATE TABLE #t(id int); INSERT INTO #t VALUES(1); SELECT * FROM #t;";
  const batches = splitSqlServerScript(sql);
  assert.equal(batches.length, 2);
  assert.match(batches[0], /RETURN 0; RETURN @a/);
  assert.equal(
    splitSqlServerScript("SELECT 'GO\nGO'; -- comment\nGO\nSELECT 2").length,
    2,
  );
  for (const invalid of [
    "SELECT 1\nGO 2",
    ":r other.sql",
    "SELECT $(variable)",
    "!! dir",
  ])
    assert.throws(() => splitSqlServerScript(invalid), /SQLCMD|repetition/);
});
test("scripts execute once on one connection, accept no plans, retain rows and stop after errors", async () => {
  const calls: string[] = [];
  const events: QueryResultsEvent[] = [];
  let connections = 0;
  const connect = (async (_p, _pw, action) => {
    connections++;
    return action(async (sql, options) => {
      calls.push(sql);
      if (sql === "bad") throw new Error("must be mapped by driver");
      if (sql === "SELECT 1") {
        options?.results?.start(["id"]);
        options?.results?.row([1]);
      }
      return [];
    });
  }) as typeof withSqlServer;
  await executeSqlServerScript(
    profile,
    undefined,
    ["CREATE FUNCTION body", "SELECT 1"],
    new AbortController().signal,
    (event) => events.push(event),
    () => {},
    () => {},
    connect,
  );
  assert.equal(connections, 1);
  assert.deepEqual(calls, [
    "SELECT HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'SHOWPLAN')",
    "CREATE FUNCTION body",
    "SELECT 1",
  ]);
  assert.deepEqual(
    events
      .filter((event) => event.status === "complete")
      .map((event) => event.results.sets.length),
    [0, 1],
  );
  assert.ok(events.every((event) => !event.planId));
  calls.length = 0;
  events.length = 0;
  await executeSqlServerScript(
    profile,
    undefined,
    ["SELECT 1", "bad", "never"],
    new AbortController().signal,
    (event) => events.push(event),
    () => {},
    () => {},
    connect,
  );
  assert.ok(!calls.includes("never"));
  assert.deepEqual(
    events
      .filter(
        (event) => event.status !== "pending" && event.status !== "running",
      )
      .map((event) => event.status),
    ["complete", "error", "skipped"],
  );
});
test("script cancellation skips later batches without replaying SQL", async () => {
  const abort = new AbortController();
  const events: QueryResultsEvent[] = [];
  const calls: string[] = [];
  const connect = (async (_p, _pw, action) =>
    action(async (sql) => {
      calls.push(sql);
      if (sql === "first") abort.abort();
      return [];
    })) as typeof withSqlServer;
  await executeSqlServerScript(
    profile,
    undefined,
    ["first", "never"],
    abort.signal,
    (event) => events.push(event),
    () => {},
    () => {},
    connect,
  );
  assert.deepEqual(calls, [
    "SELECT HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'SHOWPLAN')",
    "first",
  ]);
  assert.deepEqual(
    events.slice(-2).map((event) => event.status),
    ["cancelled", "skipped"],
  );
});

test("ordinary SQL Server execution never enables instrumentation when the setting is off", async () => {
  const calls: string[] = [];
  const connect = (async (_p, _pw, action) =>
    action(async (sql) => {
      calls.push(sql);
      return [];
    })) as typeof withSqlServer;
  await executeSqlServerScript(
    profile,
    undefined,
    ["CREATE FUNCTION body"],
    new AbortController().signal,
    () => {},
    () => {},
    () => {},
    connect,
    { liveStatistics: false },
  );
  assert.deepEqual(calls, ["CREATE FUNCTION body"]);
});
