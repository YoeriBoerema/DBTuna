# Implementation status

The source version is recorded in [build information](docs/build-info.md). Product usage belongs in the [README](README.md), module responsibilities in [architecture](docs/architecture.md), and test evidence in [verification](docs/verification.md).

Implemented:

- Independent editor script execution with optional statistics, virtualized read-only grids, retained-data paging, range selection/copy, sorting/filtering/search, value inspection and CSV/JSON export.

- PostgreSQL, SQL Server and Oracle estimated plans normalized into a shared validated graph.
- Exact selection or whole-file planning, independent query sections, progress and cancellation.
- Compact horizontal and card views, operator details and delayed cost tooltips.
- Typed connections, secure credentials, offline imports and estimated-plan/batch exports.
- Explicit SELECT/INSERT actual runs with original-connection binding, inline plan-viewer confirmation, cancellation and uncertain-write guidance.
- Sequential editor batches with per-statement results tabs and matching actual plans; stop on failure/cancellation while retaining completed results.
- Local runtime/estimated-plan analysis, metadata browsing and table-relationship diagrams.
- Explorer connection controls and VS Code commands for managed test databases, including sample seeding for fresh deployments.
- Optional structured AI advice with API-key/model setup and no automatic SQL execution.
- Modular connectors, host services, UI components/reducers, connection repository and shared limits.
- A repeatable verification command with a shared browser harness.

Remaining product scope includes additional database types, broader SQL syntax, persistent database sessions/transaction controls, editable result grids, persistent actual-plan history and side-by-side comparison. Live PostgreSQL 18.4, SQL Server 2022 and Oracle Free 23.26.3 integration has passed. Live OpenAI requests, full connection-dialog walkthroughs, PostgreSQL 14-17 and Oracle 19c compatibility remain unverified in this environment. These are limitations, not committed delivery dates.
