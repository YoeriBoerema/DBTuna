import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { ResultCollector } from "../../src/extension/services/resultCollector";
import { RESULT_LIMITS } from "../../packages/plan-core/src/queryResults";

test("result previews preserve duplicate headers, nulls, empty strings and safe native values", () => {
  const collector = new ResultCollector();
  collector.start([
    "same",
    "same",
    "empty",
    "binary",
    "integer",
    "timestamp",
    "lob",
  ]);
  const lob = new Readable({
    read() {
      throw Error("LOB must not be read");
    },
  });
  collector.row([
    null,
    "<script>alert(1)</script>",
    "",
    Buffer.from([0, 255]),
    1234567890123456789n,
    new Date("2026-12-21T00:00:00Z"),
    lob,
  ]);
  assert.deepEqual(collector.results.sets[0].rows, [
    [
      null,
      "<script>alert(1)</script>",
      "",
      "0x00ff",
      "1234567890123456789",
      "2026-12-21T00:00:00.000Z",
      "[LOB — contents not loaded]",
    ],
  ]);
  assert.equal(collector.results.sets[0].rowCount, 1);
  assert.equal(lob.destroyed, false);
  lob.destroy();
});

test("result previews drain counts while bounding rows, columns, cells, sets and total bytes", () => {
  const collector = new ResultCollector();
  collector.start(
    Array.from({ length: RESULT_LIMITS.columns + 1 }, (_, i) => "column" + i),
  );
  collector.row(
    Array(RESULT_LIMITS.columns + 1).fill(
      "x".repeat(RESULT_LIMITS.cellCharacters + 20),
    ),
  );
  assert.equal(collector.results.sets[0].columns.length, RESULT_LIMITS.columns);
  assert.equal(collector.results.sets[0].truncated, true);
  for (let i = 0; i < RESULT_LIMITS.rows + 10; i++)
    collector.row(Array(RESULT_LIMITS.columns).fill("x".repeat(100)));
  const set = collector.results.sets[0];
  assert.equal(set.rowCount, RESULT_LIMITS.rows + 11);
  assert.ok(set.rows.length <= RESULT_LIMITS.rows);
  assert.ok(
    Buffer.byteLength(JSON.stringify(collector.results)) <=
      RESULT_LIMITS.bytes + 4096,
  );
  const many = new ResultCollector();
  for (let i = 0; i < RESULT_LIMITS.sets + 10; i++) many.start(["id"]);
  assert.equal(many.results.sets.length, RESULT_LIMITS.sets);
  assert.match(many.results.notice!, /omitted/);
});

test("empty result sets retain column metadata", () => {
  const collector = new ResultCollector();
  collector.start(["id"]);
  assert.deepEqual(collector.results.sets, [
    { columns: ["id"], rows: [], rowCount: 0, truncated: false },
  ]);
});
