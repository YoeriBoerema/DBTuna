export interface QueryResultSet {
  columns: string[];
  rows: (string | null)[][];
  rowCount: number;
  truncated: boolean;
}
export interface QueryResults {
  sets: QueryResultSet[];
  affectedRows?: number;
  notice?: string;
}
export type QueryResultsEvent = {
  requestId: string;
  connectionLabel?: string;
} & (
  | { status: "running" }
  | { status: "complete"; results: QueryResults; elapsedMs: number }
  | { status: "error" | "cancelled"; error: string }
);
export const RESULT_LIMITS = {
  rows: 1000,
  columns: 200,
  sets: 20,
  cellCharacters: 4096,
  bytes: 2 * 1024 * 1024,
};
