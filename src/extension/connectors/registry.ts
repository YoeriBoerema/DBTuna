import type { DatabaseConnector } from "./databaseConnector";
import { postgresConnector } from "./postgresConnector";
import { sqlServerConnector } from "./sqlServerConnector";
import { oracleConnector } from "./oracleConnector";
import { mysqlConnector } from "./mysqlConnector";
const connectors: readonly DatabaseConnector[] = [
  mysqlConnector,
  postgresConnector,
  sqlServerConnector,
  oracleConnector,
];
export function databaseConnector(type: string): DatabaseConnector {
  const connector = connectors.find((connector) => connector.type === type);
  if (!connector) throw Error("Unsupported database type: " + type);
  return connector;
}
