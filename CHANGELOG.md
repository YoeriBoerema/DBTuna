# Changelog

Published downloads are available in [GitHub Releases](https://github.com/YoeriBoerema/DBTuna/releases). Version numbers in the source can be ahead of published VSIX files.

## 0.11.0

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.11.0)

- Add MySQL connections, metadata browsing, SQL script execution, bounded results and estimated execution plans with verified TLS support.
- Include MySQL in the standard test database lifecycle and shared sample data. Start upgrades existing three-engine deployments without replacing their databases.
- Open execution plan viewers only on request from query results. Optional statistics collection continues without opening editor tabs.

## 0.10.2

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.10.2)

- Consolidate CSV exports under one Export.. control with inline All/Selection and CSV choices. Disable Selection when unavailable; support Escape, outside-click dismissal and changing scope without exporting.

## 0.10.1

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.10.1)

- Keep selected grid values readable with paired foreground/background colors, including NULL values and search matches; use system selection colors in forced-color mode.
- Select headers as grid cells and extend selections across headers and data using Shift-click, dragging or the keyboard. Copy selected headers or export the selection to CSV; explicitly selected headers are included even when the optional Headers checkbox is off.
- Keep sorting on a separate arrow button beside each selectable header label.
- Simplify the result toolbar to CSV exports and place Show execution plan after Export CSV when a plan is available. Remove both JSON export buttons.
- Validate exported row/column selections, including rejecting duplicate indices that could expand an export beyond retained data.

## 0.10.0

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.10.0)

- Retain each completed execution’s collected plan independently of its viewer. Show execution plan reopens a read-only viewer without rerunning SQL or restoring execution permissions; sibling datasets share their execution snapshot, and closing/replacing their final result tab releases it.

- Make ordinary Run Query execution independent of estimated plans across PostgreSQL, SQL Server and Oracle. Preserve scripts on a dedicated session; Explain Query and explicit plan-viewer profiling remain separate.
- Add the collectLiveStatistics setting, off by default. Attempt optional runtime plans on SQL Server/Oracle and eligible PostgreSQL queries outside explicit transactions; PostgreSQL may provide estimates or no plan when actual capture is unavailable. Never replay business SQL for diagnostics.
- Add a virtualized read-only grid with cell/range selection, keyboard navigation, copy with headers, column resizing, retained-row sorting/filtering, loaded-row search and full retained-value inspection with JSON formatting.
- Page through a bounded host-memory dataset without executing SQL again. Retain up to 100,000 rows per dataset and a shared 64 MiB retained-data budget; show retention/value limits explicitly.
- Export filtered/sorted retained data to CSV or JSON using the native save dialog. JSON preserves duplicate headings and textual precision with columns/types/rows arrays. Data stays in session memory unless explicitly exported.
- Capture SQL Server PRINT/PostgreSQL notices and affected-row counts; read bounded Oracle LOB contents and implicit result cursors. Keep raw database failures, cancellation, stale-tab isolation and cleanup on failed/replaced runs.

## 0.9.1 development previews (unpublished)

- Split every returned result set into its own native Result tab, including several SELECTs in one SQL Server batch or multiple Oracle implicit cursors. Keep dataset-specific grids and row counts while preserving execution identity, independent close behavior and run resets.

- Show each query’s results in its own native VS Code bottom-panel tab beside Terminal and Output, without a nested tab strip. Use up to 20 tabs for the current run, closing all previous result tabs before showing a new run. Serialize visibility changes and ignore retired-run updates. Keep per-tab Close Result and a Clear Completed Query Results command.

- Add shared-session Oracle SQL/PLSQL and PostgreSQL general script execution, preserving module delimiters and returning bounded results. Oracle collects optional runtime plans and implicit result cursors; PostgreSQL general scripts respect explicit transactions and may collect labelled estimates without replaying executed statements. Existing PostgreSQL supported query-only runs retain actual plans.

- Execute general SQL Server scripts from the editor, preserving GO batches on one connection. Return bounded datasets and optional runtime plans; successful no-plan batches no longer fail. Explain and plan-viewer execution retain their existing restrictions.

