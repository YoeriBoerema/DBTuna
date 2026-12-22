# PostgreSQL support

[Documentation](README.md) · [Getting started](getting-started.md)

PostgreSQL 14 and later are the compatibility target. Live integration has been verified against PostgreSQL 18.4; versions 14-17 have not been verified in this environment.

## Supported SQL

Estimated plans support common SELECT, VALUES, UNION, INSERT and WITH forms ending in SELECT or INSERT. INSERT sources may use SELECT or VALUES; supported RETURNING and ON CONFLICT forms are accepted. Only the main statement may INSERT.

The parser rejects standalone UPDATE/DELETE, data-modifying CTEs, SELECT INTO, locking SELECTs, DDL and unsupported statement types. Some valid PostgreSQL syntax is outside `pgsql-ast-parser` support; dollar-quoted expressions and INSERT DEFAULT VALUES can be rejected. Validation fails before collection when a statement cannot be classified.

Selections are authoritative; with no selection, the whole file is used. Up to 20 semicolon-delimited statements are processed sequentially, each with its own connection and transaction. An earlier INSERT estimate does not populate data for subsequent plans. Invalid statements appear as individual errors; ambiguous or unfinished lexical input stops splitting before any request.

## Estimated plans

The host uses a fresh connection and separate protocol statements for:

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10000ms';
SHOW server_version;
EXPLAIN (FORMAT JSON, VERBOSE TRUE, COSTS TRUE) <validated statement>;
ROLLBACK;
```

This path does not enable ANALYZE or execute the statement to collect results. PostgreSQL planning can still evaluate functions, so use a least-privilege role. Connection establishment is limited to 5 seconds and the client query timeout is 12 seconds. Cancellation closes the client.

## Actual plans

An explicit Run Query invocation or the plan viewer’s inline-confirmed Run action uses EXPLAIN ANALYZE with BUFFERS, JSON, VERBOSE and COSTS in an explicit transaction. It sets a 30-second statement timeout and 5-second lock timeout, commits on success and attempts rollback on failure. The client timeout is 35 seconds.

Run Query supports up to 20 statements sequentially, with per-statement result tabs and actual plans. Statements use dedicated connections rather than a shared transaction/session. Stop on the first failure or cancellation, retain finished results, and mark the remaining statements as skipped. Successful earlier INSERTs remain committed.

For SELECT and INSERT RETURNING, Parse/Describe obtains column metadata without execution. A generated transaction-local temporary table captures the statement once under EXPLAIN ANALYZE; a bounded text preview and row count are read before COMMIT drops the table. Generated column identifiers preserve duplicate output headers. Plain INSERT without RETURNING executes under EXPLAIN ANALYZE without a dataset. This result capture requires **TEMP privilege** on the database; its plan timings include materialization and can differ from a standalone SELECT. Preview limits and data handling are described in [Query Results](getting-started.md#run-a-query-and-view-results).

Successful INSERTs persist. A disconnect, cancellation or plan-processing failure does not guarantee that data remains unchanged. See [actual execution](getting-started.md#collect-an-actual-plan).

Actual Rows and timing metrics are per loop. Loops remain explicit; costs remain estimates. Native attributes retain buffers, warnings and other available details. Client elapsed time includes connection/network overhead and is distinct from operator timing.

## Native mapping and connections

Use a dedicated role such as `dbtuna`, which is the new-connection username suggestion. Ask the DBA for CONNECT on the chosen database, USAGE on required schemas and only the target-object privileges needed by the SQL (normally SELECT for read estimates). Estimated INSERT requires appropriate INSERT privileges even though EXPLAIN does not write rows. Confirmed INSERT also needs any required sequence privileges; ON CONFLICT or RETURNING can need additional target privileges. Grant write access only when actual writes are intended. Administrator/superuser access is not required. SELECT functions can still have side effects according to their permissions.

Mappings cover scans, index/bitmap access, joins, hashing, sorting, aggregation, limits, materialization, parallel gathers and append operators. Unknown operators use OTHER and preserve their native name and attributes. ModifyTable INSERT operations display an Insert label while retaining their native type.

Connections use username/password and either verified TLS or disabled TLS for local development. TLS uses Node's certificate trust store. Custom CA/client-certificate selection and connection pooling are not implemented.

See [verification](verification.md) for live SELECT, join, estimated INSERT and actual INSERT checks.

## Disposable Docker integration

Run `npm run test:postgres:docker` with Docker running. It provisions a pinned PostgreSQL 18.4 image on `127.0.0.1:55439`, generates a test-only password, waits for TCP readiness, runs estimated/actual SELECT and INSERT checks, and removes the owned container and data volume afterward. `npm run test:databases` runs all three database containers sequentially; `npm run verify -- --databases` adds full verification. No saved DBTuna connections are read. The embedded PostgreSQL runner has been removed.

## General editor scripts

Run Query automatically uses the general-script path when the document/selection contains setup, DDL, transaction control, procedural definitions or other statements outside the query-only subset. Dollar-quoted function/DO bodies remain intact; semicolons outside quoted bodies separate up to 20 statements. The entire script runs on one dedicated connection, so temporary objects and session settings can carry across statements. psql backslash commands and COPY FROM STDIN are not supported.

Statements execute directly once, streaming bounded result previews. Normal PostgreSQL transaction semantics apply: statements outside an explicit transaction autocommit; BEGIN/COMMIT/ROLLBACK are respected, and closing the session rolls back any remaining open transaction. The first failure/cancellation stops later statements; previously committed work remains committed.

When optional live statistics are enabled, other eligible statements after successful execution may provide a clearly labelled **estimated** plan in a separate read-only diagnostic transaction, only when no script-owned transaction is open. It does not rerun the statement under EXPLAIN ANALYZE. Optional diagnostic failures do not fail successful SQL. Planning itself can evaluate functions; estimates are not a permission sandbox. Ordinary editor execution is independent of Explain and does not require TEMP privilege. When dbtuna.collectLiveStatistics is enabled, eligible SELECT/INSERT RETURNING statements outside explicit transactions can collect actual plans via one-time TEMP materialization; TEMP privilege is checked before instrumentation. General scripts do not require TEMP privilege merely to return results. The PostgreSQL editor script session uses a roughly 65 MiB wire-response budget, including diagnostics; a large script/result can exceed it even though previews are bounded.
