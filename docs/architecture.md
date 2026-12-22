# Architecture

[Documentation](README.md) · [Development](development.md) · [Adding a connector](adapter-development.md)

## Request flow

1. The active editor supplies exactly its selection, or its entire document when no selection exists.
2. ExplainCoordinator selects the database connector, splits/validates input and manages sequential batch progress and cancellation.
3. The connector collects a native plan and delegates normalization to the engine adapter.
4. The core validates a canonical QueryPlan and assigns query-section identity.
5. Typed messages deliver plan snapshots to the React webview, where ELK lays out the graph and React Flow renders it.

Estimated collection, confirmed actual execution and optional AI advice are separate workflows. Database drivers, secrets and external HTTP remain in the extension host.

## Module map

| Location                                                                                | Responsibility                                                                                   |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `src/extension/extension.ts`                                                            | Construct services, register commands and wire messages                                          |
| `src/extension/services/explainCoordinator.ts`                                          | Editor input, Explain progress and batch cancellation                                            |
| `src/extension/services/batchExplain.ts`                                                | Ordered query outcomes and per-statement expansion                                               |
| `src/extension/services/planFiles.ts`                                                   | Sample loading, offline imports and estimated-plan/batch exports                                 |
| `src/extension/services/executionManager.ts`                                            | Live bindings, workspace trust, duplicate prevention and actual execution                        |
| `src/extension/connectors/`                                                             | Dialect splitting, validation, collection, preparation and actual-statement selection            |
| `src/extension/connection/`                                                             | Driver sessions, profile repository and setup wizard                                             |
| `src/extension/metadata/databaseExplorer.ts`, `explorerNodes.ts`                        | Lazy metadata requests, caching and cancellation; pure tree node construction                    |
| `src/extension/ai/`                                                                     | Advice input, instructions, model/credential setup and bounded API transport                     |
| `packages/adapter-sdk/`                                                                 | Native parser contract and registry                                                              |
| `packages/adapter-postgres/`, `packages/adapter-sqlserver/`, `packages/adapter-oracle/` | Engine-specific normalization                                                                    |
| `packages/plan-analysis/`                                                               | Database fact extractors, applicability/coverage, pure individual rules and finding contracts    |
| `scripts/`                                                                              | Version-derived packaging, VSIX verification and generated build information                     |
| `webview/src/styles/`                                                                   | Feature styles imported in explicit cascade order                                                |
| `packages/plan-core/`                                                                   | Canonical schemas, graph invariants, batches, advice contract and resource policies              |
| `webview/src/components/`                                                               | Graph, operators, details, AI controls and per-query presentation                                |
| `webview/src/hooks/`, `webview/src/state/`                                              | Layout and asynchronous request lifecycles, pure reducers                                        |
| `webview/relationships/`                                                                | Diagram components, graph-to-view conversion, layout, routing and asynchronous diagram lifecycle |
| `test/helpers/`                                                                         | Shared browser preview harness and verification process runner                                   |

## Canonical data

QueryPlan schema 1.0 represents a rooted forest with unique node/edge IDs, valid endpoints, at most one parent per node, and no cycles or disconnected nodes. Nodes carry native identity, normalized category, object information, optional estimates/actuals and unknown native properties.

`application` contains typed DBTuna presentation fields such as the connection display label, statement identity, execution availability, plan kind and client elapsed time. `metadata` and node `properties` preserve extensible native information. Missing metrics stay absent rather than becoming zero.

Older canonical files that stored application fields in metadata are upgraded by the reader. Legacy batchSql is discarded. Original connection snapshots and declaration setup stay in host-side execution bindings. Serialized capability flags cannot authorize execution.

Cost and runtime scopes are explicit: SQL Server subtree costs differ from operator-local costs; PostgreSQL rows/times are per loop; SQL Server runtime aggregates use total rows/executions, summed CPU and maximum thread elapsed time.

## Engine behavior

PostgreSQL splits semicolon-delimited SQL lexically, validates each candidate using an AST parser and collects estimates in independent read-only transactions. Actual execution has a separate transaction that commits on success.

SQL Server preserves each GO-delimited compilation batch, then displays returned statements separately. Its adapter parses XML once, enforces whole-document limits and normalizes each statement tree. Scoped XML is serialized for native metadata without reparsing or decoding entities again. Actual collection identifies the selected statement among returned plans.

