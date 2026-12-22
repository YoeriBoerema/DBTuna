import test from "node:test";
import assert from "node:assert/strict";
import {
  MysqlScript,
  mysqlMode,
  splitMysql,
  mysqlExplainable,
} from "../../src/extension/sql/mysqlScript";
import { MysqlAdapter } from "../../packages/adapter-mysql/src/mysqlAdapter";
import {
  quoteMysqlIdentifier,
  mysqlCatalog,
} from "../../src/extension/metadata/mysqlCatalog";
import { profileSchema } from "../../src/extension/connection/profile";
test("MySQL lexical boundaries and delimiters", () => {
  assert.deepEqual(splitMysql("SELECT ';', `a;b`; # comment\nSELECT 2;"), [
    "SELECT ';', `a;b`",
    "# comment\nSELECT 2",
  ]);
  const sql =
    "DELIMITER $$\nCREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END$$\nDELIMITER //\nCALL p()//\nDELIMITER ;\nSELECT 3;";
  assert.deepEqual(splitMysql(sql), [
    "CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END",
    "CALL p()",
    "SELECT 3",
  ]);
  assert.throws(() => splitMysql("DELIMITER nope\nSELECT 1"));
  assert.throws(() => splitMysql("SELECT 1 \\G"));
  assert.throws(() => splitMysql("source file.sql"));
  assert.equal(splitMysql("SELECT 1--x; SELECT 2").length, 2);
  assert.throws(() => mysqlExplainable("/*! SELECT 1 */"));
  assert.throws(() => splitMysql("SELECT 1;".repeat(21)));
});
test("MySQL mode changes affect incremental lexing", () => {
  const script = new MysqlScript(
    "SET sql_mode='NO_BACKSLASH_ESCAPES'; SELECT 'x\\'; SELECT 2;",
  );
  assert.ok(script.next(mysqlMode("")));
  assert.equal(script.next(mysqlMode("NO_BACKSLASH_ESCAPES")), "SELECT 'x\\'");
  assert.equal(script.next(mysqlMode("")), "SELECT 2");
});
test("MySQL plan preserves estimates and ordered children", () => {
  const plan = new MysqlAdapter().parse({
    query_block: {
      cost_info: { query_cost: "3.5" },
      nested_loop: [
        {
          table: {
            table_name: "a",
            access_type: "ALL",
            rows_examined_per_scan: 7,
          },
        },
        { table: { table_name: "b", access_type: "ref", key: "ix" } },
      ],
    },
  });
  assert.equal(plan.nodes[0].estimates?.totalCost, 3.5);
  assert.deepEqual(
    plan.nodes.filter((n) => n.object?.relation).map((n) => n.object?.relation),
    ["a", "b"],
  );
  assert.ok(plan.nodes.every((n) => !n.actuals));
  assert.throws(() => new MysqlAdapter().parse("{"));
});
test("MySQL catalog values and profiles", () => {
  assert.equal(quoteMysqlIdentifier("a`b"), "`a``b`");
  assert.match(mysqlCatalog.relationships, /ORDINAL_POSITION/);
  assert.ok(
    profileSchema.safeParse({
      id: "x",
      name: "x",
      type: "mysql",
      host: "localhost",
      port: 3306,
      database: "x",
      user: "x",
      ssl: "verify",
    }).success,
  );
});
