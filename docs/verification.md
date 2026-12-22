# Verification

[Documentation](README.md) · [Development](development.md)

## 0.10.2 inline export verification

The full release verification passed formatting, TypeScript, lint, all 200 unit tests, all 12 browser suites and isolated VS Code 1.101.0 activation/reopen checks. Result-grid checks exercised All and Selection exports through the inline CSV chooser, selection availability, changing scope without exporting, and Escape dismissal. The pnpm audit reported zero known vulnerabilities at verification time. Database execution paths are unchanged and live database suites were not rerun for this UI patch.

## 0.10.1 selection/toolbar verification

The release checks passed formatting, TypeScript, lint, all 200 unit tests, all 12 browser suites and isolated VS Code 1.101.0 activation/reopen checks. Selection contrast checks covered light, dark and forced-color modes. Grid browser checks exercised header-only copying/export, extending selections into filtered/sorted data, and existing paging, selection, inspection and export controls. Host tests verified header-only CSV, selected row/column order, omitted headers and rejection of invalid or duplicate export indices. The pnpm audit reported zero known vulnerabilities at verification time.

This patch changes result presentation and retained-data selection export; database collection paths are unchanged. Live database suites were not rerun for 0.10.1; the 0.10.0 evidence remains below.

## 0.10.0 execution/grid verification — 22 December 2026

200 unit tests passed, including independent execution/configuration, stale request isolation, one-result-set-per-native-tab routing, asynchronous run reset, retained-data cleanup, exact integer/decimal sorting, clipboard/export formatting, cache limits and paging. The full formatting/type/lint/build/browser/VS Code verification passed; the added decimal/cleanup regression and final metadata changes also passed focused checks and the complete unit suite.

All 12 browser suites passed. Result-grid checks cover virtualized rendering for 5,000 retained rows, loading another page, sort/filter/search, keyboard selection/copy, column resizing, full retained-value inspection, JSON/CSV export requests, duplicate headers, NULL/empty strings and stale page rejection. Native VS Code 1.101.0 smoke checks repeatedly opened/closed Result 1–3, verified background plan placement, and confirmed retained plans reopen after close in the same editor group without affecting sibling viewers.

All 16 live PostgreSQL 18.4, SQL Server 2022 and Oracle Free integration checks passed on fresh disposable localhost instances. Expanded helpers verified 2,505 retained rows with statistics off, cached paging, full retained values, and actual runtime plans with statistics on when permitted. Oracle bounded CLOB reading and implicit cursor handling passed; PostgreSQL script tests preserved explicit rollback and a sequence counter confirmed no replay. Owned test resources were removed; the managed deployment was untouched.

