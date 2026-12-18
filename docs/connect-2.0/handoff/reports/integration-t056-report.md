# Integration report: T056 staged rollout into the Connect 2.0 line

Date: 2026-12-17. Branch `c2/t056-integrate`: `c2/t056` (tip b1d12efc) merged with `connect-2.0-handoff` (no fast-forward). Not pushed, not merged into `connect-2.0-handoff`.

## Merge conflicts

| File | Resolution |
|---|---|
| `backend/platform/realtime_stream.go` | Both: T056's client capability on the connection and the handoff's `moderationRevision` (T039). The `beforeRegister` hook from T056 stays. |
| `backend/platform/server.go` | Both options (`CalendarProvider`, `Release`); the handoff's migrations 84–100 first, then T056's (now 102); the release monitor plus the guest limiter, reaction hub, automation and call join gate; `register` (the handoff's guest/member split) also fills T056's `routePatterns`; `releaseRoutes` plus the meeting route groups. Requests rejected for a guest credential happen inside the measured handler (4xx, not counted). |
| `backend/platform/revocation_matrix_test.go` | Both probe lists in `cross_tenant` (handoff's T048–T051 probes, then T056's capabilities probe). The `release_admin` column and its exclusion from `everySurface` stay. |

The product owner rule of 2026-12-17 (`releaseSeverity`: a kill needs findings from at least 2 companies; one company only freezes; `TestReleaseOneCompanyOnlyFreezes`) and the cohort filter of `releaseStuckRooms` are kept unchanged.

## Merge notes (REVIEW-MERGE-NOTES.md, "T056")

| Note | Resolution | Test |
|---|---|---|
| Regenerate the point-of-no-return table (stopped at 80) | `MIGRATION_RESTORE_ROLLBACK.md` section 6 regenerated with `migration-rehearsal --classify --from 66`, covering 66–102. The tool needs contiguous versions, so it ran on a scratch copy with 102 renamed to 101; the row was written back as 102 and 101 (T052) is a placeholder row to regenerate when T052 merges. The "kind of data lost" table now classifies 81–102, with a new row for compliance and release state (99 holds, 102 cohort). | Regenerated output compared line by line with the runbook block: identical apart from the 101 placeholder. |
| Huddle and meeting joins in `call_setup` | `connect_release_thresholds.json` (version 3): huddle start/join, meeting lobby join, member breakout token, guest call token and guest breakout token, next to call create, call token and meeting start. Guest routes have no company in the path, so the guest's company is noted when its credential is resolved (`noteRequestGuest` in `withMeetingGuestRead/Write`; the user key is `guest:<id>`, never a member id). | `TestReleaseCallSetupCoversHuddlesAndMeetings` (new); `TestReleaseThresholdsMatchT053Targets` checks every classified endpoint is a registered route, guest routes included. |
| "Not on this branch" rows | `CANARY_ROLLOUT.md` section 1 and `SUPPORT_MATRIX.md` (status line, known limitations, legal hold row): T033–T052 merged; T035 physical tests and T053's real-size load run still open; T054 and T057 need people. | Docs. |
| Silent degradation on the older realtime | New subsection in `CANARY_ROLLOUT.md` ("What the older realtime (v1) loses silently") and the v1 table in `SUPPORT_MATRIX.md` section 3: mobile huddle in an open, empty room; web "seen by" late; cross-device read state waits for the 15-second poll; no notice is shown. | Docs. |

## Migration renumbering 97 → 102

- `backend/migrations/102_connect_release_cohorts.{up,down}.sql` and the Encore mirror, byte-identical (`cmp`, and `TestMigration102MirrorsAndCoversModels`).
- The inline `REFERENCES companies(id)` of `connect_release_tenants` is now `connect_release_tenants_company_fkey` added NOT VALID at the end of the up file, registered in `OnlineConstraints` as version 102 (same convention as 98 and 99). Indexes are on the new, empty tables: no concurrent build needed. The down is unchanged (dropping the table drops the constraint).
- Test renamed to `TestMigration102MirrorsAndCoversModels` (the old name collided with T042's `TestMigration97MirrorsAndCoversModels`). New `TestMigration102DownUpOnPostgres`: down/up/down/up, the FK present and NOT VALID, fail closed with no cohort row, allow list works again, a tenant outside `companies` refused, VALIDATE succeeds.
- Comments in `connect_release.go`, `server.go`; renumbering note at the top of `T056_CANARY_GA.md`, its migration section updated. The historical `task-T056-report.md` is left as written.
- **Contiguity:** until T052's 101 lands, `./migrations` fails with exactly `noncontiguous migration version 102` (three tests). On a scratch copy with 102 renamed to 101 it passes.

## Registries

- Revocation matrix: no new T056 surface since the branch; the `release_admin` column covers the operator routes; the handoff's columns are unchanged.
- Realtime frame types (Go `realtimeV2FrameTypes`, TS `REALTIME_V2_FRAME_TYPES`), `scopeStores.ts`, broker kinds and the event schema version: T056 adds no frame, scope, broker kind or event kind, so nothing changed. The Go and TS frame lists were compared in order and agree.

## Defects found and fixed during integration

1. **Docs disagreed with the 2026-12-17 rule.** `CANARY_ROLLOUT.md` and `T056_CANARY_GA.md` still said one company with traffic was enough for "critical". Corrected: critical needs findings from 2 companies; one company only freezes.
2. **Guest joins could never count.** Observations without a company in the path were dropped, so guest call setups were invisible to the guard. Fixed as above.
3. **Web test** `store.test.tsx` (handoff, T015) expected the v2 stream URL to end at `/stream`; T056 adds `?client=web/<version> cap=<n>`. Assertion updated to require that query.
4. **Mobile tests** `AccountScreen`, `AttentionInbox`, `CalendarExportScreen` mock `react-native` without `Platform`; with the handoff's imports they now reach T056's `clientInfo.ts`. `Platform: { OS: "web" }` added to the three mocks.

## Commands and results (all on the merged tree)

| Command | Result |
|---|---|
| `go vet ./...` (Docker golang:1.26) | Pass |
| SQLite `go test -short ./platform -run "Release\|Canary\|Cohort\|Kill\|Realtime\|Call\|Huddle\|Meeting"` | Pass (246 s) |
| SQLite `go test ./platform -run TestRevocationMatrix` (not -short) | Pass (210 s) |
| PostgreSQL 18 (`t033-pg`) `go test -short -p 1 ./platform -run "Release\|Migration102"` | Pass (75 s); `-v` confirms `TestMigration102DownUpOnPostgres` ran (not skipped) |
| PostgreSQL `./migrations ./cmd/migration-rehearsal`, real tree | Expected failure: `noncontiguous migration version 102` only |
| Same, scratch copy with 102 → 101 | Pass |
| `migration-rehearsal --classify --from 66` (scratch) | Matches the runbook block |
| Web `tsc -b`; `vitest run --maxWorkers=4` | Pass; 202 files, 1499 tests |
| Mobile `tsc --noEmit`; `vitest run --maxWorkers=4` | Pass; 188 files, 1702 tests |

Not run: the full Go `-short` suite (only the patterns above), `-race`, the revocation matrix on PostgreSQL. Known noise `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg) is outside the patterns run.

## Concerns

- The point-of-no-return table has a placeholder for 101; regenerate when T052 merges and review its row. The classification of 81–102 into kinds is mine and needs the backend reviewer's read, in particular 99 (dropping legal holds) and 102.
- Guests now count toward the guard's API and call-setup measures and toward its "3 people" breadth (as `guest:<id>`). Guest traffic in a cohort company can therefore help reach a threshold; that matches "people affected" but is a change the SRE reviewer should confirm.
- The kill switch still withdraws only the v2 gateway; huddles, meetings, guests, recording and captions are not behind the cohort.
- Thresholds remain proposed (SRE sign-off pending); no canary, UAT or lab evidence exists.
