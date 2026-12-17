# Integration report: T043 stage and webinar mode

Branch `c2/t043-integrate`, from `connect-2.0-handoff` at 1348520e. Merged `c2-wip/t043` (`--no-ff`).

## The WIP snapshot

`git diff c2/t043 c2-wip/t043` held only two files:

- `call_stage.go`: gofmt alignment of two struct fields.
- `T043_STAGE_WEBINAR.md`: the fix round 1 rows for lapsed seats, the fixed demotion deadline, the registration a reader keeps, the join gate, and a note that the Tests table is for b4c92790.

The code of fix round 1 (I1–I4, two tabs, listener search) was already committed on `c2/t043` in 4f3c9a8a. The snapshot was coherent, so I merged `c2-wip/t043`. The coordinator later said `c2/t043` (8f6b62af) has the same content.

## Merge resolutions

| Area | Resolution | Test |
| --- | --- | --- |
| T039 seam | Deleted `call_permission_seam.go`, its `T039 SEAM` blocks in the up and down migration (`connect_call_permission_ops`), `ConnectMeetingProviderOp` in `migrateStageWebinar`, the second `meeting provider permissions` worker job and the duplicate `callParticipants` field. The `callModerator` comment no longer calls itself a seam: a stage is never a meeting's call. | `go vet`, all suites |
| One token check | `callGrantSources` (in `meeting_moderation.go`, from T039) is the only answer. For a stage it now returns the role's sources: the room policy for a speaker, none for a listener. `withAuthorizedCallGrant` had the outdated-token check twice after the auto-merge; I kept one. T043's copies of `tokenPublishSources`, `sourcesWithin`, `callTokenOutdated` and `requeueCallPermission` were dropped in favour of the base's. | `TestCallGatewayComparesPublishSources`, `TestStageDemotedSpeakerCannotReuseAnOldToken` |
| I2 demotion deadline | The base's `requeueCallPermission` did not have T043's deadline rule. It is back as `restartStageDeadline`: a connect restarts the deadline only if the provider had confirmed the last permission. | `TestStageDemotionDeadlineSurvivesReconnects` (see Concerns) |
| Revocation sweep | Both branches fixed the same sweep. I kept the base's conditional update (`active=true`, T033) and dropped T043's re-read. | `TestRevocationSweepKeepsASeatWhoseGrantWasRefreshed` |
| `/token` | Order: lobby admission (T038), the `rejoinOf` tab check, `admitToStage`, `requireCallSeat` (T041), reservation, roster event only for speakers, T039 moderation, `issueCallGrant` (T033). The join gate (`enterCallRoom`) wraps it. `callJoinAnswer` now returns `grantId` on `/token`, `/renew` and `/handoff`. This is an additive field. | stage, meeting, capacity suites |
| `/answer` | The same order: admission, `admitToStage`, `requireCallSeat`. | same |
| T041 50-person cap | `callSeatCapped(call, seat, speakers)`: on a stage only speakers are capped. Listeners are neither refused nor counted. They follow the stage audience cap. `stageSpeakerSet` reads the speaker rows once per check. A promotion runs `requireStageSpeakerSeat`, so speakers stay within the call cap. The `callSeatExempt` test hook is kept. | `TestStageListenersSkipTheCallCapacity`, `TestStageSpeakersStayCapped` |
| Audience limit 100 | `maxStageAudienceCap` and the default are 100. `STAGE_MAX_AUDIENCE` in `stage.ts` matches. The DB check still allows up to 1,000. | `TestStageAudienceDefaultsToTheProductLimit`, `TestStageAudienceCapIsItsOwnLimit`, `TestStageAudienceCeilingMatchesClients` |
| T033 `/renew` | Takes the join gate. The grant comes from `issueCallGrant`, which uses `callGrantSources`, so a listener gets no sources. On a stage, a reservation that is no longer present is refused with `403 call_seat_lapsed`. Without this, a renewal would count the seat again without the audience check. | `TestStageRenewFollowsTheRole` |
| T033 `/handoff` | Takes the join gate. It takes a `stage` flag: on a stage, a client without it gets `409 stage_client_unsupported`. Before the seat moves, `admitToStage` runs: a present person keeps role and seat, and a lapsed one is admitted against the audience cap. The token comes from `callGrantSources`. Web and mobile send `stage: true` on every handoff. | `TestStageHandoffFollowsTheRoleAndTheCap`, web and mobile handoff tests |
| Guests | Guest tokens on this base already use `guestGrantSources`. It now answers "none" for a stage call. This is a second safeguard: a guest has no room access and a stage is never a meeting's call. | `TestStageGuestSourcesAreEmpty` |
| Events | `call_stage_changed` added after `call_session_changed` in Go and `events.ts`. The schema version is 4 (the base was 3). The kind is personal: `appendCommunicationEventTo` keeps the base signature, and `wakeStage` removes empty and duplicate ids and skips the event when nobody is left. | `TestCommunicationEventKindsMatchSharedRegistry` |
| Workers | `webinar retention` kept as T043's job, next to the other retention jobs. T051 is not merged yet: when it is, the job joins T051's registry. | — |
| Server | `callJoins` field and `newCallJoinGate()` added next to T039's fields. `migrateStageWebinar` runs after `migrateMeetingModeration`. | — |
| Matrix | The base's T049/T050/T033/T039 columns plus T043's eight `stage_*`/`webinar_*` columns, `openStage()` and the cross-tenant `stageProbes`. `stage_join` stays before `stage_request`. | `TestRevocationMatrix` |
| Realtime/scope registries | T043 adds no realtime v2 frame type and no scope store. Nothing changed there. | — |
| One rejoin mechanism (web) | `CallRoom` keeps T039's `rejoin` and `tryRejoin` (`createRejoinBudget`, `disconnectMayRejoin`). It now applies to stage calls too. `rejoin(grantId)` sends `rejoinOf`. A different reservation in the answer calls the new `onReplaced` prop without a leave report. `joined_in_another_tab` stops the reporter before closing. On a stage a drop tries the token rejoin before the T033 renewal, because a renewal closes every grant of the device and would evict the other tab. `call_seat_lapsed` is treated like `call_token_outdated`. T043's separate `createStageRejoins` and its parallel `access` state were removed, along with the shared helper and its case. Nothing is published on joining a stage (audio, video and the camera monitor). | `StagePanel.test.tsx` (rejoin cases), `Calls.test.tsx` |
| One rejoin mechanism (mobile) | The same in `ActiveCall`: `tryRejoin` covers stages (with `retryWhileBusy`, `rejoinOf`, a new reservation via `w.setCall`, and the tab rule), and runs before the renewal on a stage. `connectNativeCall(…, via, stage)` has both T033's `via` and T043's `stage`. | `mobile/src/Calls.test.tsx` (stage rejoin, tab, handoff) |
| Migration | 99 became **95** in both trees (`cmp` identical). Updated: `online.go` (two NOT VALID checks at 95), `TestMigration95StageWebinarDownUp` (renamed from `TestStageMigration99DownUp`), T034's `TestCallSessionsMigration85DownUp` file names, the code comments, and the evidence doc (renumbering note at the top). | PostgreSQL runs below |
| Tests | `sourcesOf` in the stage tests clashed with T039's helper. It is renamed `stageSourceCount`. The web and mobile handoff tests now expect `stage: true`. | — |

