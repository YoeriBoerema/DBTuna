import { testPort } from "../helpers/ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  withMysql,
  mysqlRows,
  mysqlConfig,
  openMysql,
} from "../../src/extension/connection/mysqlClient";
import type { Profile } from "../../src/extension/connection/profile";
import { streamMysql } from "../../src/extension/services/mysqlResults";
import { ResultCollector } from "../../src/extension/services/resultCollector";
import { mysqlConnector } from "../../src/extension/connectors/mysqlConnector";
import { readMetadata } from "../../src/extension/metadata/readMetadata";
import { executeMysqlScript } from "../../src/extension/services/mysqlScripts";
const enabled = process.env.DBTUNA_MYSQL_TEST === "1";
const password = process.env.DBTUNA_MYSQL_TEST_PASSWORD;
const profile: Profile = {
  id: "test",
  name: "Disposable",
  type: "mysql",
  host: "127.0.0.1",
  port: testPort(55442),
  database: "dbtuna_integration",
  user: "dbtuna",
  ssl: "disable",
};
test(
  "owned MySQL session, multiple results and estimated plans",
  { skip: !enabled },
  async () => {
    assert.ok(password);
    const controller = new AbortController();
    await withMysql(
      profile,
      password,
      controller.signal,
      async (connection) => {
        await mysqlRows(
          connection,
          "CREATE TEMPORARY TABLE dbtuna_tmp (id BIGINT UNSIGNED, amount DECIMAL(40,20))",
        );
        await mysqlRows(
          connection,
          "INSERT INTO dbtuna_tmp VALUES (18446744073709551615, 12345678901234567890.12345678901234567890)",
        );
        const collector = new ResultCollector(true);
        await streamMysql(
          connection,
          "SELECT id AS x, amount AS x, NULL AS n, '' AS e FROM dbtuna_tmp",
          collector,
        );
        assert.deepEqual(collector.results.sets[0].rows[0], [
          "18446744073709551615",
          "12345678901234567890.12345678901234567890",
          null,
          "",
        ]);
        collector.dispose();
        await mysqlRows(
          connection,
          "CREATE PROCEDURE dbtuna_multi() BEGIN SELECT 1 AS a; SELECT 2 AS b; SELECT 3 AS c; END",
        );
        try {
          const sets = new ResultCollector(true);
          await streamMysql(connection, "CALL dbtuna_multi()", sets);
          assert.equal(sets.results.sets.length, 3);
          sets.dispose();
        } finally {
          await mysqlRows(connection, "DROP PROCEDURE dbtuna_multi");
        }
      },
    );
    const result = await mysqlConnector.collectEstimated(
      profile,
      password,
      "SELECT 1",
    );
    assert.equal(mysqlConnector.parse(result.raw)[0].database.engine, "mysql");
    await assert.rejects(() =>
      mysqlConnector.collectActual(profile, password, "SELECT 1"),
    );
    assert.ok(
      (
        await readMetadata(profile, password, "schemas", {}, controller.signal)
      ).some((r) => r.name === profile.database),
    );
  },
);
test(
  "owned MySQL scripts preserve session and stop on error",
  { skip: !enabled },
  async () => {
    assert.ok(password);
    const events: import("../../packages/plan-core/src/queryResults").QueryResultsEvent[] =
      [];
    await executeMysqlScript(
      profile,
      password,
      "SET @n=7; CREATE TEMPORARY TABLE t (n INT); INSERT INTO t VALUES (@n); SELECT n FROM t; SELECT missing FROM t; SELECT 9;",
      new AbortController().signal,
      (e) => events.push(e),
      () => {},
      () => {},
      true,
    );
    assert.equal(events.filter((e) => e.status === "complete").length, 4);
    assert.equal(events.at(-2)?.status, "error");
    assert.equal(events.at(-1)?.status, "skipped");
  },
);

