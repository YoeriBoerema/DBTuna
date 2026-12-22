import { resultData } from "./resultData";
import { Readable } from "node:stream";
import {
  RESULT_LIMITS,
  type QueryResults,
  type QueryResultSet,
} from "../../../packages/plan-core/src/queryResults";

export class ResultCollector {
  readonly results: QueryResults = { sets: [] };
  private current?: QueryResultSet;
  private bytes = 0;
  constructor(private retainData = false) {}
  start(columns: string[], types: string[] = []) {
    this.current = undefined;
    if (this.results.sets.length >= RESULT_LIMITS.sets) {
      this.results.notice = "Additional result sets were omitted.";
      return;
    }
    const names = columns
      .slice(0, RESULT_LIMITS.columns)
      .map((name) => name.slice(0, 256));
    const metadataBytes = Buffer.byteLength(JSON.stringify(names));
    if (this.bytes + metadataBytes > RESULT_LIMITS.bytes) {
      this.results.notice =
        "Additional result sets were omitted because the preview size limit was reached.";
      return;
    }
    this.bytes += metadataBytes;
    this.current = {
      columns: names,
      rows: [],
      rowCount: 0,
      truncated: columns.length > RESULT_LIMITS.columns,
    };
    if (this.retainData) {
      const kinds = types.slice(0, names.length);
      this.current.dataId = resultData.create(names, kinds);
      this.current.retainedRows = 0;
      this.current.columnTypes = kinds;
    }
    this.results.sets.push(this.current);
  }
  dispose() {
    for (const set of this.results.sets)
      if (set.dataId) resultData.drop(set.dataId);
  }
  message(text: string) {
    const messages = (this.results.messages ??= []);
    if (messages.length < 20) messages.push(text.slice(0, 4096));
  }
  row(values: unknown[]) {
    const set = this.current;
    if (!set) return;
    set.rowCount++;
    if (set.dataId) {
      resultData.append(set.dataId, values);
      const entry = resultData.get(set.dataId);
      set.retainedRows = entry?.rows.length ?? 0;
      set.limited = entry?.limited ?? true;
    }
    if (
      set.rows.length >= RESULT_LIMITS.rows ||
      this.bytes >= RESULT_LIMITS.bytes
    ) {
      set.truncated = true;
      return;
    }
    const cells = values.slice(0, set.columns.length).map((value) => {
      if (value === null || value === undefined) return null;
      let text: string;
      if (value instanceof Readable) text = "[LOB — contents not loaded]";
      else if (Buffer.isBuffer(value))
        text =
          "0x" +
          value.subarray(0, RESULT_LIMITS.cellCharacters / 2).toString("hex");
      else if (value instanceof Date)
        text = Number.isFinite(value.getTime())
          ? value.toISOString()
          : "[Invalid date]";
      else if (typeof value === "object") {
        let visited = 0;
        try {
          text =
            JSON.stringify(value, (_key, item: unknown) => {
              if (++visited > 128) {
                set.truncated = true;
                return "[…]";
              }
              if (
                typeof item === "string" &&
                item.length > RESULT_LIMITS.cellCharacters
              ) {
                set.truncated = true;
                return item.slice(0, RESULT_LIMITS.cellCharacters) + "…";
              }
              return typeof item === "bigint" ? String(item) : item;
            }) ?? "";
        } catch {
          set.truncated = true;
          text = "[Value could not be displayed]";
        }
      } else text = String(value);
      if (
        text.length > RESULT_LIMITS.cellCharacters ||
        (Buffer.isBuffer(value) &&
          value.length * 2 > RESULT_LIMITS.cellCharacters)
      ) {
        set.truncated = true;
        return text.slice(0, RESULT_LIMITS.cellCharacters) + "…";
      }
      return text;
    });
    const size = Buffer.byteLength(JSON.stringify(cells));
    if (this.bytes + size > RESULT_LIMITS.bytes) {
      set.truncated = true;
      return;
    }
    this.bytes += size;
    set.rows.push(cells);
  }
}
