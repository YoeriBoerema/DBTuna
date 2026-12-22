export interface QueryResultSet {
  columns: string[];
  dataId?: string;
  retainedRows?: number;
  limited?: boolean;
  columnTypes?: string[];
  rows: (string | null)[][];
  rowCount: number;
  truncated: boolean;
}
export interface QueryResults {
  sets: QueryResultSet[];
  affectedRows?: number;
  messages?: string[];
  notice?: string;
}
export type QueryResultsEvent = {
  requestId: string;
  connectionLabel?: string;
  batchId?: string;
  statementIndex?: number;
  planId?: string;
} & (
  | { status: "running" | "pending" }
  | { status: "complete"; results: QueryResults; elapsedMs: number }
  | { status: "error" | "cancelled" | "skipped"; error: string }
);
export const RESULT_LIMITS = {
  rows: 1000,
  columns: 200,
  sets: 20,
  cellCharacters: 4096,
  bytes: 2 * 1024 * 1024,
};
