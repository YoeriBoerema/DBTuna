import assert from "node:assert/strict";
import type { Profile } from "../../src/extension/connection/profile";
import type { QueryResultsEvent } from "../../packages/plan-core/src/queryResults";
import { executeOtherScript } from "../../src/extension/services/otherScripts";
import { withOtherScript } from "../../src/extension/services/otherScriptSessions";
import { executeSqlServerScript } from "../../src/extension/services/sqlServerScripts";
import { withSqlServer } from "../../src/extension/connection/sqlServerClient";
import { resultData } from "../../src/extension/services/resultData";
export async function verifyResultBrowsing(profile: Profile, password: string) {
  resultData.clear();
  const query =
    profile.type === "postgresql"
      ? "SELECT n AS id, CASE WHEN n=1 THEN repeat('x',7000) ELSE 'row '||n END AS detail FROM generate_series(1,2505) n ORDER BY n"
      : profile.type === "oracle"
        ? "SELECT level AS id, RPAD('x',CASE WHEN level=1 THEN 2000 ELSE 4 END,'x') AS detail FROM dual CONNECT BY level<=2505"
        : "WITH n AS (SELECT TOP(2505) ROW_NUMBER() OVER(ORDER BY (SELECT NULL)) AS id FROM sys.all_objects a CROSS JOIN sys.all_objects b) SELECT id, CASE WHEN id=1 THEN REPLICATE(CAST(N'x' AS nvarchar(max)),7000) ELSE CONCAT(N'row ',id) END AS detail FROM n ORDER BY id";
  const events: QueryResultsEvent[] = [];
  let actualPlans = false;
  const received = (
    batch: import("../../packages/plan-core/src/batch").PlanBatch,
  ) => {
    actualPlans ||= batch.items.some(
      (item) => item.plan?.application.planKind === "actual",
    );
  };
  const run = async (sql: string, liveStatistics = false) => {
    if (profile.type === "sqlserver")
      await executeSqlServerScript(
        profile,
        password,
        [sql],
        new AbortController().signal,
        (event) => events.push(event),
        received,
        () => {},
        withSqlServer,
        { liveStatistics },
      );
    else
      await executeOtherScript(
        profile,
        password,
        [sql],
        new AbortController().signal,
        (event) => events.push(event),
        received,
        () => {},
        (p, pw, signal, action) =>
          withOtherScript(p, pw, signal, action, { liveStatistics }),
      );
  };
  await run(query);
  const complete = events.at(-1);
  assert.equal(complete?.status, "complete");
  if (complete?.status !== "complete") throw Error("Ordinary SELECT failed");
  const set = complete.results.sets[0];
  assert.equal(set.rowCount, 2505);
  assert.equal(set.retainedRows, 2505);
  assert.ok(set.dataId);
  assert.equal(complete.planId, undefined);
  const page = resultData.page(set.dataId!, 1000)!;
  assert.equal(page.rows.length, 1000);
  assert.equal(page.rows[0][0], "1001");
  assert.equal(
    resultData.get(set.dataId!)!.rows[0][1]?.length,
    profile.type === "oracle" ? 2000 : 7000,
  );
  events.length = 0;
  await run(query, true);
  assert.equal(events.at(-1)?.status, "complete");
  assert.equal(
    actualPlans,
    true,
    "enabled live statistics should produce runtime plans when permitted",
  );
  if (profile.type === "oracle") {
    events.length = 0;
    await run("SELECT TO_CLOB(RPAD('x',2000,'x')) AS detail FROM dual");
    const lob = events.at(-1);
    assert.equal(lob?.status, "complete");
    if (lob?.status === "complete")
      assert.equal(
        resultData.get(lob.results.sets[0].dataId!)!.rows[0][0]?.length,
        2000,
      );
  }
  resultData.clear();
  console.log(
    "Verified " +
      profile.type +
      " ordinary execution without statistics, 2,505 retained rows, cached paging and full retained values.",
  );
}
