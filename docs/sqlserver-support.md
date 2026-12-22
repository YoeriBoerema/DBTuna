# SQL Server support

[Documentation](README.md) · [Getting started](getting-started.md)

SQL Server support uses Showplan XML and the Tedious driver. Parsing, session sequencing and UI behavior have automated coverage. Live integration passed against disposable SQL Server 2022 instances; see [verification](verification.md). A minimum server-version compatibility claim has not been established.

## Connections

Choose SQL Server when adding a connection. Provide a hostname and explicit TCP port (default 1433), database, user and password. Supported authentication modes are SQL authentication and explicit Windows domain credentials through NTLM.

Automatic Windows integrated sign-in, Entra sign-in and named-instance discovery are not implemented. For a named instance, supply its actual TCP port. TLS certificate verification is the default; trusting the server certificate is an explicit development option.

New connections suggest the dedicated username `dbtuna`. Ask the DBA for access only to the intended database, SHOWPLAN in each referenced database and the target-object permissions required to compile the selected SQL (normally SELECT for reads). Estimated INSERT needs statement permissions even without execution. Grant INSERT and any necessary trigger/dependency permissions only when confirmed writes are intended. `sa` and sysadmin membership are not required. Explicitly chosen administrator profiles remain supported.

## SQL and multiple queries

Estimated plans support SELECT, INSERT, WITH queries and DECLARE setup in the same query batch. Independent semicolon-delimited queries are compiled separately; supported DECLARE batches stay together to preserve variable context. A standalone GO line, including a trailing comment, separates batches. GO repeat counts and SQLCMD controls are rejected.

Each returned statement plan appears in its own numbered visualizer section, including repeated identical statements. Imports of multi-statement `.sqlplan` files use the same separation. Limits apply to both input batches and returned statement plans; at most 20 query sections are supported.

SET, EXEC/EXECUTE, DDL, UPDATE, DELETE, dynamic execution and external-access constructs are outside the supported query subset. Scripts that create temporary tables are not executed to prepare a plan.

## Estimated collection

A dedicated connection sends these as separate batches:

```sql
SET SHOWPLAN_XML ON;
-- Selected, validated T-SQL batch
SET SHOWPLAN_XML OFF;
```

Submitted query statements are compiled for estimates, not executed. The login needs appropriate statement permissions and SHOWPLAN permission in referenced databases. Connection timeout is 5 seconds; request timeout is 10 seconds. Cleanup closes the connection even after failure, and collection never retries by executing ordinary SQL.

## Run Query: general scripts

The editor **DBTuna: Run Query** command executes selected T-SQL or the whole document directly. It accepts setup, DDL, CREATE OR ALTER FUNCTION/PROCEDURE, control flow, UPDATE/DELETE and procedure calls. Preserve module bodies and variable scope within each batch; a standalone GO line separates batches. Up to 20 GO batches run in order on one dedicated connection, so temporary tables and session settings can carry across GO boundaries. SQLCMD commands and GO repetition counts remain unsupported.

Each returned result set receives its own native Result tab, even when several SELECTs run in the same GO batch. Batches that return no datasets still have a completion/status tab. With collectLiveStatistics enabled (off by default), DBTuna attempts STATISTICS XML when SHOWPLAN permission is available and displays parseable runtime plans. A completed batch with no usable plan remains successful; constant-only SELECTs, DDL and module creation need not produce a graph. Instrumentation is optional and user SQL is never retried to obtain a plan. Cross-database permissions and explicit instrumentation changes in the script can affect collection.

The first server error or cancellation stops later batches. Earlier effects can remain committed; transaction statements in the script control transaction scope, and closing the dedicated connection rolls back any remaining uncommitted transaction. There is no shared session with a later Run Query invocation. Review the selected SQL and active connection: this command now executes script writes directly without an extra confirmation popup.

Explain Query still follows the query-only estimate path above. The plan viewer's inline Run action retains the restrictions below; it does not replay a whole script or create a binding from a script-produced plan.

## Plan-viewer actual collection

After a live estimate, an explicit Run Query invocation or the plan viewer’s inline-confirmed Run action enables STATISTICS XML on a dedicated connection. The host drains the full result stream for runtime counters, retains a bounded dataset preview in Query Results, and collects actual Showplan documents with a 30-second request timeout. There is no additional host confirmation popup.

Each execution runs a supported SELECT or INSERT. The editor Run Query command can run up to 20 statements sequentially, with a result tab and actual plan per statement. A failure or cancellation stops the batch and preserves finished results; remaining statements are marked skipped. Earlier successful INSERTs remain committed. Statements use dedicated connections, not a shared transaction/session. SELECT INTO is rejected. Needed leading, semicolon-terminated, single-variable DECLARE statements with literal initializers can be reused; unsupported setup disables Run. Earlier queries are never replayed. INSERT uses SQL Server's autocommit behavior and may fire triggers. SQL can commit even if plan identification or parsing subsequently fails.

When several actual plans are returned, the connector identifies the selected statement rather than combining unrelated statement or trigger plans. An ambiguous result produces an outcome warning instead of an automatic retry.

## Metrics and offline files

Import `.sqlplan` or `.xml` through **DBTuna: Import Execution Plan**. UTF-8 and SSMS UTF-16 files are supported. XML numeric character references in query previews are decoded exactly once; literal SQL that merely resembles an entity is preserved.

Total cost means estimated subtree cost. CPU and I/O estimates retain native optimizer units. Actual rows and executions are summed across worker threads; CPU time sums thread CPU; elapsed time is explicitly the maximum thread elapsed value. These are distinct from PostgreSQL per-loop timing. Original runtime counters and unknown attributes remain available.

Showplan XML is parsed once before statement normalization. The document-wide operator limit cannot be bypassed by splitting it into multiple statements. XML DTD/entity declarations are rejected.

An old connection-schema migration clears legacy profiles and their associated secrets once. Typed profiles persist normally afterward. See [verification](verification.md) for the isolated live-test setup.

## Disposable live tests

Run `npm run test:sqlserver:docker` with Docker running. The framework starts a pinned SQL Server 2022 Developer image on `127.0.0.1:55440`, generates a test-only sa password, creates `dbtuna_integration`, runs the live suite and removes the container/database afterward. Images stay cached; saved DBTuna profiles are never used. `npm run test:databases` includes this with PostgreSQL and Oracle; `npm run verify -- --databases` also runs the standard checks.

The shared lifecycle helper verifies ownership before cleanup and cleans up after suite/startup failures. Live coverage includes estimates that do not execute writes, actual SELECT/INSERT, independent queries, large result rowsets, failed INSERTs, mixed skipped/failed statements, and cancellation of a genuinely blocked INSERT with server-request cleanup. SQL Server can return a statement without graphical operators for constant-only SQL such as SELECT 1; the parser reports this explicitly rather than inventing a graph.