- Run up to 20 selected SELECT/INSERT statements sequentially, with a separate Query Results tab and actual plan for each statement.
- Retain completed results, stop after the first error or cancellation, and label remaining statements as skipped. Successful earlier INSERTs remain committed; statements use dedicated connections rather than a shared transaction/session.
- Open the matching plan from each results tab. Batch results remain session-local and bounded per statement.

## 0.9.0

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.9.0)

Run queries and inspect their datasets and actual execution plans together.

- Add **Run Query** to SQL editor menus and the Command Palette, and a **Query Results** tab beside Terminal and Output. The editor command and the plan viewer's Run action collect results and an actual plan from one SELECT/INSERT execution.
- Keep editor-initiated plans in a background tab in the SQL editor's group without opening a split. Completed actual plans remain available when the tab is opened.
- Show the results table with row count and duration underneath; put Clear in the native view toolbar. Remove the additional host execution warning popup while preserving the plan viewer's inline confirmation, trust checks, original connection binding, cancellation and uncertain-write guidance.
- Show the original database driver message when planning or execution fails, including Oracle compilation errors, instead of replacing it with a generic unsupported-query message.
- Add **Make Active** to connection context menus and mark the active connection in Database Explorer.
- Add VS Code controls to start, test and remove a checkout's persistent test database deployment. Automatically load sample tables for newly created deployments; startup leaves existing deployments untouched and retains recovery state after failed seeding.
- Keep result previews session-local, bounded to 1,000 rows, 200 columns, 4,096 characters per cell and 2 MiB. Results never enter plan exports or AI requests.
- Capture PostgreSQL results using a transaction-local temporary table under EXPLAIN ANALYZE. TEMP privilege is required; plan timings include materialization. SQL Server and Oracle drain the full result stream for runtime statistics while retaining a bounded preview.

Validation: 187 unit tests, 12 browser suites, TypeScript, lint, formatting, isolated VS Code 1.101.0 activation, and PostgreSQL/SQL Server/Oracle live integration suites. Dependency audit: zero known vulnerabilities.

Install the attached VSIX and run **Developer: Reload Window**. Requires VS Code 1.101 or later.

## 0.8.4

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.8.4)

Security maintenance release for the database drivers, XML parser and development tooling.

- Upgrade Tedious to 20.6.0 and fast-xml-parser to 5.12.1, addressing the reported SQL Server connection and XML parsing denial-of-service issues.
- Upgrade ESLint, TypeScript ESLint and VSCE. The new packaging dependency tree removes css-what and glob entirely.
- Resolve cross-spawn 7.1.1, minimatch 11.0.10 and semver 7.8.6 through documented, scoped overrides.
- Refresh the frozen pnpm lockfile. The full dependency audit reports zero known vulnerabilities.
- Require VS Code 1.101 or later, whose extension host supplies Node.js 22 for the upgraded SQL Server driver. Pin VS Code API types and the default activation test to that minimum version.

Validation: 177 unit tests, eleven browser suites, TypeScript, lint, formatting, builds, isolated VS Code 1.101.0 activation, and all 15 live PostgreSQL, SQL Server and Oracle integration tests passed. The VSIX archive and bundled runtime hashes were verified.

Install the attached VSIX and run **Developer: Reload Window**. Users on VS Code older than 1.101 must update VS Code first.

## 0.8.3

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.8.3)

Add connection management directly to the Database Explorer and simplify the implementation across the extension.

- Right-click a connection to modify, test or remove it. Removal confirms before deleting the profile and stored password.
- Use concise connection menu labels without the DBTuna prefix.
- Separate relationship rendering, layout, routing and asynchronous lifecycle handling into focused modules.
- Simplify execution authorization, metadata tree construction, SQL Server and Oracle normalization, and analysis rule evaluation while preserving behavior.
- Add regressions for authorization races, connection actions, native metrics and relationship dragging/routing.

Validation: 177 unit tests, eleven browser suites, TypeScript, lint, formatting, builds and isolated VS Code activation passed. Live PostgreSQL 18.4, SQL Server 2022 and Oracle 23.26.3 suites passed (15 tests). Normalized plans and analysis matched the pre-refactor fixture baseline.

