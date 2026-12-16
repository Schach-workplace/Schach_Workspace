# T055: migration, restore and rollback rehearsal (evidence)

**Task:** [T055](../milestones/M8.md#t055).

**Scope:**

- QA: [QA-055-01](../qa/M8.md#qa-055-01) and [QA-055-02](../qa/M8.md#qa-055-02).
- E2E: [E028](../e2e/M8.md#e028), server-side parts only.

**Runbook:** [MIGRATION_RESTORE_ROLLBACK.md](../runbooks/MIGRATION_RESTORE_ROLLBACK.md).

> **Evidence class: LOCAL.** The rehearsal ran for real, on a developer machine, against our own `postgres:18` Docker container, with synthetic data and the file object store. It is not production-like. Scale, real S3, mixed signed clients and sign-off are **Pending lab** (see the last section). Nobody has signed off.

## Design

`backend/cmd/migration-rehearsal` is one Go command. `scripts/connect2/migration-rehearsal.sh` runs it:

1. The script starts its own `postgres:18` container on its own network, with a random password that is never printed.
2. It builds the command statically in `golang:1.26`.
3. It runs the command **inside the `postgres:18` image**, so `pg_dump` and `pg_restore` match the server's major version (18.7).
4. It removes the container and network on exit.

The command is generic over the migrations it embeds. It reads `migrations.Scripts()`, which now embeds the up and down files, and its head is whatever is merged. The controller can re-run it after 81–94 land with no changes.

| # | Phase | What it does |
|---|---|---|
| 0 | Pre-check | Compares the embedded tree with `encore/api/migrations` byte for byte. Checks contiguity and up/down pairs. Checks that the online registry stays within head. Checks that **every `NOT VALID` constraint is registered** in `OnlineConstraints`. Classifies every down file statically. |
| 1 | Seed | Builds the schema to head, then seeds three sources: `SeedDemo` (work lineage: tasks, projects, expenses), `GenerateConnectFixtures` (multi-company Connect tenants and a member shared across companies), and media objects with their rows. It then **lowers to the exact baseline** with the down files, measuring what each down destroys. The baseline is 65, the migration head of `main`, which production runs. |
| 2 | Backup | `pg_dump --format=custom`. Then an object root copy, with modification times kept. One upload lands *between* the dump and the copy, which models realistic skew. |
| 3 | Upgrade | Baseline to head in **one transaction**, as `cmd/migrate` does, then `ApplyOnline` (concurrent indexes, then `VALIDATE CONSTRAINT`). The search and thread backfills run three times: **interrupted** after one small batch, **resumed**, and **repeated** (the repeat must write nothing). |
| 4 | Verify | Invariants (below), plus a superset comparison with the baseline fingerprints, plus HTTP tenant probes through the real routes. |
| 5 | Refusal (QA-055-02) | A migration that creates a table, updates `companies` and then fails, and a rewritten applied migration. Both must be refused, and the schema, ledger and every row must stay exactly as they were. |
| 6 | Writes | One more company is written after the upgrade. These are the durable writes the restore will lose. |
| 7 | Rollback | Down files from head to `--rollback-to`, measuring each down's loss, then verify. Then **re-apply one version at a time**, timing each version, plus online steps and backfill, then verify. |
| 8 | Restore | `pg_restore` into a **fresh** database. Verify it is **exactly** the backup: same tables, row counts, key sets, content hashes and ledger. Restore the objects into an **isolated** root. Roll forward to head, then verify plus HTTP probes. |
| 9 | Reconcile | T047.04 `ReconcileMediaStore` on the restored database and root. 1) A dry run: every row's bytes verify, and the skew upload is a recent orphan. 2) A dry run with the clock past the 24 h safe age: the orphan is planned for move-aside. 3) An apply. 4) A final dry run: zero changes. |
| 10 | Recovery point | Live source against the restored head. Every row written after the backup that the restore lacks is counted, per table. |
| 11 | Output | `result.json`, machine-readable with every step's details, and `summary.md` with timings, RPO/RTO, down losses and the point-of-no-return table. Exit codes: 0 pass, 2 a check failed, 1 could not run. |

**Invariants** (`inspect.go`, schema-generic):

- **Fingerprints.** Every table gets a primary-key set and a content hash. For the superset checks, the content is restricted to the baseline columns.
- **Foreign keys.** Every FK is re-checked with an anti-join, whether or not it is validated.
- **CHECK constraints.** Every CHECK is re-evaluated against the rows (`NOT (expr)`).
- **Head state.** At head, no constraint may remain `NOT VALID`. No index may be invalid. Every registered online index must exist.
- **Tenant isolation.** Two SQL rules:
  - Every FK whose child and parent both carry `company_id`, but which does not include it, must not cross tenants.
  - Every `company_id` must name an existing company.

**Safety:**

- The command needs `ENVIRONMENT=test` or `development`.
- It creates and drops only `<prefix>_source_lab` and `<prefix>_restore_lab`, and refuses `prod` and `live` prefixes.
- It refuses a server that holds any other non-template database, unless `--allow-shared-server` is passed.
- A down statement the classifier does not recognise is listed as unclassified and counts as lossy.
- The fixture generator's lab-name guard also applies.
- `pg_dump` and `pg_restore` get the password through `PGPASSWORD`, not on their command lines, and the command never prints it. The fixture password is random per run.

## Access model

The rehearsal adds no API surface: no revocation-matrix column, scope store or realtime frame. Its isolation probes use the existing authorization:

- The owner of company 1 and a member of every company sign in through `POST /api/auth/login`.
- An outsider gets the **uniform 404** on another company's rooms, messages and media, including a foreign room or media named under the owner's own company.
- Positive control: the owner downloads their own media and gets 200, with bytes that match the row's SHA-256.
- A signed-out request gets 401.

## Matrix: local run, 2026-12-16, baseline 65 → head 80, rollback to 65

The committed copies are [`t055-local-rehearsal/result.json`](t055-local-rehearsal/result.json) and [`summary.md`](t055-local-rehearsal/summary.md). All **27 steps passed**. The run took 1 min 54 s. These figures are from the follow-up run on the final code.

| Check | Result |
|---|---|
| Encore mirror | identical, 160 files |
| Unregistered `NOT VALID` | 0 after the fix below. The first run found 3. |
| Dataset | demo seed + 3 companies × 8 users, 15 rooms, 180 messages, 27 thread replies, 12 media objects. Baseline snapshot: 119 tables, 1,961 rows. |
| Upgrade 65→80, one transaction | 0.51 s |
| Online | 5 indexes built concurrently; 7 constraints validated |
| Backfill restart | search 25 rows interrupted, 215 resumed, 0 on repeat, 0 pending. Threads: 2 interrupted, 10 resumed, 0 on repeat. |
| Invariants at head | 186 FKs, 253 CHECKs and 153 tenant rules re-checked: 0 violations |
| Baseline rows after upgrade, after rollback, after re-apply | 0 lost, 0 changed across 119 tables. Superset comparison. |
| HTTP isolation (upgraded, re-applied, restored) | 10/10 probes each time: cross-tenant 404, own rooms and own media 200, signed-out 401 |
| QA-055-02 refusal | failing migration refused (`division by zero`); rewritten migration refused ("checksum changed"); state exactly unchanged |
| Rollback 80→65, measured loss | 49 rows (78 thread tables), 480 column values (76, derived search data), 60 column values (70) |
| Re-apply per version | slowest: 73 (162 ms), 79 (152 ms), 78 (149 ms), 80 (118 ms) |
| Restore exact | 119 tables and 1,961 rows equal to the backup; ledger equal |
| Reconcile | 12 rows verified. 1 skew orphan left while recent, moved aside past the safe age. Final plan: 0 changes. |
| Backup | `pg_dump` 1.36 s, 382 KB; object copy 113 ms, 13 files |
| **RTO** (local) | **37.9 s**: `pg_restore` 25.4 s, verify 2.4 s, object restore 0.3 s, roll forward 1.6 s, reconcile 0.2 s, plus probes |
| **RPO window** (local) | 16.0 s from the end of the backup to the incident. **570 rows** written after the backup are absent from the restore, in 18 tables (the new company, its rooms and messages, the skew upload, sessions). |

The local RTO and RPO numbers only show that the measurement works. They are **not** evidence against the pilot targets (RPO ≤ 15 min, RTO ≤ 60 min).

## Findings

1. **Migrations 72 and 77 left three CHECK constraints `NOT VALID` forever.** These were:
   - `messages_format_check`;
   - `message_revisions_format_check`;
   - `communication_devices_push_provider_check`.

   Both migrations predate `OnlineConstraints`, and their files leave `VALIDATE` to an operator. The fix registers all three in `backend/migrations/online.go`, so `cmd/migrate` now validates them; every existing row satisfies them by construction. Two checks now refuse any future unregistered `NOT VALID` constraint: `TestEveryNotValidConstraintIsRegisteredOnline` and the rehearsal pre-check.
2. **Every down after the baseline is lossy.** All 15 of 66–80 drop tables or columns, or rewrite rows. Two are worth calling out:
   - The 75 down **fails open**: it drops room bans, invitations, `left_at` and `history_visibility`. It now refuses while any of that state exists, unless its transaction sets `schach.allow_lossy_down = 'on'`. Both trees carry the same file.
   - The 69 down hides lost media bytes.

   The runbook makes restore or roll-forward the production rollback, and states each point of no return.
3. **One bad constraint used to stop everything after it, with a misleading "re-run to resume".** `cmd/migrate` now names the constraint and table, says that re-running cannot fix it, still runs the other validations and the backfills, reports every failure and exits 1. The worker's startup warning makes the same distinction.
4. The older application binary does not check the schema version at start; only `cmd/migrate` does. This is why an app-only rollback onto the additive head schema is possible. It is not exercised here: **Pending lab**, which needs the `main` binary.

## Tests

| Command | Result |
|---|---|
| `go test ./migrations/` (PostgreSQL) | pass. Covers `TestApplyOnlineReportsViolationsAndValidatesTheRest`, `TestMigration75DownRefusesSecurityState`, `TestMigration75DownRunsWithoutSecurityState`, `TestNotValidScannerReadsEverySpelling`, `TestApplyFSThroughBaselineThenHead`, `TestApplyFSRefusesFailingAndRewrittenMigrations`, `TestScriptsEmbedUpAndDownPairs`, and `TestEveryNotValidConstraintIsRegisteredOnline` (red before the `online.go` fix, green after). |
| `go test ./cmd/migration-rehearsal/` (PostgreSQL) | pass: 13 tests (down classifier and its fail-closed rule, shared-server guard, set loading, mirror comparison, unregistered `NOT VALID`, verify clean and broken, snapshot comparison, measured rollback loss, summary) |
| `go test ./cmd/migrate/` (PostgreSQL) | pass: clean upgrade; a violated constraint is named, the later steps still run, exit 1 |
| `scripts/connect2/migration-rehearsal.sh` | exit 0, 27/27 steps |
| `go vet ./... && go test -short ./...` (SQLite) | all ok except the known unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |
| `TestRevocationMatrix` without `-short` | SQLite ok; PostgreSQL PASS (no surface added) |
| PostgreSQL migration, backfill and reconcile tests | PASS: `TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMessageFormatColumnIsConstrainedOnPostgres`, `TestMigration80MirrorsAndCoversModels`, search and thread backfills, `TestReconcileMediaStore*` |

## Pending lab

- Production-like scale: row counts, table sizes, and concurrent traffic during the online steps and the backfills. Run it with `--companies/--messages/--media`, or against a masked production-shaped snapshot.
- Production backup tooling (PITR/WAL archive, managed snapshots) and real S3 versioning and replication, in place of `pg_dump` and a file-root copy.
- E028 with old and new **signed** clients (web, iOS, Android) across the upgrade, rollback and restore, and a feature-flag rollback for one tenant. The flag service named in [04_DELIVERY_AND_GATES.md](../04_DELIVERY_AND_GATES.md) is not in the code at this base.
- An old-binary (`main`) smoke test against the upgraded schema.
- A rehearsal with the Encore-managed ledger (here only the mirror's byte identity is proven).
- RPO/RTO targets agreed, and **sign-off** by the release owner, SRE, backend reviewer and product owner: **pending**.
