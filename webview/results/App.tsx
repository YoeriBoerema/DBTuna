import { ResultGrid } from "./ResultGrid";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { QueryResultsEvent } from "../../packages/plan-core/src/queryResults";
import "./style.css";
declare function acquireVsCodeApi(): { postMessage(message: unknown): void };
const api = acquireVsCodeApi();
function App() {
  const [entries, setEntries] = useState<QueryResultsEvent[]>([]);
  const event = entries[0];
  useEffect(() => {
    const receive = (message: MessageEvent) => {
      if (message.data?.type === "QUERY_RESULTS")
        setEntries(
          Array.isArray(message.data.payload)
            ? message.data.payload
            : message.data.payload
              ? [message.data.payload]
              : [],
        );
    };
    window.addEventListener("message", receive);
    api.postMessage({ type: "READY" });
    return () => window.removeEventListener("message", receive);
  }, []);
  const completed = event?.status === "complete" ? event : undefined;
  const planAction = completed?.planId ? (
    <button
      onClick={() =>
        api.postMessage({ type: "PLAN", requestId: completed.requestId })
      }
    >
      Show execution plan
    </button>
  ) : null;
  return (
    <main>
      {event?.status === "pending" && (
        <p role="status">Waiting for earlier queries…</p>
      )}
      {!event && <p>Run a query to see its results here.</p>}
      {event?.status === "running" && (
        <div className="running">
          <span role="status">Running query…</span>
          <button onClick={() => api.postMessage({ type: "CANCEL" })}>
            Cancel query
          </button>
        </div>
      )}
      {(event?.status === "error" ||
        event?.status === "cancelled" ||
        event?.status === "skipped") && <p role="alert">{event.error}</p>}
      {completed?.results.notice && (
        <p role="status">{completed.results.notice}</p>
      )}
      {completed &&
        (completed.results.sets.length ? (
          <ResultGrid
            key={completed.requestId + ":" + completed.results.sets[0].dataId}
            event={completed}
            trailingActions={planAction}
            post={(message) => api.postMessage(message)}
          />
        ) : (
          <>
            {planAction && (
              <div
                className="grid-tools"
                role="toolbar"
                aria-label="Result controls"
              >
                {planAction}
              </div>
            )}
            <footer role="status">
              <span>{completed.results.affectedRows ?? 0} rows affected</span>
              <span>{(completed.elapsedMs / 1000).toFixed(3)} s</span>
            </footer>
          </>
        ))}
      {completed?.results.messages?.length ? (
        <details className="server-messages">
          <summary>Server messages</summary>
          <pre>{completed.results.messages.join("\n")}</pre>
        </details>
      ) : null}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
