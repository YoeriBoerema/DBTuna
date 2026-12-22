import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
mkdirSync("work", { recursive: true });
const file = resolve("work/results-preview.html");
writeFileSync(
  file,
  `<html style="--vscode-editor-background:#181c25;--vscode-editor-foreground:#dee6f4;--vscode-editorWidget-background:#252c39;--vscode-panel-border:#3a4457;--vscode-button-background:#1768a6;--vscode-button-foreground:white"><head><link rel="stylesheet" href="../dist/results.css"></head><body><div id="root"></div><script>window.__messages=[];window.acquireVsCodeApi=()=>({postMessage:m=>{window.__messages.push(m);if(window.__host)window.__host(m)},setState:()=>{throw Error('Results must not be persisted')}})</script><script src="../dist/results.js"></script></body></html>`,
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
  assert.match(await page.locator("footer").textContent(), /0\.032 s/);
  await page
    .getByText("Preview limited to 1,000 rows.", { exact: true })
    .waitFor();
  assert.equal(
    await page.getByText("Local database", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page
      .getByText(/Preview limited|actual plan is available|Completed in/)
      .count(),
    1,
  );
  // A theme can supply a white selection background without a foreground.
  // Selected cells must remain readable for ordinary/NULL/search-marked text.
  await page.getByRole("cell", { name: "NULL", exact: true }).click();
  const contrast = async () =>
    page
      .locator("td.selected")
      .first()
      .evaluate((element) => {
        const style = getComputedStyle(element);
        const luminance = (color) => {
          const values = color
            .match(/[\d.]+/g)
            .slice(0, 3)
            .map(Number)
            .map((value) => {
              const channel = value / 255;
              return channel <= 0.04045
                ? channel / 12.92
                : ((channel + 0.055) / 1.055) ** 2.4;
            });
          return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
        };
        const foreground = luminance(style.color),
          background = luminance(style.backgroundColor);
        return (
          (Math.max(foreground, background) + 0.05) /
          (Math.min(foreground, background) + 0.05)
        );
      });
  for (const [background, foreground] of [
    ["#181c25", "#dee6f4"],
    ["#ffffff", "#222222"],
  ]) {
    await page.evaluate(
      ({ background, foreground }) => {
        document.documentElement.style.setProperty(
          "--vscode-editor-background",
          background,
        );
        document.documentElement.style.setProperty(
          "--vscode-editor-foreground",
          foreground,
        );
        document.documentElement.style.setProperty(
          "--vscode-editor-selectionBackground",
          "#ffffff",
        );
      },
      { background, foreground },
    );
    assert.ok(
      (await contrast()) >= 4.5,
      "selected NULL must meet normal-text contrast in light and dark themes",
    );
  }
  await page.emulateMedia({ forcedColors: "active" });
  assert.ok(
    (await contrast()) >= 4.5,
    "selected text must remain readable in forced colors",
  );
  await page.emulateMedia({ forcedColors: "none" });
  await page.evaluate(() => {
    document.documentElement.style.setProperty(
      "--vscode-editor-background",
      "#181c25",
    );
    document.documentElement.style.setProperty(
      "--vscode-editor-foreground",
      "#dee6f4",
    );
  });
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
  await send({
    requestId: "native-one",
    status: "complete",
    planId: "plan1",
    elapsedMs: 10,
    results: {
      sets: [
        { columns: ["first"], rows: [["one"]], rowCount: 1, truncated: false },
      ],
    },
  });
  await page.getByRole("cell", { name: "one", exact: true }).waitFor();
  assert.equal(await page.getByRole("tablist").count(), 0);
  await page.getByRole("button", { name: "Show execution plan" }).click();
  assert.ok(
    await page.evaluate(() =>
      window.__messages.some(
        (message) =>
          message.type === "PLAN" && message.requestId === "native-one",
      ),
    ),
  );
  await page.evaluate(() => {
    const source = Array.from({ length: 5000 }, (_v, index) => [
      String(index),
      "row " + index,
    ]);
    window.__host = (message) => {
      if (message.type === "FETCH") {
        let indices = source
          .map((_row, index) => index)
          .filter(
            (index) =>
              !message.filter ||
              source[index].some((value) => value.includes(message.filter)),
          );
        if (message.column === 0 && message.descending) indices.reverse();
        const selected = indices.slice(message.offset, message.offset + 1000);
        window.postMessage(
          {
            type: "PAGE",
            requestId: message.requestId,
            payload: {
              rows: selected.map((index) => source[index]),
              rowIndices: selected,
              total: indices.length,
              offset: message.offset,
              token: message.token,
              retainedRows: 5000,
              columnTypes: ["integer", "text"],
              limited: false,
            },
          },
          "*",
        );
      }
      if (message.type === "CELL")
        window.postMessage(
          {
            type: "CELL_VALUE",
            requestId: message.requestId,
            payload: {
              value: "full value " + "x".repeat(8000),
              kind: "text",
              truncated: false,
            },
          },
          "*",
        );
    };
  });
  await send({
    requestId: "large-grid",
    status: "complete",
    elapsedMs: 50,
    results: {
      sets: [
        {
          columns: ["id", "value"],
          columnTypes: ["integer", "text"],
          rows: Array.from({ length: 1000 }, (_v, index) => [
            String(index),
            "row " + index,
          ]),
          rowCount: 5000,
          truncated: true,
          dataId: "retained-data",
          retainedRows: 5000,
        },
      ],
    },
  });
  await page.getByRole("button", { name: "Load more", exact: true }).click();
  await page
    .getByText("5.000 rows returned (2.000 loaded)", { exact: true })
    .or(page.getByText("5,000 rows returned (2,000 loaded)", { exact: true }))
    .waitFor();
  assert.ok(
    (await page.locator("tbody tr").count()) < 50,
    "grid must virtualize loaded rows",
  );
  const beforeExport = await page.evaluate(
    () =>
      window.__messages.filter((message) => message.type === "EXPORT").length,
  );
  await page.getByRole("button", { name: "Export..", exact: true }).click();
  assert.ok(
    await page
      .getByRole("button", { name: "Selection", exact: true })
      .isDisabled(),
  );
  assert.equal(
    await page.getByRole("button", { name: "CSV", exact: true }).count(),
    0,
  );
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("button", { name: "CSV", exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.__messages.filter((message) => message.type === "EXPORT").length,
    ),
    beforeExport,
    "scope selection must not export before choosing a format",
  );
  await page
    .getByRole("button", { name: "Change export scope", exact: true })
    .click();
  await page.getByRole("button", { name: "All", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(
    await page
      .getByRole("group", { name: "Export scope", exact: true })
      .count(),
    0,
  );
  await page.getByRole("button", { name: "Sort by id", exact: true }).click();
  await page.getByRole("button", { name: "Sort by id", exact: true }).click();
  await page.getByRole("cell", { name: "4999", exact: true }).waitFor();
  await page
    .getByRole("textbox", { name: "Filter retained rows", exact: true })
    .fill("row 499");
  await page.getByText(/11 matching retained rows/).waitFor();
  await page.getByRole("checkbox", { name: "Headers", exact: true }).uncheck();
  await page
    .getByRole("button", { name: "Select header id", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Select header value", exact: true })
    .click({ modifiers: ["Shift"] });
  assert.equal(await page.locator("thead th[aria-selected=true]").count(), 2);
  await page
    .getByRole("button", { name: "Copy selection", exact: true })
    .click();
  assert.ok(
    await page.evaluate(() =>
      window.__messages.some(
        (message) =>
          message.type === "COPY" &&
          message.rows.length === 0 &&
          message.columns.length === 2 &&
          message.headers,
      ),
    ),
  );
  await page.getByRole("button", { name: "Export..", exact: true }).click();
  await page.getByRole("button", { name: "Selection", exact: true }).click();
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  assert.ok(
    await page.evaluate(() =>
      window.__messages.some(
        (message) =>
          message.type === "EXPORT" &&
          message.selection?.rows.length === 0 &&
          message.selection.columns.length === 2 &&
          message.selection.headers,
      ),
    ),
  );
  await page
    .locator("tbody tr")
    .first()
    .locator("td")
    .nth(1)
    .click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Export..", exact: true }).click();
  await page.getByRole("button", { name: "Selection", exact: true }).click();
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  assert.ok(
    await page.evaluate(() =>
      window.__messages.some(
        (message) =>
          message.type === "EXPORT" &&
          message.selection?.rows[0] === 4999 &&
          message.selection.columns.length === 2 &&
          message.selection.headers,
      ),
    ),
  );
  await page.getByRole("checkbox", { name: "Headers", exact: true }).check();
  const cells = page.locator("tbody tr").first().locator("td");
  await cells.nth(0).click();
  await cells.nth(1).click({ modifiers: ["Shift"] });
  await page
    .getByRole("button", { name: "Copy selection", exact: true })
    .click();
  assert.ok(
    await page.evaluate(() =>
      window.__messages.some(
        (message) =>
          message.type === "COPY" &&
          message.rows[0] === 4999 &&
          message.columns.length === 2 &&
          message.headers,
      ),
    ),
  );
  await cells.nth(1).dblclick();
  await page.getByRole("dialog", { name: "Cell value" }).waitFor();
  assert.ok(
    (
      await page
        .getByRole("textbox", { name: "Full retained value" })
        .inputValue()
    ).length > 8000,
  );
  await page.getByRole("button", { name: "Close value" }).click();
  const header = page.getByRole("columnheader", { name: "id", exact: true });
  const oldWidth = (await header.boundingBox()).width;
  await page.getByRole("separator", { name: "Resize id", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  assert.ok((await header.boundingBox()).width > oldWidth);
  await page.getByRole("button", { name: "Export..", exact: true }).click();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("button", { name: "CSV", exact: true }).click();

  assert.ok(
    await page.evaluate(() =>
      window.__messages.some(
        (message) =>
          message.type === "EXPORT" &&
          message.format === "csv" &&
          message.filter === "row 499",
      ),
    ),
  );
  await page.getByRole("region", { name: "Scrollable result set 1" }).focus();
  await page.keyboard.press("Control+f");
  assert.equal(
    await page
      .getByRole("textbox", { name: "Search loaded rows" })
      .evaluate((element) => element === document.activeElement),
    true,
  );
  await page
    .getByRole("textbox", { name: "Search loaded rows" })
    .fill("row 4999");
  await page
    .getByRole("button", { name: "Find next (1)", exact: true })
    .click();
  await page.evaluate(() =>
    window.postMessage(
      {
        type: "PAGE",
        requestId: "large-grid",
        payload: {
          token: 0,
          offset: 0,
          rows: [["stale", "stale"]],
          rowIndices: [0],
          total: 1,
        },
      },
      "*",
    ),
  );
  assert.equal(
    await page.getByRole("cell", { name: "stale", exact: true }).count(),
    0,
  );
  await page.locator("tbody mark").first().click();
  assert.ok((await contrast()) >= 4.5);
  assert.ok(
    await page
      .locator("td.selected mark")
      .evaluate(
        (element) =>
          getComputedStyle(element).color ===
          getComputedStyle(element.parentElement).color,
      ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "Query results: grid, duplicate headers, NULL/empty values, safe text, truncation, cancellation, clearing and empty datasets verified.",
  );
} finally {
  await browser.close();
}
