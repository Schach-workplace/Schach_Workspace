# Batch 4 integration report: T048 on c2/batch4-integrate

> **Renumbered (81afcfdb):** T048's migration 93 below is now **89**, and T050's 94 is now **90**. The numbers in the sections below are the historical ones from the first integration run.

Branch `c2/batch4-integrate`, from connect-2.0 at `b00cb13c`. Nothing was pushed or rebased, and no other branch was touched.

| Commit | Content |
|---|---|
| `7b176e93` | Merge of c2/t048 (`0f6d284..e3cc96c6`), migration 88 renumbered to 93 |
| next commit on the branch | T048 evidence doc only: batch 4 results |

All test results below are from `7b176e93`. The commit after it changes one markdown file.

## Migration 93

- `93_connect_shared_boards.{up,down}.sql` in `backend/migrations` and `encore/api/migrations`, byte-identical (`cmp`).
- Renamed or updated: `TestMigration93MirrorsAndCoversModels` (name, paths, messages), the `server.go` comment, and the evidence doc. Historical results in that doc say "then numbered 88".
- It only creates tables and indexes on them. It has no NOT VALID constraint and no concurrent index, so `online.go` needs no entry. `TestEveryNotValidConstraintIsRegisteredOnline` passes.

## Conflicts (both sides kept)

- `revocation_matrix_test.go`: the T028/T036 and T048 `allowed[...]` blocks.
- `server.go`: the second AutoMigrate block got its own `return err }` back.
- `scopeReset.cases.ts`: imports, seeded stores and the "never survive" list. `call_devices` stays out of that list, as on the base.
- `scopeStores.ts`: the order is `meeting_drafts`, `call_devices`, `channel_files`, `boards` in both the array and the registrations.

`conversations.go`, `Connect.tsx` and `mobile/src/client.ts` merged automatically; `go vet` and both `tsc` runs are clean. The T002 addendum still reads "confirmed by the product owner, 2026-12-17".

## T048 media code against T047

Checked by reading the code; no change was needed. T047's `media*.go` files are the same on the base as at T048's merge base.

- **Filter:** every generic media route reaches the row through `eligibleCommunicationMedia`, directly or through `s.media` / `ownMedia`: download, preview, parts, status, complete, abort, message attachment and conversion. Board exports are refused on all of them.
- **Direct readers of `communication_media`:** search and the conversation-list preview select by message id, and exports have none.
- **Deletion:** the row is purged and the export row deleted in one commit, then `discardMediaBytes` removes the bytes. If that fails, the purged row remains and the reconcile pass removes the bytes.
- **Side effect:** once an export is deleted, its purged row is no longer recognised as an export. From reading the code, its creator can then see that purged row through the upload status route. The bytes are not served. I did not test this.

## Tests (all through heavy.sh)

Logs: `D:/Schach_C2/tmp/batch4/`.

| Run | Result | Log |
|---|---|---|
| `go vet ./...`, `go test -short ./...` (SQLite) | vet clean; only `TestIntelligenceVoiceBoundsAndCleanup` fails (known, ffmpeg) | `short.txt` |
| T048, migration 93 and NOT VALID tests (SQLite) | ok | `focus1.txt` |
| `TestRevocationMatrix`, not short, SQLite | PASS, 189 s | `matrix_sqlite.txt` |
| `TestRevocationMatrix`, not short, PostgreSQL 18 | PASS, 640 s | `pg_matrix.txt` |
| T048 tests and the numbered-migration tests (70, 80, 81, 82, 83, 93), PostgreSQL 18 | 20 passed, 198 s | `pg_t048.txt` |
| 1–83, then 93 up, down, up with `psql`, PostgreSQL 18 | 4 tables and 12 indexes; 0 and 0; 4 and 12 | `pg_mig.txt` |
| Web `tsc` and full vitest | clean; 162 files, 1,173 tests passed | `frontend.txt` |
| Mobile `tsc` and full vitest | clean; 141 files, 1,267 tests passed | `mobile.txt` |

The vitest runs include the scope-reset cases.

**Throwaway copy renumbered to 84** (PostgreSQL 18, `pg_copy84.txt`): `TestNativeVersionedUpgradeRunner`, `TestMigration84MirrorsAndCoversModels`, and the `migrations`, `cmd/migrate` and `cmd/migration-rehearsal` packages all pass. I did not run the runner test or those three packages on PostgreSQL with the committed numbering, because the runner refuses the 83→93 gap. The copy was deleted.

The PostgreSQL container was removed with its volume.

## Concerns

1. Until 84–92 are merged, the native runner refuses this branch, so it cannot be deployed alone. Rerun `TestNativeVersionedUpgradeRunner` on PostgreSQL with the real numbering once batches 2 and 3 and T033 are in.
2. Batches 2 and 3 are not on this base. Expect the same conflict spots again (matrix allowances, AutoMigrate blocks, scope stores), and rerun the matrix on the combined tree.
3. T048's lab items are still pending: real devices, S3, ClamAV and polling cost.
