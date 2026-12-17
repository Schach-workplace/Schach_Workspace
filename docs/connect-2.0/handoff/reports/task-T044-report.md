# T044 — Recording and private artifacts: report

**Status: DONE_WITH_CONCERNS.** Code and automated tests are complete; every check against a real recorder, device, bucket or scanner is pending lab.

Branch `c2/t044` from `c835eb4`. Evidence: `docs/connect-2.0/evidence/T044_RECORDING.md`.

## What was built

**T044.01 Egress and job queue**
- `RecordingEgress` interface (start, find, stop, status, open and discard output), a LiveKit Egress adapter and a test fake.
- Durable jobs `start`, `stop`, `ingest`, `discard`, keyed by (recording, operation). Control and storage run in separate workers.
- Off unless `RECORDING_EGRESS=livekit` is fully configured, and only for companies in `RECORDING_COMPANY_IDS`.

**T044.02 Consent and prominent state**
- One audited decision per person. Capture starts only when everyone connected has consented.
- A decline or withdrawal by a connected person ends the request or the recording.
- No join token and no transport connection without consent while a recording is active.
- Realtime event, call and token fields, status route, and a room message for older clients.

**T044.03 Verified private artifacts and retention**
- Size, hash, read-back, MP4 check, scan and company quota before a recording is playable.
- Deleted after 90 days by the media cleanup worker. The setting can only shorten this.

**T044.04 Stop, retry, reconcile and playback access**
- Stops on host action, call end, host losing the right, withdrawal, or missing consent.
- Reconciler plus signed `egress_*` webhooks; a killed egress ends as `failed`.
- Playback for the host and for people who consented and were really in the call, re-checked per request and every second while streaming.

**Clients (web and mobile)**
- Banner, host-only record and stop, consent sheet in the call and before joining, withdrawal, and a recordings list with playback and host delete.

## Files
- Backend: `call_recording.go`, `call_recording_jobs.go`, `call_recording_egress.go`, `call_recording_test.go`. Small changes in `call_lifecycle.go`, `communication_calls.go`, `call_webhooks.go`, `communication_event_kinds.go`, `communication_media.go`, `media_jobs.go`, `media_multipart.go`, `media_storage.go`, `communication_runtime.go`, `server.go`, `conversations.go`, `revocation_matrix_test.go`.
- Migration `96_call_recordings` (up and down) and its Encore mirror.
- Shared: `callRecording.ts`, `callRecording.cases.ts`, `events.ts`.
- Web: `CallRecordingControls.tsx`, `CallRecordings.tsx`, `callRecordingClient.ts`. Mobile: `CallRecording.tsx`, `CallRecordings.tsx`, `RecordingConsent.tsx`, `callRecordingClient.ts`.
- `compose.yaml`, `docs/deploy/SERVER_DEPLOYMENT.md`, `docs/connect-2.0/lab/lab.env.example`.

## Merge contracts

1. **T039, `meetingCanRecord(tx, a, call) (bool, error)`** in `call_recording.go`. T039 replaces the body: true only for the current host, who must still hold the room's call right. Start, stop, the status route and the reconciler all call it. The reconciler calls it without a session, with a scope from `conversationAccess`. If the host role moves to another person, the old host's recording stops within about 5 seconds (`host_lost_permission`).
2. **T037/T038 guests.** Guests do not exist here. A guest token path must call `recordingJoinRefusal`, the guest's provider connection must count in `recordingSubjects`, and the guest page must show the banner and consent sheet. Consents reference `memberships`, so guest consent needs its own identity column or table. Until then a guest must not be in a recorded call. Guests must never reach the play or list routes.
3. **Migration 96** gets renumbered. The number also appears in `TestMigration96*` and the comments in `server.go`. It adds no NOT VALID constraint, so `OnlineConstraints` is unchanged.
4. **`finishCall`** calls `stopCallRecordingsLocked` in the same commit. Any new way of ending a call must keep going through `finishCall`.
5. **T051**: the admin retention hold and admin access to recordings are not built.
6. **`mediaQuotaHolds`** now counts stored recordings in the company total.

## Consent functions since b8445f1 (T045 builds on that commit)

Names and parameters are unchanged for `recordingSubjects`, `recordingDecisions`, `recordingConsentGaps`, `advanceRecordingConsent`, `stopRecordingLocked`, `stopCallRecordingsLocked` and `recordingJoinRefusal`. Changes in behaviour or signature:
- `recordingSubjects` also counts, for 30 seconds, a person who dropped out without leaving on purpose.
- `recordingViewer` also requires a grant with `joined_at` set: consenting without joining gives no access.
- `recordingAvailable()` is now `recordingAvailable(companyID)`.
- `RunRecordingJobs` still runs everything, but the worker uses `RunRecordingControl` and `RunRecordingStorage`.
- Shared: new `recordingBlocksJoin`, used by both clients when joining; `recordingNeedsConsent` is unchanged.

## Decisions to confirm
- T002.03 lets company admins start and play recordings. The dispatch says host-only, so admins can do neither.
- A late joiner who declines stays out while the recording continues.
- A person who withdraws also loses playback of what was recorded before.

## Tests

Run on commit `2d417d8` (only documentation changed afterwards).

| Run | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test -short ./...` (SQLite) | One failure, `TestIntelligenceVoiceBoundsAndCleanup`, the known ffmpeg case |
| `TestRevocationMatrix` without `-short`, SQLite | Pass, 52 rows |
| `TestRevocationMatrix` without `-short`, PostgreSQL 18 | Pass, 52 rows |
| Recording, call lifecycle and migration tests, PostgreSQL 18 | Pass, including migration 96 down, up, down, up |
| Web: `tsc`, vitest | Clean, 1156 passed |
| Mobile: `tsc`, vitest | Clean, 1260 passed |

In the matrix, `recording_start` and `recording_state` allow 19 rows and deny 33, `recording_play` allows 26 and denies 26, and `cross_tenant` denies all 52.

Go and PostgreSQL runs used Docker through the heavy-run queue, on `golang:1.26` and an own `postgres:18` container, which was removed afterwards. The matrix and PostgreSQL runs used one test binary built from `901e8a5`; no Go file changed after it.

## Concerns
- Nothing has run against a real LiveKit Egress, S3, ClamAV or device. The adapter's request and response shapes are checked only against a stub.
- ClamAV refuses streams above its `StreamMaxLength`. Without raising it, longer recordings end as `failed`.
- A recording must be stored within one 10-minute job; larger files or slow storage may need a longer limit.
- If the recorder stays unreachable, a recording stays in `stopping` and the stop is retried until it answers. This is deliberate: it must not be reported as stopped.
- Older app versions cannot join a call while it is being recorded; they see a generic error plus the room message.