Install the attached VSIX using **Extensions: Install from VSIX...**, then reload VS Code.

## 0.8.1

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.8.1)

- Require a modal confirmation in the extension host before actual SELECT/INSERT execution, and revalidate the live plan, workspace trust and connection after approval and credential retrieval.
- Bound PostgreSQL plaintext and decrypted TLS responses before protocol parsing, reject oversized declared frames, and enforce aggregate UTF-8 plan limits for object inputs. Validate actual response size before COMMIT.
- Sanitize database errors before UI/export, preserve controlled permission/timeout and uncertain-write guidance, and omit historical diagnostics when restoring imported batches.
- Suggest a dedicated `dbtuna` username for new connections and document minimum database privileges.
- Refresh vulnerable transitive MSAL Node and fast-uri dependencies; use a frozen pnpm lockfile for reproducible releases and pin the PostgreSQL driver used by the protocol guard.
- Add regression coverage for approval bypasses, stale authorization, native error disclosure, aggregate plan size and oversized frames through the real PostgreSQL driver over plaintext and verified TLS.

## 0.8.0

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.8.0)

- Add a database-wide table relationship diagram for PostgreSQL, SQL Server and Oracle, opened directly from a database connection in the Database Explorer without connection or schema prompts.
- Show foreign-key column rows, dividers, column-level arrows, composite keys, self-references and cross-schema relationships, including disconnected tables.
- Group tables by schema with wide spacing and measured card sizes; add independent obstacle-aware routing with crossing/overlap penalties, parallel lane candidates and bounded optimization.
- Add Auto layout and Reroute lines controls, preserving manual table placement when rerouting, plus relationship highlighting and dimming.
- Use an Okabe–Ito-based palette and redundant line patterns, matching schema legends and theme-aware contrast; verify with deuteranopia simulation.
- Add Show Database Explorer and an enabled-by-default Always Show Database Explorer setting.
- Verify diagram JavaScript/CSS inside packaged VSIX files, and preserve bundled asset line endings for reproducible integrity checks.

## 0.7.3

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.7.3)

- Add a lazy Database Explorer for PostgreSQL, SQL Server and Oracle schemas, tables, columns, primary/foreign keys, unique constraints and indexes, with refresh, cancellation and permission-aware empty states.
- Simplify the visualization batch summary to its dynamic query count.

## 0.7.2

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.7.2)

- Label each query Predicted until a successful actual-plan collection, then Verified; preserve verification when switching views and reset it for a fresh Explain.
- Remove the large AI Assistance button from the visualization header; operator advice and VS Code AI settings remain available.

- License original DBTuna materials on the current branch for non-commercial use and free sharing only; explicitly prohibit commercial use and resale. Existing MIT releases through v0.7.1 and independently licensed third-party components retain their original terms.

## 0.7.1

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.7.1)

- Add disposable Docker integration runners for PostgreSQL, SQL Server and Oracle with pinned images, generated credentials, localhost-only ports and ownership-checked cleanup.
- Add `npm run test:databases` and `npm run verify -- --databases`, plus individual engine runners.
- Replace embedded PostgreSQL and its native dependency with the shared Docker approach; fixture updates are now explicit.
- Expand live SQL Server and Oracle coverage for estimates, actual SELECT/INSERT, batches, failed writes, cancellation, permissions, large rowsets and LOB cleanup.
- Preserve a captured Oracle Free plan and add Docker lifecycle regressions. Live verification passed on PostgreSQL 18.4, SQL Server 2022 and Oracle Free 23.26.3.

## 0.7.0 - The Oracle Has Arrived!

