import assert from "node:assert/strict";
import { loadAdapter, openPreview } from "./helpers/browserHarness.mjs";
const { MysqlAdapter } = await loadAdapter("mysql");
const plan = new MysqlAdapter().parse({
  query_block: {
    nested_loop: [
      {
        table: {
          table_name: "<script>unsafe</script>",
          access_type: "ALL",
          rows_examined_per_scan: 20,
        },
      },
      { table: { table_name: "orders", access_type: "ref", key: "ix_orders" } },
    ],
  },
});
plan.query = "SELECT 1";
plan.application.executionAvailable = false;
plan.application.executionUnavailableReason =
  "MySQL actual plans are unavailable. Run SQL from the editor.";
const batch = {
  kind: "dbtuna-batch",
  schemaVersion: "1.0",
  id: "mysql-browser",
  items: [{ index: 1, status: "complete", sql: plan.query, plan }],
};
const { browser, page, errors } = await openPreview({
  name: "mysql",
  state: { batch },
  viewport: { width: 1400, height: 900 },
});
try {
  const section = page.getByRole("region", { name: "Query 1", exact: true });
  await section.locator(".operator").first().waitFor();
  const run = section.getByRole("button", {
    name: "Run query and collect actual plan",
  });
  assert.equal(await run.isDisabled(), true);
  assert.match(await run.getAttribute("title"), /unavailable/);
  assert.equal(await page.locator("script:has-text('unsafe')").count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "MySQL estimated plan and unavailable actual action rendered safely.",
  );
} finally {
  await browser.close();
}
