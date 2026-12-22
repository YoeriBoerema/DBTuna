import { MysqlAdapter } from "../../../packages/adapter-mysql/src/mysqlAdapter";
import { mysqlExplainable, splitMysql } from "../sql/mysqlScript";
import { mysqlRows, withMysql } from "../connection/mysqlClient";
import type { DatabaseConnector } from "./databaseConnector";
import { DATABASE_TIMEOUTS } from "../../../packages/plan-core/src/limits";
const adapter = new MysqlAdapter();
export const mysqlConnector: DatabaseConnector = {
  type: "mysql",
  capabilities: {
    actualPlans: false,
    actualUnavailableReason:
      "MySQL EXPLAIN ANALYZE does not return the ordinary result dataset. Run SQL from the editor.",
  },
  split: (text, selection) =>
    splitMysql(selection === undefined ? text : selection),
  validate: mysqlExplainable,
  classify: (sql) => {
    try {
      return [{ sql: mysqlExplainable(sql), status: "supported" }];
    } catch (error) {
      return [
        {
          sql,
          status: "skipped",
          reason:
            error instanceof Error
              ? error.message
              : "Unsupported MySQL statement.",
        },
      ];
    }
  },
  collectEstimated: async (profile, password, sql, signal) =>
    withMysql(
      profile,
      password,
      signal,
      async (connection) => {
        const rows = await mysqlRows(
          connection,
          "EXPLAIN FORMAT=JSON " + mysqlExplainable(sql),
        );
        return { raw: rows[0]?.[0] };
      },
      DATABASE_TIMEOUTS.estimateStatementMs,
    ),
  collectActual: async () => {
    throw Error("MySQL actual plans are unavailable. Run SQL from the editor.");
  },
  parse: (raw) => [adapter.parse(raw)],
  prepareExecution: () => {
    throw Error("MySQL actual plans are unavailable. Run SQL from the editor.");
  },
  selectActual: () => {
    throw Error("MySQL actual plans are unavailable.");
  },
};
