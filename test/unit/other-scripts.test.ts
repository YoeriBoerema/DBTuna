import { test } from "node:test";
import assert from "node:assert/strict";
import { splitOtherScript } from "../../src/extension/services/otherScriptSessions";
import { executeOtherScript } from "../../src/extension/services/otherScripts";
import type { Profile } from "../../src/extension/connection/profile";
import type { QueryResultsEvent } from "../../packages/plan-core/src/queryResults";
const pg: Profile = {
  id: "test",
  name: "test",
  type: "postgresql",
  host: "localhost",
  port: 5432,
  database: "test",
  user: "test",
  ssl: "disable",
};
const oracle: Profile = { ...pg, type: "oracle", port: 1521 };
test("script lexers retain dollar-quoted functions, PL/SQL modules and session changes", () => {
  assert.equal(
    splitOtherScript(
      pg,
      "CREATE FUNCTION f() RETURNS int AS $body$ BEGIN RETURN 1; END; $body$ LANGUAGE plpgsql; SELECT f();",
    ).length,
    2,
  );
  const sql =
    "ALTER SESSION SET CURRENT_SCHEMA=test;\nCREATE OR REPLACE FUNCTION f RETURN NUMBER IS BEGIN RETURN 1; END;\n/\nBEGIN NULL; NULL; END;\n/\nSELECT f() FROM dual;";
  const parts = splitOtherScript(oracle, sql);
  assert.equal(parts.length, 4);
  assert.match(parts[1], /END;$/);
  assert.match(parts[2], /END;$/);
  assert.ok(!parts[3].endsWith(";"));
  assert.throws(() => splitOtherScript(pg, "\\i other.sql"), /psql/);
  assert.throws(() => splitOtherScript(pg, "COPY t FROM STDIN;"), /STDIN/);
  assert.throws(
    () => splitOtherScript(oracle, "SET SERVEROUTPUT ON\nBEGIN NULL; END;\n/"),
    /SQL\*Plus/,
  );
});
test("general script orchestration retains successes, stops on native errors and preserves request identity", async () => {
  const events: QueryResultsEvent[] = [];
  const calls: string[] = [];
  const connect: typeof import("../../src/extension/services/otherScriptSessions").withOtherScript =
    async (_profile, _password, _signal, action) =>
      action(async (sql) => {
        calls.push(sql);
        if (sql === "bad")
          throw new (
            await import("../../packages/plan-core/src/errors")
          ).UserFacingError("native failure");
        return { results: { sets: [] }, plans: [] };
      });
  await executeOtherScript(
    pg,
    undefined,
    ["CREATE FUNCTION body", "bad", "never"],
    new AbortController().signal,
    (event) => events.push(event),
    () => {},
    () => {},
    connect,
  );
  assert.deepEqual(calls, ["CREATE FUNCTION body", "bad"]);
  assert.deepEqual(
    events
      .filter(
        (event) => event.status !== "pending" && event.status !== "running",
      )
      .map((event) => event.status),
    ["complete", "error", "skipped"],
  );
  assert.ok(events.every((event) => event.batchId === events[0].batchId));
});
