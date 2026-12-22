import { SQL_LIMITS } from "../../../packages/plan-core/src/limits";
import { UserFacingError } from "../../../packages/plan-core/src/errors";

export interface MysqlMode {
  ansiQuotes: boolean;
  noBackslashEscapes: boolean;
}
export function mysqlMode(value: string): MysqlMode {
  const modes = new Set(
    value
      .toUpperCase()
      .split(",")
      .map((s) => s.trim()),
  );
  return {
    ansiQuotes: modes.has("ANSI_QUOTES"),
    noBackslashEscapes: modes.has("NO_BACKSLASH_ESCAPES"),
  };
}

// The lexer advances one statement at a time so the caller can refresh sql_mode.
export class MysqlScript {
  private offset = 0;
  private delimiter = ";";
  constructor(private readonly source: string) {
    if (
      source.length > SQL_LIMITS.characters ||
      Buffer.byteLength(source) > SQL_LIMITS.bytes
    )
      throw new UserFacingError("SQL exceeds the 1 MiB limit.");
  }
  next(mode: MysqlMode): string | undefined {
    const s = this.source;
    let start = this.offset,
      i = start,
      significant = false;
    const fail = (at: number, message: string): never => {
      const lines = s.slice(0, at).split("\n");
      throw new UserFacingError(
        message +
          " at line " +
          lines.length +
          ", column " +
          (lines[lines.length - 1].length + 1) +
          ".",
      );
    };
    while (i < s.length) {
      const c = s[i],
        n = s[i + 1];
      if (!significant && (i === 0 || s[i - 1] === "\n")) {
        const directive = s
          .slice(i)
          .match(/^[ \t]*DELIMITER\b([^\r\n]*)(?:\r?\n|$)/i);
        if (directive) {
          const value = directive[1].trim();
          if (![";", "$$", "//"].includes(value))
            fail(i, "Unsupported or malformed DELIMITER");
          this.delimiter = value;
          i += directive[0].length;
          start = i;
          continue;
        }
      }
      if (/\s/.test(c)) {
        i++;
        continue;
      }
      if (
        c === "#" ||
        (c === "-" &&
          n === "-" &&
          (i + 2 === s.length || /[\s\x00-\x1f]/.test(s[i + 2])))
      ) {
        const end = s.indexOf("\n", i);
        i = end < 0 ? s.length : end;
        continue;
      }
      if (c === "/" && n === "*") {
        const end = s.indexOf("*/", i + 2);
        if (end < 0) fail(i, "Unterminated comment");
        if (s[i + 2] === "!") significant = true;
        i = end + 2;
        continue;
      }
      if (s.startsWith(this.delimiter, i)) {
        const sql = s.slice(start, i).trim();
        i += this.delimiter.length;
        this.offset = i;
        if (significant) return sql;
        start = i;
        continue;
      }
      if (c === "'" || c === '"' || c === "`") {
        significant = true;
        const identifier = c === "`" || (c === '"' && mode.ansiQuotes);
        const escape = !identifier && !mode.noBackslashEscapes;
        const quoteStart = i++;
        let closed = false;
        while (i < s.length) {
          if (escape && s[i] === "\\") {
            i += 2;
            continue;
          }
          if (s[i] === c) {
            if (s[i + 1] === c) {
              i += 2;
              continue;
            }
            i++;
            closed = true;
            break;
          }
          i++;
        }
        if (!closed) fail(quoteStart, "Unterminated quoted value");
        continue;
      }
      if (c === "\\") fail(i, "MySQL client commands are unsupported");
      if (
        !significant &&
        /^(?:source|system|tee|notee|pager|nopager|connect|quit|exit|clear|edit)\s+(?![.(])/i.test(
          s.slice(i),
        )
      ) {
        // Require command-like arguments; SQL identifiers alone remain valid.
        const word = s.slice(i).match(/^\w+/)?.[0] || "";
        if (
          !["source"].includes(word.toLowerCase()) ||
          /^source\s+[^;\r\n]+(?:\r?\n|$)/i.test(s.slice(i))
        )
          fail(i, "MySQL client commands are unsupported");
      }
      significant = true;
      i++;
    }
    this.offset = s.length;
    if (significant && this.delimiter !== ";")
      fail(s.length, "Unterminated statement with custom delimiter");
    return significant ? s.slice(start).trim() : undefined;
  }
}
export function splitMysql(sql: string, mode = mysqlMode("")): string[] {
  const script = new MysqlScript(sql),
    statements: string[] = [];
  for (;;) {
    const statement = script.next(mode);
    if (statement === undefined) break;
    statements.push(statement);
    if (statements.length > 20)
      throw new UserFacingError("Scripts support at most 20 statements.");
  }
  return statements;
}
export function mysqlExplainable(sql: string): string {
  const parts = splitMysql(sql);
  if (parts.length !== 1)
    throw new UserFacingError("Select exactly one MySQL statement.");
  const text = parts[0];
  // Conservative diagnostics: executable comments may contain arbitrary SQL.
  if (
    /\/\*!/.test(text) ||
    !/^(?:\s|#[^\n]*\n|--\s[^\n]*\n|\/\*[\s\S]*?\*\/)*(?:SELECT|INSERT|UPDATE|DELETE|REPLACE|WITH)\b/i.test(
      text,
    )
  )
    throw new UserFacingError(
      "MySQL estimated plans support SELECT, INSERT, UPDATE, DELETE, REPLACE and WITH statements.",
    );
  return text;
}