- Add Oracle Thin service/PDB connections, optional schema and verified TCPS. Existing profiles are preserved.
- Add Oracle-aware batches, safe setup/PLSQL skipping, structured estimated plans and exact-cursor actual SELECT/INSERT collection.
- Reuse inline run/cancel confirmation, graph navigation, resizable panels, operator findings and AI assistance for Oracle.
- Add Oracle local evidence extraction, native JSON/DBMS_XPLAN imports, fixtures, collector tests and an opt-in isolated live integration suite.
- Document Oracle permissions, metric differences and unsupported SQL/connection forms. Live Oracle integration remains unverified in this environment.
- Add clearly labeled estimated-plan analysis for PostgreSQL and SQL Server: large intermediate results, join expansion, sort/hash workload, repeated access and predicate-expression candidates.
- Surface SQL Server native missing-index candidates for workload review without generating or executing DDL.

## 0.6.14

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.14)

- Move statement classification into connectors and reuse parsed PostgreSQL statements during preparation.
- Split database fact extractors and individual analysis rules; preserve all conversion warnings with provenance and report rule applicability.
- Reconcile plan snapshots without whole-plan serialization and consolidate execution confirmation/display state.
- Separate batch presentation, feature styles and behavioral test suites; remove obsolete fitting state.
- Derive package names from the manifest, verify archived runtime bundles, generate build information and enforce formatting checks.

## 0.6.13

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.13)

- Resize visualization boxes vertically by dragging the bottom-right corner.
- Support single plans and independent query boxes in batches, with a minimum height and visible navigation footer.

## 0.6.12

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.12)

- Click a local analysis finding to select, highlight and center its operator using the Navigate dropdown behavior.
- Support Enter and Space activation and visible keyboard focus.
- Prevent automatic fitting from overriding navigation and fix duplicate analysis-panel keys when switching operators.

## 0.6.11

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.11)

- Add local rules-based analysis for PostgreSQL and SQL Server, with evidence, confidence, limitations and per-operator or whole-query findings.
- Check cardinality discrepancies, spills, repeated access, filtering, predicate candidates and SQL Server warnings without AI requests or database changes.

## 0.6.10

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.10)

- Classify parsed unsupported PostgreSQL statements as skipped, while retaining syntax and collection errors.
- Include the SQL Server tolerance and confirmation fixes from local builds 0.6.8 and 0.6.9.

## 0.6.9 (local build)

- Add tolerant SQL Server explanation with skipped-statement reasons and independent query failure handling.
- Add two-click cancellation confirmation.

## 0.6.8 (local build)

- Remove the inline execution warning from the visualization while retaining the two-click **Are you sure?** confirmation.

## 0.6.7

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.7)

- Replace the actual-plan confirmation dialog with a two-click button: first click displays **Are you sure?**, second click executes the query.
- Require fresh confirmation for each SELECT or INSERT run, including reruns.
- Preserve original-connection, workspace-trust and duplicate-execution guards.

## 0.6.6

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.6)

Changes since [v0.6.2](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.2):

- Support deeper SQL Server execution plans while retaining bounded imports.
- Separate graph components and lifecycle hooks; extract Explain and file workflows from activation.
- Introduce a database connector contract and typed application plan fields with legacy import migration.
- Keep SQL execution setup in host-only bindings and make asynchronous outcomes explicit.
- Parse SQL Server XML once, preserving scoped native XML and whole-document limits.
- Separate connection persistence from prompts and compare originating connections by configuration fields.
- Separate AI transport, advice validation and UI formatting; derive provider schemas from the shared contract.
- Centralize resource/time policies and consolidate browser checks behind `npm run verify`.
- Regenerate screenshots only through an explicit command.

## 0.6.2

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.2)

Simplify the plan screen by removing the Import, Fit view, Export actual plan and Export batch buttons. Single-plan export and automatic graph fitting remain available; import and estimated batch export remain Command Palette actions.

## 0.6.1

[Release and VSIX](https://github.com/YoeriBoerema/DBTuna/releases/tag/v0.6.1)

SQL Server query previews decode numeric XML character references correctly, avoiding false statement-boundary detection and incorrectly disabled Run actions. This release also contains typed PostgreSQL/SQL Server connections, per-statement SQL Server graphs, optional OpenAI advice, and the confirmed actual-plan SELECT/INSERT MVP.

Earlier implementation notes are retained in the [verification history](docs/archive/verification-history.md); they describe historical behavior rather than the current interface.
