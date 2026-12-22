# Getting started

[Documentation](README.md) · [Troubleshooting](troubleshooting.md)

## Install

Use VS Code 1.101 or later. Download a `.vsix` from [Releases](https://github.com/YoeriBoerema/DBTuna/releases/latest), then run **Extensions: Install from VSIX...** in the Command Palette. Run **Developer: Reload Window** after updating if the old controls remain visible.

Run **DBTuna: Load Sample Plan** for an offline demonstration. To use the latest main-branch source before a release is published, follow the [development guide](development.md).

## Add a connection

1. Open a trusted workspace.
2. Run **DBTuna: Add Connection**.
3. Choose PostgreSQL, SQL Server, Oracle Database or MySQL and enter the host, explicit TCP port, database, user and TLS preference.
4. Enter the password; it is saved in VS Code SecretStorage.
5. Run **DBTuna: Manage Connections**, select the profile, then choose **Test Connection**.

Use **DBTuna: Select Connection** to switch profiles. Manage Connections also supports updates and removal. Editing a profile requires re-entering its password. SQL Server additionally offers explicit NTLM domain credentials; see its [connection guide](sqlserver-support.md).

## Explain SQL

Click the SQL editor before invoking **DBTuna: Explain Query**. The command is available through the Command Palette, the context menu in supported SQL editors, and the editor's graph action. It is not part of VS Code's generic Run menu.

- With a selection, only that exact text is considered.
- Without a selection, the entire file is considered; the caret does not choose a statement.
- Whitespace-only selections are rejected rather than falling back to the file.
- Logs around SQL are not stripped. Select the SQL itself.

PostgreSQL splits statements at semicolons outside strings, identifiers and comments, then validates each statement. Successfully parsed but unsupported statements (such as SET, DDL and transaction control) appear as **Skipped**, with a reason and a skipped count. Invalid or parser-unrecognized syntax remains **Failed**. Setup is never executed or replayed: queries use separate connections with DBTuna defaults, so omitted search_path/planner settings are not preserved and newly declared temporary tables are unavailable. Later independent queries continue after a failure. SQL Server compiles independent semicolon-delimited queries separately and preserves supported variable batches within GO boundaries. Each returned statement plan has its own visualization. Unsupported setup appears as **Skipped**, with a count in the summary. `SET NOCOUNT` is omitted; DDL is never executed. A query referencing a table the script would create can fail while independent queries continue. Other unsupported session changes or variable assignments skip the remaining GO batch to avoid changing its meaning. Control-flow and module definitions are skipped as a unit; select an independent query to explain it. Use semicolons between statements; standalone NOCOUNT lines also work. See the [engine guides](README.md#use-dbtuna) for supported syntax.

Each query section has an expandable SQL preview, status, estimated cost, graph and operator details. Invalid statements or collection failures appear in their own section. Cancel batch stops remaining work and retains finished plans. Off-screen graphs initialize as you scroll.

Oracle uses service names/PDBs and a separate statement lexer. See the [Oracle guide](oracle-support.md) for skipped setup/PLSQL behavior, cursor privileges and actual-execution semantics.

## Explore a plan

Select an operator to inspect its object, estimates, measured counters when available and native attributes. Hover for 0.5 seconds to open its cost tooltip. Optimizer cost units are not milliseconds and are not comparable across engines.

The Plan view selector switches between compact horizontal and top-down cards. Compact view places the result on the left and its inputs to the right; arrows point left to indicate data flow. Auto layout, zoom controls and the operator navigation dropdown help navigate large graphs.

## Collect an actual plan

Operator details also include [local plan analysis](local-analysis.md), with evidence-backed rules for PostgreSQL, SQL Server, Oracle and MySQL estimates. No API key is needed. Explain-only plans now include estimated volume, repeated-work, predicate and sort/hash risks, plus SQL Server native index candidates when available. Actual plans enable measured checks; use **Show whole query** to inspect findings from other operators.

After a live Explain, an eligible SELECT or INSERT offers **Run query and collect actual plan**. Click once to change the button to **Are you sure?**, then click again to execute. There is no additional warning popup.

**A successful INSERT run commits changes and may fire triggers. Repeating Run repeats its effects. SELECT functions also execute. Cancellation cannot guarantee that changes are undone.**

The run targets the chosen statement. SQL Server may include required leading literal DECLARE statements, but earlier queries are not replayed. Execution is limited to approximately 30 seconds per statement; PostgreSQL also has a 5-second lock timeout. There are no automatic retries.

On success, use the Estimated and Actual tabs. Actual details include measured rows, loops/executions and available timings. Failed or cancelled runs keep the estimate and any previous actual plan. If SQL ran but plan collection failed, check the database before retrying a write. There is no query results grid or live partial-plan display.

Execution requires a current live estimate on its original, unchanged connection. Imported plans and restored view snapshots do not authorize runs. Generate a fresh Explain after reloading or changing a connection.

## Import and export

Run **DBTuna: Import Execution Plan** from the Command Palette. It accepts raw PostgreSQL JSON, SQL Server `.sqlplan`/`.xml` including SSMS UTF-16, Oracle native JSON/DBMS_XPLAN text, canonical DBTuna JSON and DBTuna batch envelopes. No connection or SQL execution is required.

Run **DBTuna: Export Execution Plan** to save the loaded single plan or estimated batch, including SQL text, statuses, errors and native attributes when present. The single-plan Export button is also available. Import and batch export are Command Palette actions; the removed toolbar buttons are not required.

Actual-run results are session-local and there is currently no Export actual plan button. On the Actual tab, AI advice uses the actual plan. Review exported query text and native attributes before sharing files.

## Commands

All commands below are available in the Command Palette with the `DBTuna:` prefix.

| Command                       | Purpose                                        |
| ----------------------------- | ---------------------------------------------- |
| Explain Query                 | Collect estimated plans from the active editor |
| Add Connection                | Create a typed database profile                |
| Select Connection             | Choose the active profile                      |
| Manage Connections            | Test, update or remove a profile               |
| Load Sample Plan              | Open an offline sample                         |
| Import Execution Plan         | Open a plan or saved batch                     |
| Export Execution Plan         | Save the loaded plan or estimated batch        |
| AI Assistance                 | Open the AI settings menu                      |
| AI Assistance: Set API Key    | Save an OpenAI API key                         |
| AI Assistance: Select Model   | List account models or enter a model ID        |
| AI Assistance: Remove API Key | Delete the stored key                          |

## Run a query and view results

Select SQL or leave the selection empty to run the document using **DBTuna: Run Query**. PostgreSQL, SQL Server, Oracle and MySQL editor runs execute directly without requiring an estimated plan. Up to 20 statements/server batches execute sequentially on one dedicated connection. SQL Server uses GO batches; PostgreSQL preserves dollar-quoted bodies; Oracle preserves slash-delimited PL/SQL/modules. MySQL supports DELIMITER for stored programs. Client scripting commands are excluded as described in the engine guides.

Each returned dataset has its own native bottom-panel Result tab beside Terminal and Output, including multiple datasets from one execution. The next run closes all old result tabs before revealing new ones. Completed datasets remain visible within the run after an error/cancellation; later statements are skipped. There are 20 native result slots; excess datasets reuse finished slots, preferring datasets over queued placeholders. Close Result removes one completed dataset. Clear Completed Query Results leaves pending/running work alone.

SQL Server uses its normal transaction behavior; PostgreSQL respects explicit BEGIN/COMMIT/ROLLBACK. Oracle editor scripts autocommit each successful statement. Closing a script session rolls back remaining uncommitted transactions where applicable. Earlier committed work and external effects are not undone by a later error/cancellation. These are run-scoped sessions; persistent sessions and a Commit/Rollback toolbar are not implemented.

### Optional live statistics

In VS Code Settings, search for **DBTuna: Collect Live Statistics** (dbtuna.collectLiveStatistics). It is **off by default** and sampled for the run. Ordinary execution neither opens an execution-plan tab nor requires plan privileges.

When enabled, DBTuna attempts STATISTICS XML on SQL Server when SHOWPLAN is available and exact tagged cursor statistics on Oracle when diagnostic access is available. Eligible PostgreSQL SELECT/INSERT RETURNING statements outside explicit transactions can execute once through transaction-local TEMP materialization under EXPLAIN ANALYZE. This requires TEMP privilege and plan timings include materialization. Other PostgreSQL statements may have a labelled estimate or no plan; diagnostics never replay executed SQL or take over a script-owned transaction. Missing/unparseable optional diagnostics do not fail successful SQL. Business SQL and transport failures still stop the run and preserve outcome guidance.

**Show execution plan** opens an available plan. Explain Query remains estimate-only. The plan viewer's inline-confirmed actual-run workflow is a separate explicit profiling action and retains its query-only restrictions; it is not controlled by the editor setting.

### Browse the grid

The initial preview is bounded to 1,000 rows, 200 columns and 2 MiB per execution. **Load more** requests up to 1,000 additional rows from the host's retained dataset; browsing never repeats SQL or holds a database transaction open. The grid virtualizes visible rows to keep large loaded datasets responsive.

Click a cell, Shift-click/drag to select a range, or use arrow keys and Shift+arrows. Ctrl/Cmd+A selects loaded rows; Ctrl/Cmd+C or **Copy selection** copies the range, optionally including headings. Drag a column separator or focus it and use Left/Right to resize. The arrow button beside each header label sorts retained rows; **Filter retained rows** searches the retained dataset. **Find in loaded rows** (Ctrl/Cmd+F) and Find next navigate loaded matches. Sorting/filtering does not change or rerun SQL and covers retained data, not omitted database rows.

Double-click a cell or press Enter to inspect its retained value. NULL and empty strings remain distinct. JSON can be formatted in the inspector; binary values are shown as hex, and column type information is retained when the driver supplies it. Large integers/decimals sort without conversion to JavaScript floating-point values. Values still reflect the database driver's decoding semantics.

Up to 100,000 rows per dataset share a 64 MiB host retained-data budget. Retained text values are bounded to 1 MiB characters. Oracle LOB reads are bounded to approximately 1 MiB per value and 4 MiB per fetched row; structured values have traversal/size limits. Partial values are labelled in the inspector. The footer shows returned, loaded and retained row counts, duration and retention-limit status. Rows beyond retention limits are unavailable for browsing/export. The budget limits retained data, not every transient allocation made by drivers.

**Export.. → All → CSV** uses the native save dialog and exports retained rows matching the current filter and order, including retained rows not yet loaded in the grid. It never queries the database again. CSV quotes text, preserves empty strings and keeps duplicate headings. **Export.. → Selection → CSV** exports just the selected columns and loaded rows. A stale/closed tab cannot write a result selected after its run was replaced. Clipboard output is limited to 4 MiB.

Result data stays in session memory and is released on close, replacement or extension shutdown. It is not included in plans, VS Code persisted state, logs or AI requests. Explicit result export is the only persistence path. PostgreSQL script transport has a roughly 65 MiB cumulative wire budget in addition to retained-data limits; very large responses can still fail that bound. SQL Server/PostgreSQL messages appear in a collapsed Server messages section; no-dataset statements show affected rows and duration.

Header labels are selectable cells. Click a header label, then Shift-click or drag to extend a selection across headers and data; use the separate arrow button to sort. **Copy selection** and **Export.. → Selection → CSV** operate on the selected columns and loaded rows. Explicitly selected headers are included even when the optional Headers checkbox is off; a header-only CSV contains just the selected names. The **Export.. → All → CSV** action exports the entire filtered/sorted retained dataset.

Export choices expand inline in the toolbar: choose **All** or **Selection**, then **CSV**. Selection is unavailable until cells or headers are selected. Escape or clicking outside dismisses the choices without exporting; the back arrow lets you change scope. Only the existing native file-save dialog opens after choosing CSV.
