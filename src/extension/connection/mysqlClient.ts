import mysql, {
  type Connection,
  type ConnectionOptions,
  type RowDataPacket,
  type FieldPacket,
} from "mysql2";
import { databaseError } from "./databaseErrors";
import type { Profile } from "./profile";
import { UserFacingError } from "../../../packages/plan-core/src/errors";

export function mysqlConfig(p: Profile, password?: string): ConnectionOptions {
  return {
    host: p.host,
    port: p.port,
    database: p.database,
    user: p.user,
    password,
    ssl:
      p.ssl === "verify"
        ? { rejectUnauthorized: true, verifyIdentity: true }
        : undefined,
    connectTimeout: 10000,
    multipleStatements: false,
    infileStreamFactory: undefined,
    rowsAsArray: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    decimalNumbers: false,
    dateStrings: true,
    jsonStrings: true,
    charset: "utf8mb4",
  };
}
export function openMysql(config: ConnectionOptions): Promise<Connection> {
  const connection = mysql.createConnection(config);
  return new Promise((resolve, reject) => {
    connection.connect((error) => {
      if (error) {
        connection.destroy();
        reject(databaseError(error));
      } else resolve(connection);
    });
  });
}
export function mysqlRows(
  connection: Connection,
  sql: string,
  values: unknown[] = [],
  timeout?: number,
): Promise<unknown[][]> {
  return new Promise((resolve, reject) => {
    const run = values.length
      ? connection.execute.bind(connection)
      : connection.query.bind(connection);
    run(
      { sql, values, rowsAsArray: true, timeout },
      (error: Error | null, rows: unknown) => {
        if (error) reject(databaseError(error));
        else resolve(rows as unknown as unknown[][]);
      },
    );
  });
}
export async function withMysql<T>(
  profile: Profile,
  password: string | undefined,
  signal: AbortSignal | undefined,
  action: (connection: Connection) => Promise<T>,
  timeoutMs = 35000,
): Promise<T> {
  if (signal?.aborted) throw new UserFacingError("Cancelled.");
  const connection = await openMysql(mysqlConfig(profile, password));
  // Observe idle errors as well as query errors.
  let disconnected = false;
  connection.on("error", () => {
    disconnected = true;
  });
  let kill: Promise<void> | undefined;
  let active = false;
  const abort = () => {
    if (!active || disconnected || kill) return;
    // Keep the original connection open until the control request finishes.
    kill = (async () => {
      let control: Connection | undefined;
      try {
        control = await openMysql(mysqlConfig(profile, password));
        if (!disconnected && active)
          await new Promise<void>((resolve, reject) => {
            control!.query(
              { sql: "KILL QUERY " + connection.threadId, timeout: 2000 },
              (error) => (error ? reject(error) : resolve()),
            );
          });
      } catch {
        /* Cancellation outcome is reported as uncertain. */
      } finally {
        control?.destroy();
      }
    })();
  };
  let rejectStop!: (error: Error) => void;
  const stopped = new Promise<never>((_resolve, reject) => {
    rejectStop = reject;
  });
  void stopped.catch(() => {});
  const cancel = () => {
    abort();
    rejectStop(
      new UserFacingError(
        "Database operation cancelled. Changes may have committed; check the database before retrying.",
      ),
    );
  };
  const timer = setTimeout(() => {
    abort();
    rejectStop(
      new UserFacingError(
        "Database operation timed out. Changes may have committed; check the database before retrying.",
      ),
    );
  }, timeoutMs);
  timer.unref();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    if (signal?.aborted)
      throw new UserFacingError("Database operation cancelled.");
    // Action owns the connection exclusively. The driver never reconnects.
    active = true;
    const value = await Promise.race([action(connection), stopped]);
    if (signal?.aborted)
      throw new UserFacingError(
        "Database operation cancelled. Changes may have committed; check the database before retrying.",
      );
    return value;
  } catch (error) {
    if (signal?.aborted)
      throw new UserFacingError(
        "Database operation cancelled. Changes may have committed; check the database before retrying.",
      );
    throw databaseError(error);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    if (kill) await kill;
    active = false;
    connection.destroy();
  }
}
export function mysqlFieldType(field: FieldPacket): string {
  const types: Record<number, string> = {
    0: "decimal",
    1: "tinyint",
    2: "smallint",
    3: "int",
    4: "float",
    5: "double",
    7: "timestamp",
    8: "bigint",
    9: "mediumint",
    10: "date",
    11: "time",
    12: "datetime",
    16: "bit",
    246: "decimal",
    245: "json",
    252: "blob",
  };
  return types[field.columnType ?? -1] || "text";
}
export type MysqlRow = RowDataPacket;
