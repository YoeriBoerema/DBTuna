import {
  databaseDefinition,
  databasePassword,
} from "../helpers/databaseEngines.mjs";
import { withDockerDatabase } from "../helpers/dockerDatabase.mjs";
import { runNode } from "../helpers/run.mjs";
const definition = databaseDefinition("mysql", databasePassword());
await withDockerDatabase(definition.config, async (container) => {
  await definition.prepare(container);
  runNode(["test/vscode/run.cjs"], {
    ...definition.testEnvironment,
    DBTUNA_MYSQL_VSCODE: "1",
  });
});
