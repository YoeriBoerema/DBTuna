# Troubleshooting

[Documentation](README.md) · [Getting started](getting-started.md)

## Explain Query is missing

DBTuna uses its own **DBTuna: Explain Query** command, not VS Code's generic Run menu. Open the Command Palette, search for that exact command and click your SQL editor before invoking it. SQL context-menu and editor-title actions appear for supported SQL language modes or `.sql` files; the Command Palette can also be used from a text file.

If the extension was just updated, run **Developer: Reload Window**. Confirm that DBTuna is enabled and that the workspace is trusted for live database work.

## The Run query button is disabled

Run a fresh Explain on a live connection. Imported plans and restored snapshots do not authorize execution. A changed connection requires another Explain. Hover the disabled button for the reason.

Each plan-viewer run executes one supported SELECT/INSERT. The editor Run Query command accepts up to 20 statements and shows separate result tabs. SQL Server SELECT INTO and complex variable setup are rejected; only required leading literal DECLARE statements can be reused.

## Unsupported or incomplete PostgreSQL syntax

Select only complete SQL, without surrounding log messages. A whitespace-only selection is rejected; no selection uses the entire file. A valid native PostgreSQL statement can still exceed the AST parser's supported syntax. See [PostgreSQL support](postgres-support.md).

## Several SQL Server queries need separate graphs

Separate query statements normally with semicolons. DBTuna compiles each GO-delimited batch together for variable context, then gives each returned statement its own query section. Use a standalone GO line only when you intend a separate compilation batch. GO repetition counts are unsupported.

## SQL previews show XML entities

Numeric Showplan references such as encoded CR/LF line endings are decoded by the current parser. Update DBTuna, reload the window and generate a fresh Explain. Older published versions or previously saved raw data may not include all current fixes; compare the installed version with the [source and release information](../README.md#install-and-try-it).

## Connection testing succeeds but Explain fails

Connection testing establishes connectivity using a simple query. It does not prove planning permissions or support for the selected SQL. For SQL Server, check SHOWPLAN permission in each referenced database and use the actual TCP port for named instances. For PostgreSQL, review statement permissions and parser compatibility.

TLS verification uses the driver's/Node's trust configuration. A self-signed development certificate can require explicit SQL Server certificate trust; PostgreSQL does not offer an insecure certificate bypass. Avoid changing TLS settings to diagnose an unrelated syntax or permission error.

## An actual run failed or was cancelled

Keep the error message and check whether the database changed before retrying a write. SQL can commit before actual-plan collection or parsing finishes. Cancellation closes the connection but cannot guarantee rollback or undo external effects. Existing estimates and previous successful actual plans remain visible.

## A query batch stopped

Run Query stops after the first planning failure, execution error or cancellation. Open the failed statement’s results tab for the original database error; later statements are marked skipped. Completed results remain available, and earlier successful INSERTs remain committed. Statements use dedicated connections; session setup and temporary objects do not carry across statements. Explain Query remains an estimate-only workflow and can continue planning independent statements after errors.

SQL Server editor Run Query also supports general scripts. GO separates batches on one connection; function/procedure definitions stay intact, and no-plan batches still succeed. Use Explain Query for estimates only.

For PostgreSQL result capture, check TEMP privilege on the database. For Oracle, use Oracle datatypes such as VARCHAR2(length), rather than PostgreSQL TEXT casts. Show execution plan opens the plan matching the selected results tab. SQL Server constant-only queries can lack graphical operators; editor script execution still returns their rows without inventing a plan.

## AI reports an error

Check the saved API key, account API quota and chosen model's support for Responses structured outputs. A model's presence in the account list is not an endpoint-compatibility guarantee. Large plans can exceed the 512 KiB input limit; invalid or incomplete responses are rejected. See [AI assistance](ai-assistance.md).

When reporting a problem, include the DBTuna/VS Code versions, database type, action and sanitized error. Review SQL literals, hostnames and native plan attributes before attaching examples. Never include passwords or API keys.

## Oracle and PostgreSQL scripts

Use a standalone slash after Oracle PL/SQL blocks or stored-program definitions. Oracle editor scripts autocommit each successful statement; later rollback cannot undo earlier commits. Functions/procedures require the appropriate creation privileges. Implicit result cursors are supported; SQL*Plus client commands and interactive bind setup are not.

Use dollar quoting around PostgreSQL function/DO bodies. General scripts share a connection and respect explicit transaction control; an error stops the script and closing the session rolls back any uncommitted transaction. psql commands and COPY FROM STDIN are unsupported. General-script plans may be labelled Estimated or absent; DBTuna does not replay statements for actual plans. All-supported query-only runs retain the existing actual-plan workflow.

## Results or export are smaller than the database result

Load more reads cached pages, not SQL. Returned rows, loaded rows and retained rows can differ. The store is bounded to 100,000 rows per dataset and a shared 64 MiB retained-data budget. Filtering/sorting/export cover retained rows only. A partial cell is labelled in the inspector. For a different subset, change the SQL explicitly and run it again. A new run closes the old tabs and retires their datasets.

## No live plan appears after Run Query

Ordinary execution defaults to no statistics. Enable DBTuna: Collect Live Statistics in Settings to attempt instrumentation. SQL Server requires SHOWPLAN; Oracle requires diagnostic views/session instrumentation. PostgreSQL actual capture is limited to eligible output-producing queries outside explicit transactions with TEMP privilege; other cases may have an estimate or no plan. Missing optional diagnostics do not cause SQL replay. Use Explain Query for estimates or the explicit plan viewer Run action for its supported profiling workflow.