test(
  "owned MySQL metadata and retained browsing",
  { skip: !enabled },
  async () => {
    assert.ok(password);
    const { verifyMetadata } = await import("../helpers/metadata");
    await withMysql(profile, password, undefined, (c) =>
      verifyMetadata(profile, password, (sql) => mysqlRows(c, sql)),
    );
    const events: import("../../packages/plan-core/src/queryResults").QueryResultsEvent[] =
      [];
    const digits =
      "(SELECT 0 n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9)";
    const sql = `SELECT n, REPEAT('x',7000) AS detail FROM (SELECT a.n+10*b.n+100*c.n+1000*d.n+1 AS n FROM ${digits} a CROSS JOIN ${digits} b CROSS JOIN ${digits} c CROSS JOIN ${digits} d) q WHERE n<=2505 ORDER BY n;`;
    await executeMysqlScript(
      profile,
      password,
      sql,
      new AbortController().signal,
      (e) => events.push(e),
      () => {},
      () => {},
      false,
    );
    const event = events.at(-1);
    assert.equal(event?.status, "complete");
    if (event?.status !== "complete") throw Error("Query failed");
    const set = event.results.sets[0];
    const { resultData } =
      await import("../../src/extension/services/resultData");
    try {
      assert.equal(set.rowCount, 2505);
      assert.equal(set.retainedRows, 2505);
      assert.equal(resultData.page(set.dataId!, 1000)?.rows[0][0], "1001");
      assert.equal(resultData.get(set.dataId!)?.rows[0][1]?.length, 7000);
    } finally {
      resultData.clear();
    }
  },
);
test(
  "owned MySQL transaction and optional estimates execute once",
  { skip: !enabled },
  async () => {
    assert.ok(password);
    await withMysql(profile, password, undefined, async (observer) => {
      await mysqlRows(
        observer,
        "CREATE TABLE dbtuna_tx_test (id INT PRIMARY KEY)",
      );
      try {
        await withMysql(profile, password, undefined, async (c) => {
          await mysqlRows(c, "START TRANSACTION");
          await mysqlRows(c, "INSERT INTO dbtuna_tx_test VALUES (1)");
          await mysqlRows(c, "SAVEPOINT s");
          await mysqlRows(c, "INSERT INTO dbtuna_tx_test VALUES (2)");
          await mysqlRows(c, "ROLLBACK TO SAVEPOINT s");
          assert.equal(
            Number(
              (
                await mysqlRows(observer, "SELECT COUNT(*) FROM dbtuna_tx_test")
              )[0][0],
            ),
            0,
          );
          await mysqlRows(c, "COMMIT");
        });
        assert.equal(
          Number(
            (
              await mysqlRows(observer, "SELECT COUNT(*) FROM dbtuna_tx_test")
            )[0][0],
          ),
          1,
        );
        const events: import("../../packages/plan-core/src/queryResults").QueryResultsEvent[] =
          [];
        const plans: import("../../packages/plan-core/src/batch").PlanBatch[] =
          [];
        await executeMysqlScript(
          profile,
          password,
          "SET @n=0; SELECT @n:=@n+1; SELECT @n;",
          new AbortController().signal,
          (e) => events.push(e),
          (p) => plans.push(p),
          () => {},
          true,
        );
        const completed = events.filter((e) => e.status === "complete");
        assert.equal(completed.length, 3);
        assert.equal(completed[2].results.sets[0].rows[0][0], "1");
        assert.ok(plans.length > 0);
        assert.ok(
          plans.every((p) =>
            p.items.every((i) => i.plan?.application.planKind === "estimated"),
          ),
        );
        const { resultData } =
          await import("../../src/extension/services/resultData");
        resultData.clear();
      } finally {
        await mysqlRows(observer, "DROP TABLE dbtuna_tx_test");
      }
    });
  },
);
test(
  "owned MySQL cancellation stops server work and rejects untrusted TLS",
  { skip: !enabled },
  async () => {
    assert.ok(password);
    const abort = new AbortController();
    let thread = 0;
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const running = withMysql(profile, password, abort.signal, async (c) => {
      thread = c.threadId;
      ready();
      await mysqlRows(c, "SELECT SLEEP(30)");
    });
    const rejected = assert.rejects(running, /cancelled/i);
    await started;
    await new Promise((resolve) => setTimeout(resolve, 200));
    abort.abort();
    await rejected;
    await withMysql(profile, password, undefined, async (observer) => {
      const rows = await mysqlRows(observer, "SHOW PROCESSLIST");
      assert.ok(!rows.some((r) => Number(r[0]) === thread && r[4] === "Query"));
    });
    await assert.rejects(() =>
      withMysql(
        { ...profile, ssl: "verify" },
        password,
        undefined,
        async () => {},
      ),
    );
    await assert.rejects(() =>
      withMysql(profile, "incorrect-test-password", undefined, async () => {}),
    );
  },
);