Browsing pages are served from post-execution session memory, not a live database cursor. Retention and transport limits remain explicit. This does not establish persistent-session/manual-commit toolbar behavior, editable-grid support or compatibility with additional server versions. See [getting started](getting-started.md#run-a-query-and-view-results) for the current workflow and limits.

## 0.9.1 batch execution verification — 22 December 2026

The full verification run passed formatting, TypeScript, lint, 188 unit tests, all 12 browser suites and isolated VS Code 1.101.0 activation. An additional host-side results-view regression passed separately, covering retained tabs, plan/cancel routing, Clear guards and retired request handling.

Browser checks cover selecting successful, failed and skipped result tabs, preserving earlier datasets, and routing Show execution plan to the matching request. Coordinator tests cover sequential order, stopping after failure/cancellation, rejecting concurrent batches and cancellation during planning.

A live batch on a fresh disposable PostgreSQL instance verified that an INSERT commits, a following SELECT sees its row, a runtime error stops the final INSERT, and result events retain statement/plan identities. The owned container was removed afterward. This batch orchestration check used a test-provided planned batch; it was not a full SQL-editor-to-database UI test. All three live engine suites passed for 0.9.0; the new batch orchestration was not rerun live against SQL Server or Oracle. The 0.9.1 VSIX was built, archive-verified and installed locally; it is not yet a published release.

## 0.9.0 release verification — 21 December 2026

187 unit tests, all 12 browser suites, formatting, TypeScript, lint, builds and isolated VS Code 1.101.0 activation passed. All 15 live integration checks passed against fresh disposable PostgreSQL 18.4, SQL Server 2022 and Oracle Free 23.26.3 instances, using alternate localhost ports while the managed test deployment remained running. The Oracle permission-error expectation was updated to check its raw database error. Owned test containers were removed afterward.

The pnpm audit reported zero known vulnerabilities at verification time. The published VSIX and GitHub asset digest were verified, and v0.9.0 was pushed to main and tagged. The release includes bounded query results, background plan tabs, connection activation, managed test-database controls, automatic fresh-deployment seeding and raw database errors. Later source changes are listed in the [changelog](../CHANGELOG.md).

## Historical verification

The dated sections below record earlier releases; their test totals and behavior are not current-source claims. Current execution and error handling are described in [security](security.md) and [getting started](getting-started.md).

## 0.8.4 dependency security verification — 21 December 2026

- Frozen pnpm install and full dependency audit passed: zero known vulnerabilities.
- Formatting, TypeScript, lint, all 177 unit tests, builds and all eleven headless Edge browser suites passed.
- All 15 live integration tests passed against fresh disposable PostgreSQL 18.4, SQL Server 2022 and Oracle Free 23.26.3 instances. Owned containers and volumes were removed afterward.
- The minimum supported VS Code 1.101.0 (Node.js 22) passed extension activation, registered commands, sample-panel, SQL-editor and connection-wizard smoke tests in an isolated profile.
- Packaging verified the VSIX archive, manifest, current runtime bundle hashes and required license notices.

The upgraded SQL Server driver requires Node.js 22. VS Code 1.101 is the first stable release with that extension-host runtime: [VS Code release notes](https://code.visualstudio.com/updates/v1_101). The manifest, API types and default activation test now use that minimum. Historical verification below used the older supported minimum at the time.

VSCE 4 removes the previous css-what and glob dependency chains. Scoped pnpm overrides retain fixed minimatch 11.0.10 for consumers still requesting v10, cross-spawn 7.1.1 and semver 7.8.6. Existing MSAL remediation remains in place. Linting, packaging and activation checks exercise the affected consumers. Audit findings can change after release; reproduce with `pnpm install --frozen-lockfile`, `pnpm audit`, `pnpm run verify -- --databases --vscode` and `pnpm run package`.

Live NTLM, verified SQL Server TLS and other database/server versions remain outside these disposable integration suites. Dependency audit success does not establish that the application is free of vulnerabilities.

## 0.8.1 security release verification — 29 October 2026

All 150 unit tests, all eleven headless Edge browser suites, formatting, TypeScript, lint and builds passed. Live disposable PostgreSQL 18.4, SQL Server 2022 and Oracle Free integration suites passed. The isolated VS Code 1.96.4 host test passed, including new-connection defaults for all three engines. The refreshed dependency audit reports zero known vulnerabilities. See the [security remediation verification](security-review/RELEASE-VERIFICATION.md) for evidence, reproduction details and remaining limits.

## 0.8.0 release verification — 24 October 2026

- Formatting, TypeScript and ESLint passed.
- All 133 unit tests passed, including database-wide metadata aggregation, cross-schema/composite keys, measured schema separation, column anchors, obstacle-aware routing and cancellation.
- All ten headless Edge browser suites passed, including database diagram drag/reroute behavior, matching colors/arrowheads, redundant schema line patterns, deuteranopia simulation and reference light/dark contrast checks.
- Packaging verifies the manifest and archived runtime bundle hashes, including the relationship viewer JavaScript and CSS.
- The isolated VS Code activation test could not start because the installed VS Code reports an update mutex is held. This is an environment block, not a passing host test.
- Live database integration tests were not rerun for this release; catalog permissions and engine/version differences still require live validation.

Earlier database and host verification is recorded below.

Verification recorded **23 October 2026** for **0.7.1** Source version: [build information](build-info.md). Results describe this development environment, not a guarantee across every database/version.

## Release checks

| Check                             | Result and scope                                                                                                                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit tests                        | 120 passed, including Oracle lexical boundaries, adapters, analysis, collector protocol, commit/rollback, cancellation, LOB cleanup and bundled Thin driver transport |
| Formatting, TypeScript and ESLint | Passed                                                                                                                                                                |
| Host and webview                  | Built successfully; Oracle driver and notices are bundled                                                                                                             |
| Browser suites                    | All nine passed in isolated headless Edge, including Oracle query sections, inline execution confirmation, actual/estimated switching and finding navigation          |
| PostgreSQL integration            | Passed on disposable Docker PostgreSQL 18.4, including unchanged estimate row counts, SELECT/INSERT actual plans, committed INSERT, rollback and cancellation         |
| VS Code activation                | Passed in isolated VS Code 1.96.4; commands, sample panel and SQL editor                                                                                              |
| VSIX                              | Manifest, archived runtime hashes and Oracle license/notice entries verified before upload                                                                            |
| Live Oracle                       | Post-release Docker run: all seven checks passed on Oracle Free 23.26.3.0.0; see below                                                                                |
| Live SQL Server                   | Post-release disposable Docker suite passed on SQL Server 2022, build 16.0.4275.2                                                                                     |
| Live OpenAI                       | Not run; mock transport coverage remains                                                                                                                              |

Oracle Free 23.26.3 runtime behavior and restricted-grant paths are now live-tested. Oracle 19c, TCPS/wallets and RAC/PDB edge cases still require verification. See [Oracle setup and Docker integration](oracle-support.md).

## Reproduce

From the repository root with Node.js 22 or later:

```sh
npm install
npx playwright install chromium
npm run verify
npm run verify -- --postgres --vscode
npm run package
```

The second verify command repeats the main checks and adds integration; use one or the other depending on the desired coverage. `DBTUNA_BROWSER` selects an installed Chromium-family executable. `VSCODE_EXECUTABLE` selects an existing compatible VS Code executable; otherwise the test runner uses its usual executable setup.

Normal browser verification writes only ignored work files. After building, `npm run screenshots` explicitly regenerates tracked screenshots. The shared harness is in [test/helpers](../test/helpers), and the verification entry point is [test/verify.mjs](../test/verify.mjs).

## Isolated database tests

`npm run test:postgres:docker` creates and removes a PostgreSQL 18.4 container and fresh database on localhost port 55439 with generated credentials. It does not use saved extension connections or host data mounts. All three engines now use the same Docker lifecycle helper; the former embedded runner has been removed.

For SQL Server, provision a disposable instance at `127.0.0.1:55440` with database `dbtuna_integration`, set `DBTUNA_SQLSERVER_TEST=1` and `DBTUNA_SQLSERVER_TEST_PASSWORD`, then run:

```sh
node --import tsx --test test/integration/sqlserver.test.ts
```

This opt-in test creates/drops a uniquely named table and verifies estimated and actual SELECT/INSERT behavior. It performs writes. See [development](development.md#database-integration) for PowerShell setup.

## Remaining gaps

- PostgreSQL 14-17 compatibility is a target, not verified here.
- SQL Server 2022 username/password, development TLS and actual execution are live-tested; NTLM, certificate verification and other server versions remain unverified.
- OpenAI account/model compatibility and live API responses were not tested with a real key.
- Connection/setup dialogs, all real VS Code themes, assistive technologies and a full manual editor-to-database walkthrough need further coverage.
- Native SQL parser support is intentionally narrower than each database's full grammar.
- Browser timing observations are smoke checks, not performance guarantees.

Older checkpoints are in the [verification history](archive/verification-history.md). They preserve historical counts and behavior and should not be used as current instructions.

Refactor regressions also cover snapshot identity across serialization and execution-availability changes, explicit confirmation/display transitions, connector classification, all conversion warnings with provenance, per-rule applicability reasons and version-derived artifact naming. Tests are grouped by behavior and share native fixture builders. The PostgreSQL integration expectation for an unsupported DELETE was refreshed from Failed to Skipped to match the existing tolerant Explain behavior.

## Post-release Oracle live verification

With Docker available, the isolated Oracle Free **23.26.3.0.0** suite passed all seven checks. It verifies estimates do not execute INSERT, actual SELECT/INSERT and concurrent cursor collection, 2,051 rows fetched over multiple chunks, sorts/joins/CTEs/alternative quotes, LOB closure, failed INSERT without commit, rolled-back diagnostic rows, mixed batches, in-flight INSERT cancellation with released locks, and missing cursor privileges before business execution while estimates still work.

`npm run test:oracle:docker` provisions and removes the dedicated localhost test container automatically. Its database/image settings and grants are in `test/integration/oracle-docker.mjs`. The image digest is pinned. Generated passwords stay in process/container memory and are not logged or saved in profiles. An additional unit regression uses the captured real Oracle plan, bringing the unit total to 117.

## Disposable multi-engine framework

`npm run test:databases` now runs PostgreSQL, SQL Server and Oracle sequentially. The complete command passed with PostgreSQL 18.4, SQL Server 2022 **16.0.4275.2** and Oracle Free **23.26.3.0.0**. SQL Server and Oracle each passed seven live checks. Containers/databases were removed after the run.

SQL Server coverage includes estimates without INSERT execution, actual SELECT/committed INSERT, three independent query sections, 2,050 result rows discarded while collecting counters, failed INSERT, mixed setup/errors, explicit operator-free constant-query handling and cancellation of a blocked INSERT confirmed through server request state. It uses only a fresh test database and generated sa credentials.

Three unit regressions verify Docker lifecycle isolation, cleanup after suite/startup/readiness failures, ownership guards and pinned images. The unit total is now 120. See [development](development.md#database-integration) for standalone commands and `npm run verify -- --databases` integration. Ordinary verification keeps Docker opt-in.

## Uniform Docker database runners

PostgreSQL has also moved to Docker. `npm run test:postgres:docker`, `npm run verify -- --postgres` and `npm run test:databases` all use its pinned PostgreSQL 18.4 image. The all-Docker aggregate passed on PostgreSQL 18.4, SQL Server 16.0.4275.2 and Oracle Free 23.26.3.0.0, creating/testing/removing three containers sequentially. All 120 unit tests and the build also passed after removing the embedded dependency. PostgreSQL requires the same explicit opt-in and generated password pattern as the other engines, and normal tests leave captured fixtures unchanged. The embedded runner, platform binaries and embedded-postgres dependency are no longer required.
