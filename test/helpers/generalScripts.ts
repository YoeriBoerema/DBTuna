import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Profile } from "../../src/extension/connection/profile";
import type { QueryResultsEvent } from "../../packages/plan-core/src/queryResults";
import { splitOtherScript } from "../../src/extension/services/otherScriptSessions";
import { executeOtherScript } from "../../src/extension/services/otherScripts";
import { withOracle } from "../../src/extension/connection/oracleClient";
export async function verifyGeneralScripts(profile: Profile, password: string) {
  const table =
    "DBTUNA_S_" + randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const pg = profile.type === "postgresql";
  const sql = pg
    ? `CREATE TEMP TABLE ${table}(id int); CREATE TEMP SEQUENCE script_once;
CREATE FUNCTION pg_temp.script_once() RETURNS bigint AS $fn$ BEGIN RETURN nextval('script_once'); END; $fn$ LANGUAGE plpgsql;
SELECT pg_temp.script_once(); SELECT currval('script_once'); BEGIN; INSERT INTO ${table} VALUES(1); ROLLBACK; SELECT COUNT(*) FROM ${table}; SELECT 1/0; SELECT 99;`
    : `CREATE GLOBAL TEMPORARY TABLE ${table}(id NUMBER) ON COMMIT PRESERVE ROWS;
BEGIN INSERT INTO ${table} VALUES(2); END;
/
SELECT * FROM ${table};
DECLARE c SYS_REFCURSOR; BEGIN OPEN c FOR SELECT id FROM ${table}; DBMS_SQL.RETURN_RESULT(c); END;
/
SELECT * FROM DBTUNA_SCRIPT_MISSING; SELECT 99 FROM dual;`;
  const events: QueryResultsEvent[] = [];
  try {
    await executeOtherScript(
      profile,
      password,
      splitOtherScript(profile, sql),
      new AbortController().signal,
      (event) => events.push(event),
      () => {},
      () => {},
    );
    const finished = events.filter(
      (event) => event.status !== "pending" && event.status !== "running",
    );
    assert.equal(finished.at(-1)?.status, "skipped");
    assert.equal(finished.at(-2)?.status, "error");
    const rows = (index: number) => {
      const event = finished[index];
      assert.equal(event.status, "complete");
      return event.status === "complete" ? event.results.sets[0].rows : [];
    };
    if (pg) {
      assert.deepEqual(rows(3), [["1"]]);
      assert.deepEqual(rows(4), [["1"]]);
      assert.deepEqual(rows(8), [["0"]]);
    } else {
      assert.deepEqual(rows(2), [["2"]]);
      assert.deepEqual(rows(3), [["2"]]);
    }
  } finally {
    if (!pg)
      await withOracle(profile, password, (connection) =>
        connection.execute(`DROP TABLE ${table}`),
      );
  }
}
