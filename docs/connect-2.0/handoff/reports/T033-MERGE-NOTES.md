# T033 merge notes (final, from re-review 2026-12-17)

T033 approved: c2/t033 0d3dbca..2b3e1af. Merge onto the integration branch AFTER batch 2 (T030, T034, T031, T049) lands.
Migration numbers below assume 81–83 taken; batch 2 will also take ~84–87, so use the NEXT contiguous number at merge time.

1. Renumber migration 90 to the next contiguous number (both trees byte-identical); rename the `migration90` helper and `TestMigration90*`. Point the lifecycle down/up test at `81_call_lifecycle` and wrap BOTH of its down/up passes in T033-migration down/up (call_lifecycle_test.go:681-686 final pass is currently unwrapped).
2. `callToken` (communication_calls.go:178-188 on M4) must call `issueCallGrant` instead of M4's inline grant (inline grant has DeviceEpoch 0 → gateway would deny every join after a reservation).
3. `reserveCallParticipant(..., reports)`: replace M4 lines ~571-578 with `assignCallReservation(&p, device, epoch, reason, reports, now)`. The helper must reset everything M4 resets: `LifecycleReports` (`reports` for answer, `true` for handoff), `ClientReportAt=nil`, `ProviderEventAt=0`, `ProviderSID=""`, `ProviderJoinedMs=0`, `ProviderLeftFrom=""`, `ProviderLeftAt=nil`. Keep M4's idempotent early-return branch (before any epoch bump).
4. `applyLiveKitParticipant` (call_webhooks.go:278 on M4): `p.DeviceID != grant.DeviceID` → `!callGrantCurrent(p, grant)`; keep the live-state check; keep it BEFORE the sid bookkeeping (query already filters active=true).
5. `markParticipantSignaling` (M4 ~:633): guard `!grant.Active || !callGrantCurrent`, before `recordSignaling`.
6. Verify the same `callGrantCurrent` fence ends up in the gateway participant check (communication_calls.go:304 on M4) and `releaseParticipantForGrant` (M4 ~:666). (Batch 2 / T034 merge also touched releaseParticipantForGrant with an epoch fence — reconcile to ONE implementation, keep T034's huddle/voice-room vs ringing-call mode split.)
7. `participantReportFence` (M4 ~:855): in the reservation-mismatch branch, keep `staleOrHandedOff`.
8. `reportCallParticipant`: keep `noteCallResumed` after an applied report (M4's UpdateColumns already stops reports extending grace).
9. `noteCallResumed` on EVERY provider move to `media_active`, in particular the `provider_rejoined` branch of `applyLiveKitParticipant`.
10. Renewal vs M4 provider columns: set `ProviderLeftAt=nil`, `ProviderLeftFrom=""` on `p` before `moveParticipant` so its Save persists them; when already `reconnecting` (moveParticipant no-op) explicitly SET `Reason="grant_renewal"` via `UpdateColumns` (no updated_at bump).
11. Renewal bound: refuse renewal with `reconnect_expired` when the oldest not-yet-resumed transition (`resumed_at IS NULL`) of the reservation started ≥ `callReconnectGrace` ago (server bound 30 s from first drop, matching client). Do NOT rely on an `updated_at`/`connecting` age check (gateway upgrades reset it).
12. History cap: add `"handoff"` to always-recorded events (`grant_renewed` may stay capped).
13. Event/frame registries: add `call_moved` frame to Go + TS frame lists alongside batch-2 additions; keep array order = registration order.
14. Register any NOT VALID CHECK from the T033 migration in OnlineConstraints (T055 adds a guard test `TestEveryNotValidConstraintIsRegisteredOnline` once merged).

Verification after merge: PG `-run 'Reservation|Takeover|Handoff|Renew|Reconnect|CallLifecycle|^TestRevocationMatrix$'` + upgrade runner + migration down/up; full Go -short; SQLite matrix non-short; web + mobile tsc/vitest.

Minor (record only): removeMovedParticipants adds ≤2 s to new-device join (could run async); winner-never-signals → up to 30 s no audio and move-back refused; mobile call_moved only while call screen mounted; matrix `call_handoff` cell only exercises the same-device branch (add a moved=true probe at merge if cheap).
