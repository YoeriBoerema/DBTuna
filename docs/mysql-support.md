# MySQL support

DBTuna supports MySQL 8.4 LTS. The live integration suite uses MySQL 8.4.8 on Linux x86-64 with mysql2 3.25.0. MySQL 8.0 and MariaDB are outside the tested support matrix.

## Connect

Add a connection, choose MySQL, and enter the host, port (default 3306), database and username. Choose verified TLS for remote connections. The server certificate must be trusted by the extension host and match the host name. Disable TLS only for local development. Passwords are stored in VS Code SecretStorage.

The Explorer lists visible databases as schemas. Tables expose columns, primary and foreign keys, unique constraints and indexes. Relationship diagrams include composite, self-referencing and cross-database foreign keys visible to the account.

## Run SQL

Run Query executes statements in source order on one dedicated connection. Variables, temporary tables, USE, SET and explicit transactions share that session. DDL can implicitly commit in MySQL. A failure stops subsequent statements and earlier changes may already be committed. Check the database before retrying an interrupted write.

Use DELIMITER ;, $$ or // on its own line to define stored programs. Delimiters are removed before submission. SQL mode changes are read back for subsequent parsing. MySQL client commands such as source and backslash commands are unsupported. Scripts are limited to 20 statements and 1 MiB.

Each result set opens a native Results tab, including sets returned by CALL. Results are read-only and retained in bounded session memory. Browse, sort, filter, inspect and export retained rows without rerunning SQL. CSV and JSON exports are explicit saves. Result limits may truncate previews or retained values.

## Plans

Explain Query collects EXPLAIN FORMAT=JSON estimates. With Collect Live Statistics enabled, Run Query also attempts estimates for eligible statements outside script-owned transactions. Diagnostics can be unavailable and never cause a successful statement to fail.

MySQL EXPLAIN ANALYZE executes SQL and returns diagnostic TREE output. DBTuna does not run it or replay business SQL to collect plans. The plan viewer disables actual-plan execution for MySQL. Run SQL from the editor.

## Testing

Run `pnpm run test:mysql:docker` for the owned disposable integration suite. Run `pnpm run test:mysql:vscode` for the isolated VS Code host test. Use `DBTUNA_TEST_PORT_OFFSET` to shift all test ports, and keep the same value throughout a managed deployment.

`pnpm run test:databases:up` provisions all four engines and seeds the shared sample. Default MySQL port is 55442 on localhost. Starting an existing valid three-engine deployment adds MySQL while preserving the existing databases. The VS Code Start Test Databases action uses the same behavior. If seeding fails, retry Start or run `pnpm run test:databases:seed`. Use `pnpm run test:databases:down` to remove this checkout's owned resources.