test(
  "owned MySQL verifies the test CA and server identity",
  { skip: !enabled || !process.env.DBTUNA_MYSQL_TEST_CA },
  async () => {
    const ca = process.env.DBTUNA_MYSQL_TEST_CA!;
    const config = mysqlConfig({ ...profile, ssl: "verify" }, password);
    const c = await openMysql({
      ...config,
      ssl: { ca, rejectUnauthorized: true, verifyIdentity: true },
    });
    try {
      assert.equal(Number((await mysqlRows(c, "SELECT 1"))[0][0]), 1);
      await mysqlRows(c, "CREATE TEMPORARY TABLE dbtuna_missing (n INT)");
      await assert.rejects(
        () =>
          mysqlRows(
            c,
            "LOAD DATA LOCAL INFILE '/dbtuna-nonexistent-local-file' INTO TABLE dbtuna_missing",
          ),
        /streamFactory|LOCAL INFILE|local_infile/i,
      );
    } finally {
      c.destroy();
    }
  },
);

test(
  "owned MySQL blocked writes cancel without committing",
  { skip: !enabled },
  async () => {
    assert.ok(password);
    await withMysql(profile, password, undefined, async (observer) => {
      await mysqlRows(
        observer,
        "CREATE TABLE dbtuna_lock_test (id INT PRIMARY KEY, n INT)",
      );
      try {
        await mysqlRows(observer, "INSERT INTO dbtuna_lock_test VALUES (1, 0)");
        await withMysql(profile, password, undefined, async (blocker) => {
          await mysqlRows(blocker, "START TRANSACTION");
          await mysqlRows(
            blocker,
            "UPDATE dbtuna_lock_test SET n=1 WHERE id=1",
          );
          const abort = new AbortController();
          const running = withMysql(profile, password, abort.signal, (c) =>
            mysqlRows(c, "UPDATE dbtuna_lock_test SET n=2 WHERE id=1"),
          );
          const rejected = assert.rejects(running, /cancelled/i);
          try {
            let blocked = false;
            for (let i = 0; i < 100 && !blocked; i++) {
              const rows = await mysqlRows(observer, "SHOW PROCESSLIST");
              blocked = rows.some(
                (r) =>
                  typeof r[7] === "string" &&
                  r[7].startsWith("UPDATE dbtuna_lock_test SET n=2"),
              );
              if (!blocked)
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
            assert.ok(blocked, "Expected the owned update to be waiting");
          } finally {
            abort.abort();
            await rejected;
            await mysqlRows(blocker, "ROLLBACK");
          }
        });
        assert.equal(
          Number(
            (
              await mysqlRows(
                observer,
                "SELECT n FROM dbtuna_lock_test WHERE id=1",
              )
            )[0][0],
          ),
          0,
        );
      } finally {
        await mysqlRows(observer, "DROP TABLE dbtuna_lock_test");
      }
    });
  },
);
test(
  "owned MySQL delimiter and mode transitions",
  { skip: !enabled },
  async () => {
    assert.ok(password);
    const events: import("../../packages/plan-core/src/queryResults").QueryResultsEvent[] =
      [];
    const sql = [
      "DELIMITER $$",
      "CREATE PROCEDURE dbtuna_script_proc() BEGIN SELECT 1; SELECT 2; END$$",
      "DELIMITER ;",
      "CALL dbtuna_script_proc(); SET SESSION sql_mode='NO_BACKSLASH_ESCAPES,ANSI_QUOTES';",
      "SELECT 'x" + String.fromCharCode(92) + "';",
    ].join("\n");
    try {
      await executeMysqlScript(
        profile,
        password,
        sql,
        new AbortController().signal,
        (e) => events.push(e),
        () => {},
        () => {},
        false,
      );
      const complete = events.filter((e) => e.status === "complete");
      assert.equal(complete.length, 4);
      assert.equal(complete[1].results.sets.length, 2);
      assert.equal(
        complete[3].results.sets[0].rows[0][0],
        "x" + String.fromCharCode(92),
      );
    } finally {
      await withMysql(profile, password, undefined, (c) =>
        mysqlRows(c, "DROP PROCEDURE IF EXISTS dbtuna_script_proc"),
      );
      const { resultData } =
        await import("../../src/extension/services/resultData");
      resultData.clear();
    }
  },
);
