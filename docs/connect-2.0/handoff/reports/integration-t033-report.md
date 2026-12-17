# Batch 2b integration report: T033 on c2/batch2b-integrate

Status: DONE, merged into `connect-2.0-handoff` on 2026-12-17. Integration HEAD before the final checks: `af771b13`. Base: `c42e70de` (connect-2.0 with migrations up to 87). Nothing was pushed or rebased, and `connect-2.0` was not touched.

| Commit | Content |
|---|---|
| `8eab478c` | Merge of `c2/t033` at `2b3e1af3` (`--no-ff`), with all resolutions and their tests. Migration 90 is now 88. |
| `af771b13` | Follow-up: one native call screen per reservation. |

## The 14 merge-note items

| # | Resolution | Test that holds it |
|---|---|---|
| 1 | Migration 88 in both trees, byte-identical; helper and tests renamed. Both down/up passes of the migration 81 test are wrapped in 88 down/up. | `TestMigration88MirrorsAndCoversModels`, `TestCallLifecycleMigration81DownUp` |
| 2 | `/token`, `/renew` and `/handoff` share `issueCallGrant` and `callJoinAnswer`. | `TestEveryJoinAnswerCarriesTheDeviceEpochAndPublishSources` |
| 3 | `assignCallReservation(..., reports, now)` resets every column in the note; the idempotent early return is unchanged. | `TestAssigningAReservationResetsAllBookkeeping`, `TestHandoffClearsTheProviderSessionOfTheOldDevice` |
| 4, 5 | Provider events and signaling need an active grant of the current device epoch, checked before the session bookkeeping. | `TestAnOlderDeviceEpochNeverMovesTheReservation` |
| 6 | The gateway uses `callGrantCurrent`. `releaseParticipantForGrant` is one fence: device, device epoch and room epoch. | `TestRevokingAnOldGrantKeepsAFreshReservation`, `TestRevocationSweepKeepsTheFreshReservationOfTheSameDevice` |
| 7 | `staleOrHandedOff` is kept in `participantReportFence`. | `TestExplicitHandoffPhoneToWeb` |
| 8 | `noteCallResumed` runs after an applied report. | `TestGrantRenewalKeepsTheReservationAndFencesTheOldGrant` |
| 9 | It also runs on `provider_rejoined`, the only provider move to `media_active`. | `TestProviderRejoinClosesTheOpenTransition` |
| 10 | A renewal clears the provider leave; an already reconnecting device keeps its `updated_at`. | `TestRenewalClearsTheProviderLeaveBookkeeping` |
| 11 | `reconnect_expired` once the oldest transition that has not resumed is 30 s old. | `TestRenewalIsBoundedFromTheFirstUnresumedTransition` |
| 12 | `handoff` is recorded past the history cap. | `TestHandoffIsRecordedPastTheHistoryCap` |
| 13 | `call_moved` is last in both frame lists. | `TestRealtimeFrameTypesMatchSharedRegistry` |
| 14 | Migration 88 adds no NOT VALID constraint, so nothing to register. | `TestEveryNotValidConstraintIsRegisteredOnline` |

T034's split is unchanged: sign-out releases the participant of a huddle or voice room; a ringing call keeps the T028 takeover.

## Defects found while merging, and fixed

1. **Revocation sweep against a renewal.** A renewal keeps the device epoch. If the sweep had read the old grant just before, it released the renewed device. `revokeCallGrantIfDenied` now acts only if it closed the grant itself. Test: `TestRevocationSweepIgnoresAGrantReplacedByARenewal`.
2. **A renewal unmuted the microphone and dropped the camera** (web and native). `LiveKitRoom` applies `audio` and `video` to each fresh connection. The room now reconnects with what the person was sending, and push-to-talk keeps the microphone closed.
3. **The room could reconnect with the replaced grant.** `LiveKitRoom` connects on every render. The room now stays disconnected until the renewal answers.
4. **A silent device would have been ended after a renewal.** A muted or listen-only device reported nothing. It now reports `media_active` (`listen_only`) after 3 s.
5. **`canEnd` in `/renew` and `/handoff` ignored T034.** The first joiner of a huddle would have been offered End for everyone. `callMayEnd` is now the one rule.
6. **A native answer could inherit the previous call's end state.** A call answered in Telecom or CallKit replaces the one on screen in place; after a handoff it would never have connected. The screen is now keyed by call and reservation. The test fails without the key.
7. **Native renewals** used the selected company and a request that a locked phone cancels. They now use the call's own company and `requestCall`.

Items 2 to 4 were read from the LiveKit source and tested with fakes; no real LiveKit was used.

## Native calls, huddles and voice rooms

- A native answer is an ordinary reservation: it renews, hands off and releases. A CallKit release (`seq: 1`) ends its own reservation, also after a renewal, and gets `410 handed_off` after a handoff. Test: `TestNativeAnswerReleaseAfterRenewalAndHandoff`.
- `call_moved` ends only the named call: Telecom through `endNativeCallAudio`, CallKit through `IosCallKitCoordinator.movedAway` (answered elsewhere, never restarted).
- Huddle participants renew and hand off, ring nobody and stay one roster entry. Both clients offer Move call here for them. Test: `TestHuddleRenewalAndHandoff`.
- The matrix has a new surface, `call_handoff_move`: another device holds the call and the actor's device takes it (`handedOff: true`). A denial must come from access and leave the other device its call.