SQL Server operator traversal and metric mapping live in `showplanOperators.ts`, separate from XML document validation and statement scoping in the adapter. Oracle row helpers keep optional metrics, object mapping and actual counters explicit. Analysis builds one context per node and evaluates each rule with its matching coverage report.

Oracle uses an Oracle-aware lexer and structured PLAN_TABLE estimates with diagnostic rollback. Actual collection uses a unique execution tag, exact SQL_ID/child-cursor statistics, fully drained SELECT results and explicit INSERT commit after plan validation. Native rows normalize through adapter-oracle; Oracle fact extraction discloses unsupported measurements and suppresses uncertain parallel/adaptive comparisons.

## State and messages

Webview-to-host messages use a strict Zod allowlist. Execution requests contain plan/request IDs, never connection or SQL overrides. AI requests contain IDs, optional user context and optional SQL for imported plans; the host resolves the displayed plan itself.

Execution and AI outcomes are discriminated unions. Successful execution must contain an actual plan and elapsed time; successful AI advice must contain validated structured advice and a model. Batch items use a discriminated schema so only complete items contain plans. UI reducers ignore obsolete replies and keep previous measured plans after a later error or cancellation.

The webview uses a ready handshake for the latest host snapshot and persists plan/view state for display restoration. Restored snapshots cannot enable execution; advice and actual-run results are session-local. Closing or replacing a plan cancels active work.

## Presentation

Canonical edges retain parent-to-child orientation. Compact presentation reverses displayed edges to show data flow from right-hand inputs to the left-hand result. Card view remains top-down. Edge width scales with estimated child rows; costs never become elapsed-time estimates.

Each query owns its graph provider and operator selection. Off-screen graphs mount near the viewport. The selected view is saved, and automatic fitting occurs after layout. Cost tooltips wait 500 ms and are dismissed on pointer departure, interaction or Escape.

The relationship viewer keeps presentation in `App.tsx` and `nodes.tsx`, asynchronous layout and rerouting in `useRelationshipDiagram.ts`, and graph-to-view conversion in `diagram.ts`. Layout and routing operate independently of React, so their geometry, column anchors, obstacle avoidance and cancellation remain directly testable.

## Limits and trust

Browser-safe policy constants live in `packages/plan-core/src/limits.ts`. Byte and character bounds are distinct; XML and object nesting have separate names even when configured equally. Graph, whole-batch and actual-document budgets are explicit. Database connection, estimate, actual, lock and cancellation timeouts are separate policies; AI model listing and advice also have separate timeouts.

See [security](security.md) for trust, data exposure and write semantics, and [verification](verification.md) for the evidence supporting the current implementation.

Completed plan snapshots carry an explicit rendering identity in application.snapshotId. Batch reconciliation reuses matching snapshots without serializing their native payloads; execution availability and its reason are compared separately. Snapshot identity never grants execution authorization. Restored snapshots discard that identity and disable execution until the host sends a live plan. Replacing content must create a fresh snapshot ID.

## Query results

Actual collectors return canonical native plan input plus an optional bounded QueryResults payload. ExecutionManager sends canonical plan outcomes to the existing plan viewer and data previews separately to QueryResultsView, a WebviewView in a panel container. ResultCollector applies shared row/column/cell/byte budgets while SQL Server and Oracle continue draining rows for complete counters. Results are not part of canonical plan snapshots, persistence, exports or advice payloads.

ExplainCoordinator plans the selected SQL/document, binds eligible statements to their original connection, and invokes ExecutionManager sequentially for up to 20 statements. The editor command authorizes execution directly; the plan viewer keeps its inline confirmation. ExecutionManager reports success/failure so the coordinator can stop on the first error or cancellation, retain completed results and label later statements as skipped. Each statement uses a dedicated connection; previous committed writes are not rolled back.

QueryResultsView retains a session-local list keyed by request ID, with batch ID, statement index and plan ID. The results webview renders a tab per statement and can ask the host to reveal its matching plan. Retired request IDs prevent late messages from restoring cleared/replaced results. Clear is unavailable while statements are queued or running. Result limits apply per statement, so a 20-statement batch can retain up to 20 bounded previews.

