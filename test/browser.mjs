import { runNode } from "./helpers/run.mjs";
const environment = {
  DBTUNA_UPDATE_SCREENSHOTS: process.argv.includes("--update-screenshots")
    ? "1"
    : "0",
};
for (const file of [
  "render-relationships.mjs",
  "render-results.mjs",
  "render.mjs",
  "render-ai.mjs",
  "render-execution.mjs",
  "render-sqlserver.mjs",
  "render-analysis.mjs",
  "render-selection.mjs",
  "render-estimated-analysis.mjs",
  "render-oracle.mjs",
  "render-mysql.mjs",
  "render-resize.mjs",
  "render-doom.mjs",
])
  runNode([`test/${file}`], environment);