## Tests

Run on the new machine on 2026-12-17, on the integration branch with `connect-2.0-handoff` merged in and the fixes below:

| Suite | Result |
|---|---|
| Go vet and `-short` | pass, except the known `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg in the image) |
| `TestRevocationMatrix`, SQLite | pass, 0 unexpected cells |
| `TestRevocationMatrix`, PostgreSQL 18 | pass, 0 unexpected cells |
| Migrations, upgrade runner, `TestMigration88MirrorsAndCoversModels`, `TestCallLifecycleMigration81DownUp`, focused call tests, PostgreSQL 18 | pass |
| Web `tsc` and vitest | 1196/1196 |
| Mobile `tsc` and vitest | 1440/1440 |

Fixes from the final checks and an independent review of the integration:

- `ffe2ce89`: a microphone or camera error on a renewed connection is no longer read as a failed join. LiveKit reports local publish errors through `onError` before `Connected`; both clients renewed again until the 30 s bound and dropped a person whose transport was fine. New helper `isLocalMediaError`; tests on both clients.
- `08b3d802`: `TestParticipantExpiryEndsStalledParticipations` built a grant by hand without `Active` or a device epoch, which the T033 fence now refuses; it uses the stored grant.
- A phone that cannot finish "Move call here" after `/handoff` releases the moved reservation (`left`, `error`) instead of holding the call for nobody.

PostgreSQL ran in my own container and network with a generated password that was never printed or committed.

Two earlier runs do not count:

- The first focused SQLite run hung, because one of my new tests queried the database inside a transaction on SQLite's single connection. Fixed before the merge commit.
- The first full mobile run ended with 5 failures in 4151 s. One goals-screen test took 3715 s, across the 10:45 pause. The rerun on the same commit passed completely.

## Concerns

1. **No lab evidence.** Real LiveKit, phones, Telecom, CallKit, network switches and TURN are still Pending lab. The Kotlin and Swift code was not compiled here.
2. **The renewal bound starts at the first renewal, not at the drop.** A device that first reconnects on its own for up to 30 s and then renews can stay away longer than 30 s in total. This follows merge note 11.
3. **Screen sharing is not resumed after a renewal.** The person has to share again.
4. **System call screens show nothing during a reconnect.** The reconnecting reports to Telecom and CallKit are no-ops; the system call stays active.
5. **Recorded by the reviewer, unchanged:** a handoff can wait up to 2 s for the provider removal; a new device that never connects holds the call for the connect window; the phone hears `call_moved` only while its call screen is mounted.

## SAFE POINT 2026-12-17

**Done:** all 14 merge-note items and the 7 defects above, each with its test. No review finding is open.

**Not done:**

- Merge `c2/batch2b-integrate` into `connect-2.0` (the coordinator does this). `connect-2.0` has only documentation commits on top of the base.
- The lab cases in `docs/connect-2.0/evidence/T033_RECONNECT_HANDOFF.md`, section "Pending lab evidence". When testing, also check that a muted microphone stays muted and a camera comes back after a network switch, and that a call answered from the lock screen after a handoff connects.
- Optional: report reconnecting to Telecom and CallKit in `mobile/src/callBridge.ts` (`reportReconnecting`, `reportReconnected`).
- T055's migration rehearsal stops at migration 80. Migrations 81 to 88 still need a rehearsal run.

**Tests:** see the table above; nothing automated remains; the lab cases are open.

**Depends on / blocks:** depends on batch 2, which is in `connect-2.0`. Other open branches that add a migration must use 89 or later. Branches that touch `call_lifecycle.go`, `communication_calls.go`, `CallRoom.tsx` or `mobile/src/Calls.tsx` should merge after this one.

**Merge notes:**

- The 14 items in `D:/Schach_C2/worktrees/c2-t033/.superpowers/sdd/T033-MERGE-NOTES.md` are all applied; nothing there is open.
- New code that issues a join grant must use `issueCallGrant`; new code that creates a reservation must use `assignCallReservation`.
- A new revocation matrix surface that uses the fixture call goes before `call_push`, which ends that call.
- Keep `audio`, `video` and `connect` of `LiveKitRoom` tied to the renewal state in both clients.

## Open after the merge (from the independent review)

- Two tabs of one browser share the device id. A join in the second tab takes the reservation, and the first tab renews on `PARTICIPANT_REMOVED` and takes it back, up to the renewal limit (60 per hour). Fix: answer such a renewal with a terminal code when the newest grant of the reservation is not this tab's.
- When `dropped()` returns `end`, both clients run the leave path twice (harmless today).
- Mobile renewals send no `lossPermille`, so T033.04 has no phone measurements.
- `call_moved` has no revocation matrix column (it reaches only the person's own sockets).