## Mutation checks (each new rule fails its test without its fix)

| Mutation | Result |
| --- | --- |
| Listener exemption removed from `callSeatCapped` | `TestStageListenersSkipTheCallCapacity` fails |
| Promotion cap check skipped | `TestStageSpeakersStayCapped` fails |
| `/renew` lapsed-seat refusal removed | `TestStageRenewFollowsTheRole` fails |
| `admitToStage` in `/handoff` removed | `TestStageHandoffFollowsTheRoleAndTheCap` fails |
| Stage branch of `callGrantSources` removed | the renew and handoff tests fail |
| Guest stage guard removed | `TestStageGuestSourcesAreEmpty` fails |
| Early stage-support check in `/handoff` removed | no failure: `admitToStage` refuses the same request. The early check only matters for the same-device retry. Redundant but kept. |
| I2 rule in `restartStageDeadline` removed | no failure, see Concerns |

## Defects found

- The T043 branch would have let a listener on a stage pass T041's 50-person cap only through the hook. Without wiring, the 50 counted every listener. Fixed as above.
- On this base `/renew` of a lapsed stage seat would have re-counted it behind the audience cap (an I1-like bypass), and `/handoff` neither checked stage support nor the cap. Fixed.
- The auto-merge put the outdated-token check twice into `withAuthorizedCallGrant` and the `meeting provider permissions` job twice into the worker list. Both fixed.
- On mobile, T039's rejoin stored a grant with a different reservation that was then never used (the renewed grant is matched by reservation). The unified path now hands such an answer over as a new connection.

