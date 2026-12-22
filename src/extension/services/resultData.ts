import { randomUUID } from "node:crypto";
export const DATA_LIMITS = {
  bytes: 64 * 1024 * 1024,
  rows: 100000,
  cellCharacters: 1024 * 1024,
  page: 1000,
  sets: 200,
};
export type StoredSet = {
  columns: string[];
  types: string[];
  rows: (string | null)[][];
  bytes: number;
  limited: boolean;
  clipped: Set<string>;
};
const entries = new Map<string, StoredSet>();
let bytes = 0;
function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (Buffer.isBuffer(value))
    return (
      "0x" + value.subarray(0, DATA_LIMITS.cellCharacters / 2).toString("hex")
    );
  if (value instanceof Date)
    return Number.isFinite(value.getTime())
      ? value.toISOString()
      : "[Invalid date]";
  if (typeof value === "object") {
    if ("pipe" in value) return "[LOB — contents not loaded]";
    let visited = 0;
    let remaining = DATA_LIMITS.cellCharacters;
    try {
      return (
        JSON.stringify(value, (_key, item: unknown) => {
          remaining -= _key.length + 8;
          if (++visited > 4096 || remaining < 0) throw Error("Object limit");
          if (typeof item === "bigint") return String(item);
          if (typeof item === "string") {
            remaining -= item.length;
            if (remaining < 0) throw Error("Object limit");
            return item;
          }
          return item;
        }) ?? ""
      );
    } catch {
      return "[Value exceeds structured-data limits]";
    }
  }
  return String(value);
}
function compareNumeric(left: string, right: string) {
  const parse = (value: string) => {
    const m = value.match(/^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
    if (!m || !(m[2] || m[3])) return;
    const exponent = Number(m[4] || 0);
    if (!Number.isFinite(exponent) || Math.abs(exponent) > 100000) return;
    const digits = (m[2] + (m[3] || "")).replace(/^0+/, "") || "0";
    return {
      negative: m[1] === "-" && digits !== "0",
      digits,
      magnitude:
        digits === "0"
          ? -Infinity
          : digits.length - (m[3]?.length || 0) + exponent,
    };
  };
  const a = parse(left),
    b = parse(right);
  if (!a || !b) return left.localeCompare(right);
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const length = Math.max(a.digits.length, b.digits.length);
  const x = a.digits.padEnd(length, "0"),
    y = b.digits.padEnd(length, "0");
  const order =
    a.magnitude < b.magnitude
      ? -1
      : a.magnitude > b.magnitude
        ? 1
        : x < y
          ? -1
          : x > y
            ? 1
            : 0;
  return a.negative ? -order : order;
}
export const resultData = {
  create(columns: string[], types: string[] = []) {
    while (entries.size >= DATA_LIMITS.sets) {
      this.drop(entries.keys().next().value!);
    }
    const id = randomUUID();
    entries.set(id, {
      columns,
      types,
      rows: [],
      bytes: 0,
      limited: false,
      clipped: new Set(),
    });
    return id;
  },
  get(id: string) {
    return entries.get(id);
  },
  drop(id: string) {
    const entry = entries.get(id);
    if (entry) bytes -= entry.bytes;
    entries.delete(id);
  },
  clear() {
    entries.clear();
    bytes = 0;
  },
  append(id: string, values: unknown[]) {
    const entry = entries.get(id);
    if (
      !entry ||
      entry.rows.length >= DATA_LIMITS.rows ||
      bytes >= DATA_LIMITS.bytes
    ) {
      if (entry) entry.limited = true;
      return;
    }
    const row: (string | null)[] = [];
    let size = 32;
    const clipped: number[] = [];
    for (let col = 0; col < entry.columns.length; col++) {
      const value = values[col];
      let cell = text(value);
      if (
        cell === "[Value exceeds structured-data limits]" ||
        cell?.endsWith("[LOB truncated]")
      )
        clipped.push(col);
      if (cell && cell.length > DATA_LIMITS.cellCharacters) {
        cell = cell.slice(0, DATA_LIMITS.cellCharacters);
        clipped.push(col);
      }
      if (
        Buffer.isBuffer(value) &&
        value.length * 2 > DATA_LIMITS.cellCharacters
      )
        clipped.push(col);
      size += Buffer.byteLength(cell ?? "") + 16;
      if (bytes + size > DATA_LIMITS.bytes) {
        entry.limited = true;
        return;
      }
      row.push(cell);
      if (!entry.types[col] && value !== null && value !== undefined)
        entry.types[col] = Buffer.isBuffer(value)
          ? "binary"
          : value instanceof Date
            ? "timestamp"
            : typeof value === "object"
              ? "json"
              : typeof value;
    }
    for (const col of clipped) entry.clipped.add(entry.rows.length + ":" + col);
    entry.rows.push(row);
    entry.bytes += size;
    bytes += size;
  },
  indices(id: string, filter = "", column?: number, descending = false) {
    const set = entries.get(id);
    if (!set) return [];
    const needle = filter.toLocaleLowerCase();
    const indices = set.rows
      .map((_row, index) => index)
      .filter(
        (index) =>
          !needle ||
          set.rows[index].some((cell) =>
            cell?.toLocaleLowerCase().includes(needle),
          ),
      );
    if (column !== undefined)
      indices.sort((a, b) => {
        const x = set.rows[a][column],
          y = set.rows[b][column];
        let result = 0;
        if (x === null) result = y === null ? 0 : -1;
        else if (y === null) result = 1;
        else if (
          /^(?:number|bigint|smallint|numeric|decimal|integer|int|float|double|money|real)/i.test(
            set.types[column] || "",
          )
        ) {
          result = compareNumeric(x, y);
        } else result = x.localeCompare(y);
        return (descending ? -1 : 1) * result || a - b;
      });
    return indices;
  },
  page(
    id: string,
    offset: number,
    filter = "",
    column?: number,
    descending = false,
  ) {
    const set = entries.get(id);
    if (!set) return undefined;
    const indices = this.indices(id, filter, column, descending);
    const selected: number[] = [];
    const rows: (string | null)[][] = [];
    let pageBytes = 0;
    const pageBudget = 2 * 1024 * 1024 - 32768;
    const cellLimit = Math.min(
      4096,
      Math.floor((pageBudget - 8192) / (Math.max(1, set.columns.length) * 6)),
    );
    for (const index of indices.slice(offset, offset + DATA_LIMITS.page)) {
      const row = set.rows[index].map((cell) =>
        cell && cell.length > cellLimit ? cell.slice(0, cellLimit) + "…" : cell,
      );
      const size = Buffer.byteLength(JSON.stringify(row));
      if (pageBytes + size > pageBudget) break;
      pageBytes += size;
      rows.push(row);
      selected.push(index);
    }
    return {
      rows,
      rowIndices: selected,
      total: indices.length,
      retainedRows: set.rows.length,
      columnTypes: set.types,
      limited: set.limited,
    };
  },
};
export function delimited(
  columns: string[],
  rows: (string | null)[][],
  separator = ",",
  includeHeaders = true,
) {
  const quote = (value: string | null) => {
    if (value === null) return separator === "," ? "" : "NULL";
    return separator === ","
      ? '"' + value.replaceAll('"', '""') + '"'
      : value.replaceAll("\t", " ").replaceAll("\r", " ").replaceAll("\n", " ");
  };
  return (includeHeaders ? [columns, ...rows] : rows)
    .map((row) => row.map(quote).join(separator))
    .join("\r\n");
}
