import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resultData,
  DATA_LIMITS,
  delimited,
} from "../../src/extension/services/resultData";
import { ResultCollector } from "../../src/extension/services/resultCollector";
test("retained results page without SQL replay and keep full values, duplicate headers and exact integer sorting", () => {
  resultData.clear();
  const collector = new ResultCollector(true);
  collector.start(["id", "id", "value"], ["bigint", "text", "text"]);
  for (let i = 0; i < 2501; i++)
    collector.row([String(i), null, i === 0 ? "x".repeat(8000) : "row " + i]);
  const set = collector.results.sets[0];
  assert.equal(set.rows.length, 1000);
  assert.equal(set.retainedRows, 2501);
  assert.ok(set.dataId);
  const first = resultData.page(set.dataId!, 0)!;
  const second = resultData.page(set.dataId!, 1000)!;
  assert.equal(first.rows.length, 1000);
  assert.equal(second.rows[0][0], "1000");
  assert.equal(resultData.get(set.dataId!)!.rows[0][2]?.length, 8000);
  assert.ok((first.rows[0][2]?.length ?? 0) < 8000);
  const filtered = resultData.page(set.dataId!, 0, "row 249", 0, true)!;
  assert.equal(filtered.total, 11);
  assert.equal(filtered.rows[0][0], "2499");
  const exact = resultData.create(["n"], ["bigint"]);
  resultData.append(exact, ["9007199254740993"]);
  resultData.append(exact, ["9007199254740992"]);
  assert.deepEqual(resultData.page(exact, 0, "", 0)!.rows, [
    ["9007199254740992"],
    ["9007199254740993"],
  ]);
  resultData.drop(set.dataId!);
  assert.equal(resultData.page(set.dataId!, 0), undefined);
  resultData.clear();
});
test("retained value and aggregate memory limits are explicit and cannot grow without bound", () => {
  resultData.clear();
  const id = resultData.create(["v"]);
  resultData.append(id, ["x".repeat(DATA_LIMITS.cellCharacters + 20)]);
  assert.equal(
    resultData.get(id)!.rows[0][0]?.length,
    DATA_LIMITS.cellCharacters,
  );
  assert.equal(resultData.get(id)!.clipped.has("0:0"), true);
  for (let i = 0; i < 70; i++)
    resultData.append(id, ["x".repeat(DATA_LIMITS.cellCharacters)]);
  const entry = resultData.get(id)!;
  assert.ok(entry.bytes <= DATA_LIMITS.bytes);
  assert.equal(entry.limited, true);
  assert.ok(entry.rows.length < 70);
  resultData.clear();
});
test("CSV export preserves separators, quotes, empty strings, nulls and duplicate column names", () => {
  assert.equal(
    delimited(
      ["same", "same"],
      [
        [null, ""],
        ["a,b", 'a"b'],
        ["a\nb", "value"],
      ],
    ),
    '"same","same"\r\n,""\r\n"a,b","a""b"\r\n"a\nb","value"',
  );
});

test("numeric sorting preserves decimal precision and failed collectors release retained rows", () => {
  resultData.clear();
  const id = resultData.create(["n"], ["numeric"]);
  const values = [
    "9007199254740992.2",
    "9007199254740992.1",
    "-2.1",
    "0",
    "1e-8",
    "-2.2",
  ];
  values.forEach((value) => resultData.append(id, [value]));
  assert.deepEqual(
    resultData.page(id, 0, "", 0)!.rows.map((row) => row[0]),
    ["-2.2", "-2.1", "0", "1e-8", "9007199254740992.1", "9007199254740992.2"],
  );
  const collector = new ResultCollector(true);
  collector.start(["id"]);
  collector.row([1]);
  const dataId = collector.results.sets[0].dataId!;
  assert.ok(resultData.get(dataId));
  collector.dispose();
  assert.equal(resultData.get(dataId), undefined);
  resultData.clear();
});

test("wide escaped Unicode rows still make progress within the IPC page budget", () => {
  resultData.clear();
  const id = resultData.create(
    Array.from({ length: 200 }, (_v, index) => "c" + index),
  );
  resultData.append(id, Array(200).fill("\ud800".repeat(5000)));
  resultData.append(id, Array(200).fill("value"));
  const page = resultData.page(id, 0)!;
  assert.ok(page.rows.length > 0);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 2 * 1024 * 1024);
  resultData.clear();
});
