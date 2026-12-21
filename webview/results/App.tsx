import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { QueryResultsEvent } from "../../packages/plan-core/src/queryResults";
import "./style.css";
declare function acquireVsCodeApi(): { postMessage(message: unknown): void };
const api = acquireVsCodeApi();
function App() {
  const [event, setEvent] = useState<QueryResultsEvent | null>(null);
  useEffect(() => {
    const receive = (message: MessageEvent) => {
      if (message.data?.type === "QUERY_RESULTS")
        setEvent(message.data.payload);
    };
    window.addEventListener("message", receive);
    api.postMessage({ type: "READY" });
    return () => window.removeEventListener("message", receive);
  }, []);
  const completed = event?.status === "complete" ? event : undefined;
  const returned =
    completed?.results.sets.reduce((sum, set) => sum + set.rowCount, 0) ?? 0;
  const shown =
    completed?.results.sets.reduce((sum, set) => sum + set.rows.length, 0) ?? 0;
  return (
    <main>
      {!event && <p>Run a query to see its results here.</p>}
      {event?.status === "running" && (
        <div className="running">
          <span role="status">Running query…</span>
          <button onClick={() => api.postMessage({ type: "CANCEL" })}>
            Cancel query
          </button>
        </div>
      )}
      {(event?.status === "error" || event?.status === "cancelled") && (
        <p role="alert">{event.error}</p>
      )}
      {completed && (
        <>
          {completed.results.sets.map((set, index) => (
            <section key={index} aria-label={`Result set ${index + 1}`}>
              <div
                className="grid"
                tabIndex={0}
                role="region"
                aria-label={`Scrollable result set ${index + 1}`}
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      {set.columns.map((column, i) => (
                        <th key={i} scope="col">
                          {column || "(unnamed)"}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {set.rows.map((row, i) => (
                      <tr key={i}>
                        <th scope="row">{i + 1}</th>
                        {row.map((cell, j) => (
                          <td
                            key={j}
                            className={cell === null ? "null" : undefined}
                          >
                            {cell === null ? "NULL" : cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
          <footer role="status">
            <span>
              {returned.toLocaleString()} rows returned
              {shown < returned ? ` (${shown.toLocaleString()} shown)` : ""}
            </span>
            <span>{(completed.elapsedMs / 1000).toFixed(3)} s</span>
          </footer>
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