- Two T043 tests inserted filler participants without checking the error. On PostgreSQL the `communication_call_participants` → `memberships` foreign key refused those rows, so the tests failed there: one checked nothing, the other found 0 listeners. The fillers now get a company membership (`fillerMember`), and the insert is checked.

## Test runs

| Command | Result |
| --- | --- |
| `go vet ./...` (golang:1.26) | clean |
| `go test -short ./platform -run "Stage\|Webinar\|Capacity\|Meeting\|Call\|Handoff\|Renew\|Guest"` (SQLite) | ok (199 s) |
| `go test -short ./platform -run "Stage\|Webinar\|Capacity\|Migration95\|CallJoinGate\|Revocation"` (SQLite) | ok |
| `TestRevocationMatrix` (SQLite, not short) | PASS (168 s). It logs "meeting_live: the host could not open a poll: 403 meeting_not_admitted" several times. That probe is T040/T038 code, not T043, and the test passes. I did not compare with the base. |
| PostgreSQL 18 (`t033-pg`): `./migrations ./cmd/migrate ./cmd/migration-rehearsal` | ok |
| PostgreSQL: `TestNativeVersionedUpgradeRunner`, `TestMigration95StageWebinarDownUp`, `TestCallSessionsMigration85DownUp` | PASS |
| PostgreSQL: `-run "Stage\|Webinar\|Capacity\|Meeting\|Call\|Handoff\|Renew\|Guest\|Migration"` (not short) | first run: two failures, `TestStageReturningSpeakerRespectsTheLimit` and `TestStageListenerSearchAndPages` (test defect, see below). Everything else passed (450 s). After the fix both pass on PostgreSQL and SQLite. |
| web `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=4` | clean; 191 files, 1,389 passed |
| mobile `npx tsc --noEmit` and `npx vitest run --maxWorkers=4` | clean; 177 files, 1,598 passed |

Not run here: the full Go suite and the PostgreSQL matrix (the coordinator runs them).

## Concerns

- **Audience 100 is not load tested.** The only `stage_audience` run (LOCAL) passed 39 seats. Joins are serial under the room lock (about 45 ms each). The join gate keeps the pool safe, but 100 simultaneous joins take a few seconds. A lab run at 100 is owed. Real media was never used.
- **I2 regression test is weak on this base.** T037's opaque per-grant identities and the outdated-token check already stop a reconnect from postponing the deadline: a fresh token has a fresh identity with no pending operation, and an old speaker token is refused. So the `Done` rule in `restartStageDeadline` is not observable through `TestStageDemotionDeadlineSurvivesReconnects`. The rule is kept as defence.
- **Stage drop order.** On a stage the client now tries `/token` (rejoin) before the T033 renewal. A network drop on a stage is therefore a token rejoin (same reservation while present), not a measured renewal. `/renew` still works on a stage (bridge-triggered renewals) but has no `rejoinOf` and closes every grant of the device, so two tabs of one browser can still evict each other through a renewal.
- **CALL_MAX_PARTICIPANTS below 20.** With a call cap smaller than `maxStageSpeakers` (20), a moderator who joins as a speaker can get `call_full` instead of being seated as a listener.
- T044's `pendingUserIds` (moderators only on a stage) does not exist on this base. It must be handled at the T044 merge.
- `webinar retention` is a separate job. T051 must take it into its registry (holds).
- The web and mobile screens were checked with component tests only.

## Final checks (2026-12-17)

- The audience limit is back at 39 (`7ab85c16`): the handoff update keeps the code at the largest audience the load scenario has passed until a lab run passes 100.
- Full Go -short (only the known ffmpeg failure); PostgreSQL 18: stage, webinar, capacity, meeting, handoff and renew tests and TestRevocationMatrix: pass. Web 1389/1389, mobile 1598/1598 after the change.
- Independent review: nothing Critical or Important. Minor, recorded: a moderator who joins as a listener while the speakers are full skips the audience check (bounded by the number of moderators, shown as `overLimit`); the 50-person cap cannot bind on a stage today (at most 20 speakers, no guests). A provider permission update is marked done only after the provider applied it; failures retry with backoff.
- Open: the `webinar retention` job must move into T051's registry; a renewal still evicts another tab of the same device.