Editor-initiated plans open in a background tab in the SQL editor’s group. PanelManager retains execution outcomes and replays them after the ready handshake or when hidden updates need display restoration. A small host-run cache in the plan webview reconciles running/completed messages that arrive before its graph mounts; it never grants execution permission.

PostgreSQL Parse/Describe collects metadata without execution. EXPLAIN ANALYZE CREATE TEMP TABLE AS executes the query once with generated internal column names, preserving duplicate display headers. A server-bounded text preview and row count are collected before the transaction commits and drops its temporary table. INSERT RETURNING uses a data-modifying CTE inside that diagnostic statement; plain INSERT uses the existing actual-plan collector.

## SQL Server editor scripts

ExplainCoordinator dispatches SQL Server editor runs to sqlServerScripts instead of requiring a live estimate. The host checks trust and the selected profile, preserves GO batches, and uses one withSqlServer connection for the script. It attempts STATISTICS XML when SHOWPLAN is available, drains bounded results, and publishes any parseable actual plans as display-only snapshots. Missing plans do not fail successful SQL; no SQL is replayed for instrumentation. Plan-viewer runs and other engines retain the query-bound path.

## Oracle and PostgreSQL editor scripts

otherScriptSessions supplies engine-specific splitting and a dedicated connection to otherScripts, which coordinates sequential results, bounded display-only plans and stop-on-error behavior. Oracle splitting preserves slash-delimited modules and PL/SQL; the executor autocommits statements, drains normal/implicit resultsets, closes LOB resources and optionally reads the exact tagged cursor plan. PostgreSQL splitting preserves dollar-quoted bodies; Query row events collect bounded previews without retaining the full rowset. Driver callbacks handle errors and timeouts. PostgreSQL general scripts respect transaction state, and optional post-execution EXPLAIN estimates run only when the connection is idle outside a transaction. No business SQL is retried for plans. The PostgreSQL query-only path remains available for actual plans.

## Native result tabs

QueryResultsView registers 20 statically contributed panel containers, each with a separate webview provider and visibility context. New runs retire all previous requests and hide every result container before revealing new tabs. Within a run, requests take a free slot or reuse the oldest finished result; pending/running slots are not evicted. The renderer receives only its own event, so there is no internal tab strip. Only the current run remains visible, subject to the 20-slot limit. Visibility changes and updates share a serialized queue, so closing the previous run completes before the next tab opens. Retired run identities suppress late events, including requests that had not appeared in the old run. Retired IDs suppress late updates after close/reuse. Close Result retires one completed slot; Clear Completed Query Results clears finished slots while preserving active work. Grids remain webviews, not shell terminals.

Result-tab identity includes the original request ID and result-set index. Completion events containing multiple datasets are projected into separate single-set payloads; the first dataset reuses the pending/running tab. Closing one dataset does not retire sibling datasets from the same request, and duplicate completion messages cannot reopen a closed dataset. Plan/cancel actions retain the original execution request identity. Completed datasets take priority over queued placeholders when native slots are full.

## Independent execution and retained-data grid (0.10.0)

ExplainCoordinator routes every ordinary editor run to the engine script executor. The optional collectLiveStatistics setting is sampled once per run and defaults off; no plan tab or estimated binding is required. Explicit plan-viewer execution remains a separate bound profiling workflow. PostgreSQL can opt into one-time actual capture for eligible statements outside script-owned transactions; other diagnostics remain best effort.

ResultCollector retains the bounded initial preview separately from resultData, a bounded session-memory store. A dataset ID connects each result tab to retained rows, full retained values and column types. The strict host protocol supports token-correlated FETCH pages, CELL inspection, COPY and explicit EXPORT, scoped to the current tab/request. The webview never accepts a dataset ID, path or SQL for these actions. New runs, tab closure and failures release data; late requests cannot operate on another dataset. A per-export lock prevents overlapping save operations.

ResultGrid virtualizes visible table rows, tracks selection using original retained row indices, and requests cached pages rather than rerunning SQL. Filters and exact numeric sorting apply to retained data; search applies to loaded rows. Export uses the same filter/order and preserves duplicate headings via array-based JSON. Pages remain under 2 MiB, full values/LOBs have limits, and the shared store has a 64 MiB budget and 100,000-row cap per dataset. This is post-execution cache paging, not a persistent database cursor/session.
