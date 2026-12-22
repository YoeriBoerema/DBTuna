import React, { useEffect, useMemo, useRef, useState } from "react";
import type { QueryResultsEvent } from "../../packages/plan-core/src/queryResults";
type Complete = Extract<QueryResultsEvent, { status: "complete" }>;
type Row = (string | null)[];
const HEIGHT = 28;
export function ResultGrid({
  event,
  post,
  trailingActions,
}: {
  event: Complete;
  post: (message: unknown) => void;
  trailingActions?: React.ReactNode;
}) {
  const set = event.results.sets[0];
  const [rows, setRows] = useState<Row[]>(set.rows),
    [indices, setIndices] = useState<number[]>(
      set.rows.map((_row, index) => index),
    );
  const [total, setTotal] = useState(set.retainedRows ?? set.rows.length),
    [limited, setLimited] = useState(set.limited ?? false);
  const [filter, setFilter] = useState(""),
    [search, setSearch] = useState(""),
    [sort, setSort] = useState<{ column: number; descending: boolean }>();
  const [loading, setLoading] = useState(!!set.dataId),
    [error, setError] = useState(""),
    [top, setTop] = useState(0),
    [height, setHeight] = useState(300);
  const [widths, setWidths] = useState<number[]>(set.columns.map(() => 180));
  const [selection, setSelection] = useState<{
    anchor: [number, number];
    end: [number, number];
  }>();
  const [headers, setHeaders] = useState(true),
    [cell, setCell] = useState<{
      value: string | null;
      kind: string;
      truncated: boolean;
    }>();
  const grid = useRef<HTMLDivElement>(null),
    searchInput = useRef<HTMLInputElement>(null),
    token = useRef(0),
    drag = useRef(false),
    resize = useRef<{ column: number; x: number; width: number } | undefined>(
      undefined,
    );
  const [exportStep, setExportStep] = useState<"scope" | "format">();
  const [exportScope, setExportScope] = useState<"all" | "selection">("all");
  const exportControl = useRef<HTMLDivElement>(null);
  const exportButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (exportStep)
      exportControl.current
        ?.querySelector<HTMLButtonElement>(
          "[data-export-choice]:not(:disabled)",
        )
        ?.focus();
  }, [exportStep]);
  useEffect(() => {
    if (!exportStep) return;
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !exportControl.current?.contains(event.target)
      )
        setExportStep(undefined);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [exportStep]);
  const firstFetch = useRef(true);
  const query = useRef({ filter, sort });
  query.current = { filter, sort };
  const fetch = (offset: number) => {
    if (!set.dataId) return;
    setLoading(true);
    post({
      type: "FETCH",
      requestId: event.requestId,
      token: ++token.current,
      offset,
      filter: query.current.filter,
      column: query.current.sort?.column,
      descending: query.current.sort?.descending ?? false,
    });
  };
  useEffect(() => {
    const receive = (message: MessageEvent) => {
      const data = message.data;
      if (data.requestId !== event.requestId) return;
      if (data.type === "ACTION_ERROR") {
        setError(data.error);
        setLoading(false);
      }
      if (data.type === "CELL_VALUE") setCell(data.payload);
      if (data.type === "PAGE" && data.payload.token === token.current) {
        const page = data.payload;
        setRows((old) => (page.offset ? [...old, ...page.rows] : page.rows));
        setIndices((old) =>
          page.offset ? [...old, ...page.rowIndices] : page.rowIndices,
        );
        setTotal(page.total);
        setLimited(page.limited);
        setLoading(false);
      }
    };
    window.addEventListener("message", receive);
    const release = () => {
      drag.current = false;
    };
    window.addEventListener("mouseup", release);
    return () => {
      window.removeEventListener("message", receive);
      window.removeEventListener("mouseup", release);
    };
  }, [event.requestId]);
  useEffect(() => {
    const observer = new ResizeObserver(() =>
      setHeight(grid.current?.clientHeight ?? 300),
    );
    if (grid.current) observer.observe(grid.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (firstFetch.current) {
      firstFetch.current = false;
      fetch(0);
      return;
    }
    const timer = setTimeout(() => {
      if (grid.current) grid.current.scrollTop = 0;
      setTop(0);
      setSelection(undefined);
      fetch(0);
    }, 200);
    return () => clearTimeout(timer);
  }, [filter, sort, set.dataId, event.requestId]);
  const local = useMemo(
    () =>
      !set.dataId
        ? rows
            .map((row, index) => ({ row, index }))
            .filter(({ row }) =>
              row.some(
                (value) =>
                  !filter ||
                  value
                    ?.toLocaleLowerCase()
                    .includes(filter.toLocaleLowerCase()),
              ),
            )
        : rows.map((row, index) => ({ row, index })),
    [rows, filter, set.dataId],
  );
  const begin = Math.max(0, Math.floor(top / HEIGHT) - 5),
    end = Math.min(local.length, begin + Math.ceil(height / HEIGHT) + 12);
  const range = selection
    ? {
        r1: Math.min(selection.anchor[0], selection.end[0]),
        r2: Math.max(selection.anchor[0], selection.end[0]),
        c1: Math.min(selection.anchor[1], selection.end[1]),
        c2: Math.max(selection.anchor[1], selection.end[1]),
      }
    : undefined;
  const choose = (row: number, col: number, extend: boolean) =>
    setSelection((old) => ({
      anchor: extend && old ? old.anchor : [row, col],
      end: [row, col],
    }));
  const selectedCells = () => {
    if (!range) return;
    const selected = local
      .slice(Math.max(0, range.r1), range.r2 + 1)
      .map((item) => indices[item.index]);
    return {
      rows: selected,
      columns: Array.from(
        { length: range.c2 - range.c1 + 1 },
        (_x, i) => range.c1 + i,
      ),
      headers: headers || range.r1 < 0,
    };
  };
  const copy = () => {
    const selected = selectedCells();
    if (selected)
      post({ type: "COPY", requestId: event.requestId, ...selected });
  };
  const exportSelection = () => {
    const selected = selectedCells();
    if (selected)
      post({
        type: "EXPORT",
        requestId: event.requestId,
        format: "csv",
        selection: selected,
      });
  };
  const inspect = (row: number, col: number) => {
    if (set.dataId)
      post({
        type: "CELL",
        requestId: event.requestId,
        row: indices[local[row].index],
        column: col,
      });
    else
      setCell({ value: local[row].row[col], kind: "preview", truncated: true });
  };
  const matches = useMemo(
    () =>
      search
        ? local
            .map((item, index) => ({ item, index }))
            .filter(({ item }) =>
              item.row.some((value) =>
                value?.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
              ),
            )
            .map((match) => match.index)
        : [],
    [search, local],
  );
  const findNext = () => {
    if (!matches.length) return;
    const current = selection?.end[0] ?? -1;
    const next = matches.find((index) => index > current) ?? matches[0];
    choose(next, 0, false);
    if (grid.current) grid.current.scrollTop = next * HEIGHT;
  };
  const keyDown = (key: React.KeyboardEvent) => {
    if (key.target !== grid.current) return;
    if ((key.ctrlKey || key.metaKey) && key.key.toLowerCase() === "c") {
      key.preventDefault();
      copy();
    }
    if ((key.ctrlKey || key.metaKey) && key.key.toLowerCase() === "f") {
      key.preventDefault();
      searchInput.current?.focus();
    }
    if ((key.ctrlKey || key.metaKey) && key.key.toLowerCase() === "a") {
      key.preventDefault();
      if (set.columns.length)
        setSelection({
          anchor: [-1, 0],
          end: [local.length - 1, set.columns.length - 1],
        });
      return;
    }
    if (!selection) return;
    const [row, col] = selection.end;
    const steps: Record<string, [number, number]> = {
      ArrowDown: [1, 0],
      ArrowUp: [-1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (steps[key.key]) {
      key.preventDefault();
      const step = steps[key.key];
      const next = Math.max(-1, Math.min(local.length - 1, row + step[0]));
      choose(
        next,
        Math.max(0, Math.min(set.columns.length - 1, col + step[1])),
        key.shiftKey,
      );
      if (
        grid.current &&
        (next * HEIGHT < top || next * HEIGHT > top + height - HEIGHT)
      )
        grid.current.scrollTop = next * HEIGHT;
    }
    if (key.key === "Enter" && row >= 0) {
      key.preventDefault();
      inspect(row, col);
    }
  };
  return (
    <section className="result-data" aria-label="Result set 1">
      <div className="grid-tools" role="toolbar" aria-label="Result controls">
        <input
          aria-label="Filter retained rows"
          placeholder="Filter retained rows…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <input
          ref={searchInput}
          aria-label="Search loaded rows"
          placeholder="Find in loaded rows…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") findNext();
          }}
        />
        <button onClick={findNext} disabled={!matches.length}>
          Find next{search ? ` (${matches.length})` : ""}
        </button>
        <button disabled={!selection || !set.dataId} onClick={copy}>
          Copy selection
        </button>
        <label>
          <input
            type="checkbox"
            checked={headers}
            onChange={(e) => setHeaders(e.target.checked)}
          />
          Headers
        </label>
        <div
          className="export-control"
          ref={exportControl}
          onBlur={(e) => {
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
              setExportStep(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setExportStep(undefined);
              exportButton.current?.focus();
            }
          }}
        >
          <button
            ref={exportButton}
            disabled={!set.dataId}
            aria-expanded={!!exportStep}
            onClick={() => setExportStep((old) => (old ? undefined : "scope"))}
          >
            Export..
          </button>
          {exportStep === "scope" && (
            <div
              className="export-options"
              role="group"
              aria-label="Export scope"
            >
              <button
                data-export-choice
                onClick={() => {
                  setExportScope("all");
                  setExportStep("format");
                }}
              >
                All
              </button>
              <button
                data-export-choice
                disabled={!selection || loading}
                onClick={() => {
                  setExportScope("selection");
                  setExportStep("format");
                }}
              >
                Selection
              </button>
            </div>
          )}
          {exportStep === "format" && (
            <div
              className="export-options"
              role="group"
              aria-label="Export format"
            >
              <button
                aria-label="Change export scope"
                title="Change export scope"
                onClick={() => setExportStep("scope")}
              >
                ←
              </button>
              <span>{exportScope === "all" ? "All" : "Selection"}</span>
              <button
                data-export-choice
                disabled={
                  exportScope === "selection" && (!selection || loading)
                }
                onClick={() => {
                  if (exportScope === "selection") exportSelection();
                  else
                    post({
                      type: "EXPORT",
                      requestId: event.requestId,
                      format: "csv",
                      filter,
                      column: sort?.column,
                      descending: sort?.descending ?? false,
                    });
                  setExportStep(undefined);
                  exportButton.current?.focus();
                }}
              >
                CSV
              </button>
            </div>
          )}
        </div>
        {trailingActions}
      </div>
      {error && <p role="alert">{error}</p>}
      <div
        ref={grid}
        className="grid"
        role="region"
        tabIndex={0}
        aria-label="Scrollable result set 1"
        onKeyDown={keyDown}
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      >
        <table
          style={{ width: widths.reduce((sum, width) => sum + width, 48) }}
          aria-label="Query result grid"
          aria-rowcount={total + 1}
        >
          <colgroup>
            <col style={{ width: 48 }} />
            {widths.map((width, index) => (
              <col key={index} style={{ width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th scope="col">#</th>
              {set.columns.map((name, col) => (
                <th
                  key={col}
                  scope="col"
                  aria-label={name || "(unnamed)"}
                  title={set.columnTypes?.[col]}
                  className={
                    range && range.r1 < 0 && col >= range.c1 && col <= range.c2
                      ? "selected"
                      : undefined
                  }
                  aria-selected={
                    !!range &&
                    range.r1 < 0 &&
                    col >= range.c1 &&
                    col <= range.c2
                  }
                  onMouseEnter={() => {
                    if (drag.current) choose(-1, col, true);
                  }}
                  aria-sort={
                    sort?.column === col
                      ? sort.descending
                        ? "descending"
                        : "ascending"
                      : "none"
                  }
                >
                  <button
                    className="column-select"
                    aria-label={"Select header " + (name || "(unnamed)")}
                    title="Select header; Shift-click or drag to extend the selection"
                    onMouseDown={(e) => {
                      choose(-1, col, e.shiftKey);
                      drag.current = true;
                      grid.current?.focus();
                      e.preventDefault();
                    }}
                    onClick={(e) => {
                      if (e.detail === 0) {
                        choose(-1, col, e.shiftKey);
                        grid.current?.focus();
                      }
                    }}
                  >
                    {name || "(unnamed)"}
                  </button>
                  <button
                    className="column-sort"
                    aria-label={"Sort by " + name}
                    onClick={() =>
                      setSort((old) => ({
                        column: col,
                        descending:
                          old?.column === col ? !old.descending : false,
                      }))
                    }
                  >
                    {sort?.column === col ? (sort.descending ? "▼" : "▲") : "↕"}
                  </button>
                  <span
                    role="separator"
                    aria-label={"Resize " + name}
                    aria-orientation="vertical"
                    tabIndex={0}
                    className="resize-handle"
                    onPointerDown={(e) => {
                      resize.current = {
                        column: col,
                        x: e.clientX,
                        width: widths[col],
                      };
                      e.currentTarget.setPointerCapture(e.pointerId);
                      e.preventDefault();
                    }}
                    onPointerMove={(e) => {
                      if (resize.current?.column === col) {
                        const width = Math.max(
                          64,
                          Math.min(
                            1000,
                            resize.current.width + e.clientX - resize.current.x,
                          ),
                        );
                        setWidths((old) =>
                          old.map((value, index) =>
                            index === col ? width : value,
                          ),
                        );
                      }
                    }}
                    onPointerUp={() => {
                      resize.current = undefined;
                    }}
                    onLostPointerCapture={() => {
                      resize.current = undefined;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                        e.preventDefault();
                        setWidths((old) =>
                          old.map((value, index) =>
                            index === col
                              ? Math.max(
                                  64,
                                  Math.min(
                                    1000,
                                    value + (e.key === "ArrowRight" ? 10 : -10),
                                  ),
                                )
                              : value,
                          ),
                        );
                      }
                    }}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {begin > 0 && (
              <tr aria-hidden="true">
                <td
                  colSpan={set.columns.length + 1}
                  className="spacer"
                  style={{ height: begin * HEIGHT }}
                />
              </tr>
            )}
            {local.slice(begin, end).map(({ row, index }, offset) => {
              const position = begin + offset;
              return (
                <tr key={indices[index] ?? index} aria-rowindex={position + 2}>
                  <th scope="row">{position + 1}</th>
                  {row.map((value, col) => (
                    <td
                      key={col}
                      className={[
                        value === null ? "null" : "",
                        range &&
                        position >= range.r1 &&
                        position <= range.r2 &&
                        col >= range.c1 &&
                        col <= range.c2
                          ? "selected"
                          : "",
                      ].join(" ")}
                      aria-selected={
                        !!range &&
                        position >= range.r1 &&
                        position <= range.r2 &&
                        col >= range.c1 &&
                        col <= range.c2
                      }
                      tabIndex={-1}
                      onMouseDown={(e) => {
                        choose(position, col, e.shiftKey);
                        drag.current = true;
                        grid.current?.focus();
                        e.preventDefault();
                      }}
                      onMouseEnter={() => {
                        if (drag.current) choose(position, col, true);
                      }}
                      onDoubleClick={() => inspect(position, col)}
                      title="Double-click or press Enter to inspect value"
                    >
                      {search &&
                      value
                        ?.toLocaleLowerCase()
                        .includes(search.toLocaleLowerCase()) ? (
                        <mark>{value}</mark>
                      ) : value === null ? (
                        "NULL"
                      ) : (
                        value
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
            {end < local.length && (
              <tr aria-hidden="true">
                <td
                  colSpan={set.columns.length + 1}
                  className="spacer"
                  style={{ height: (local.length - end) * HEIGHT }}
                />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <footer role="status">
        <span>
          {set.rowCount.toLocaleString()} rows returned
          {rows.length < set.rowCount
            ? ` (${rows.length.toLocaleString()} ${set.dataId ? "loaded" : "shown"})`
            : ""}
        </span>
        <span>{(event.elapsedMs / 1000).toFixed(3)} s</span>
        {set.dataId && (
          <span>
            {filter
              ? `${total.toLocaleString()} matching retained rows · `
              : ""}
            {(set.retainedRows ?? total).toLocaleString()} retained
            {limited ? " · retention limit reached" : ""}
          </span>
        )}
        {set.dataId && rows.length < total && (
          <button disabled={loading} onClick={() => fetch(rows.length)}>
            {loading ? "Loading…" : "Load more"}
          </button>
        )}
      </footer>
      {cell && (
        <div
          className="cell-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Cell value"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setCell(undefined);
              grid.current?.focus();
            }
            if (e.key === "Tab") {
              const fields = Array.from(
                e.currentTarget.querySelectorAll<HTMLElement>(
                  "button,textarea",
                ),
              );
              const current = fields.indexOf(
                document.activeElement as HTMLElement,
              );
              if (
                (!e.shiftKey && current === fields.length - 1) ||
                (e.shiftKey && current === 0)
              ) {
                e.preventDefault();
                fields[e.shiftKey ? fields.length - 1 : 0]?.focus();
              }
            }
          }}
        >
          <div className="cell-dialog">
            <div>
              <b>{cell.kind}</b>
              <button
                onClick={() => {
                  setCell(undefined);
                  grid.current?.focus();
                }}
              >
                Close value
              </button>
              <button
                onClick={() => {
                  try {
                    setCell({
                      ...cell,
                      value: JSON.stringify(
                        JSON.parse(cell.value ?? ""),
                        null,
                        2,
                      ),
                    });
                  } catch {
                    /* Plain text is unchanged. */
                  }
                }}
              >
                Format JSON
              </button>
            </div>
            {cell.truncated && (
              <p role="status">
                Value exceeds the retained-value limit; this is a partial value.
              </p>
            )}
            <textarea
              aria-label="Full retained value"
              autoFocus
              readOnly
              value={cell.value === null ? "NULL" : cell.value}
            />
          </div>
        </div>
      )}
    </section>
  );
}
