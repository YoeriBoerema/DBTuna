import type { Connection, FieldPacket, ResultSetHeader } from "mysql2";
import { ResultCollector } from "./resultCollector";
import { mysqlFieldType } from "../connection/mysqlClient";
import { databaseError } from "../connection/databaseErrors";

export function streamMysql(
  connection: Connection,
  sql: string,
  collector: ResultCollector,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const query = connection.query({ sql, rowsAsArray: true });
    query.on("fields", (fields: FieldPacket[] | undefined) => {
      if (fields)
        collector.start(
          fields.map((f) => f.name),
          fields.map(mysqlFieldType),
        );
    });
    query.on("result", (row: unknown[] | ResultSetHeader) => {
      if (Array.isArray(row)) collector.row(row);
      else if (typeof row.affectedRows === "number") {
        collector.results.affectedRows =
          (collector.results.affectedRows || 0) + row.affectedRows;
        if (row.warningStatus)
          collector.message("MySQL warnings: " + row.warningStatus);
      }
    });
    query.on("error", (error: Error) => reject(databaseError(error)));
    query.on("end", resolve);
  });
}
