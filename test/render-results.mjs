import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
mkdirSync("work", { recursive: true });
const file = resolve("work/results-preview.html");
writeFileSync(
  file,
  `<html style="--vscode-editor-background:#181c25;--vscode-editor-foreground:#dee6f4;--vscode-editorWidget-background:#252c39;--vscode-panel-border:#3a4457;--vscode-button-background:#1768a6;--vscode-button-foreground:white"><head><link rel="stylesheet" href="../dist/results.css"></head><body><div id="root"></div><script>window.__messages=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.__messages.push(m),setState:()=>{throw Error('Results must not be persisted')}})</script><script src="../dist/results.js"></script></body></html>`,
);
const browser = await chromium.launch({
  executablePath: process.env.DBTUNA_BROWSER,
  headless: true,
});
try {
  const page = await browser.newPage({
    locale: "en-US",
    viewport: { width: 1300, height: 420 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(pathToFileURL(file).href);
  await page.waitForFunction(() =>
    window.__messages.some((m) => m.type === "READY"),
  );
  const send = (payload) =>
    page.evaluate(
      (payload) => window.postMessage({ type: "QUERY_RESULTS", payload }, "*"),
      payload,
    );
  await send({
    requestId: "run",
    connectionLabel: "Local database",
    status: "running",
  });
  await page.getByRole("button", { name: "Cancel query" }).click();
  assert.ok(
    await page.evaluate(() =>
      window.__messages.some((m) => m.type === "CANCEL"),
    ),
  );
  assert.equal(await page.locator("header").count(), 0);
  await send({
    requestId: "run",
    connectionLabel: "Local database",
    status: "complete",
    elapsedMs: 32,
    results: {
      notice: "Preview limited to 1,000 rows.",
      sets: [
        {
          columns: ["duplicate", "duplicate", "empty", "markup"],
          rows: [["1", null, "", "<script>window.injected=true</script>"]],
          rowCount: 1500,
          truncated: true,
        },
      ],
    },
  });
  await page.getByRole("cell", { name: "NULL", exact: true }).waitFor();
  assert.equal(
    await page
      .getByRole("columnheader", { name: "duplicate", exact: true })
      .count(),
    2,
  );
  assert.equal(await page.locator("tbody td").nth(2).textContent(), "");
  assert.equal(await page.locator("tbody script").count(), 0);
  assert.equal(await page.evaluate(() => window.injected), undefined);
  const rowLabel = await page.evaluate(() => (1500).toLocaleString());
  assert.equal(
    await page.locator("footer span").first().textContent(),
    rowLabel + " rows returned (1 shown)",
  );
  assert.match(await page.getByRole("status").textContent(), /0\.032 s/);
  assert.equal(
    await page.getByText("Local database", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page
      .getByText(/Preview limited|actual plan is available|Completed in/)
      .count(),
    0,
  );
  const gridBox = await page.locator(".grid").boundingBox();
  const footerBox = await page.locator("footer").boundingBox();
  assert.ok(footerBox.y >= gridBox.y + gridBox.height);
  await page.screenshot({ path: "work/query-results-preview.png" });
  await send(null);
  await page.getByText(/Run a query to see/).waitFor();
  await send({
    requestId: "empty",
    status: "complete",
    elapsedMs: 1,
    results: {
      sets: [{ columns: ["id"], rows: [], rowCount: 0, truncated: false }],
    },
  });
  await page.getByText("0 rows returned", { exact: true }).waitFor();
  await page.getByRole("columnheader", { name: "id", exact: true }).waitFor();
  await send({
    requestId: "error",
    status: "error",
    error: "Query cancelled safely.",
  });
  await page.getByRole("alert").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Query results: grid, duplicate headers, NULL/empty values, safe text, truncation, cancellation, clearing and empty datasets verified.",
  );
} finally {
  await browser.close();
}
