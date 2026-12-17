# T044 — Recording and private artifacts: evidence

Branch `c2/t044`, based on `c835eb4`. Migration 96 (to be renumbered at merge).
Code: `backend/platform/call_recording.go` (state, consent, access, routes),
`call_recording_jobs.go` (jobs, reconciler, retention, webhook),
`call_recording_egress.go` (recorder interface, LiveKit adapter, settings),
`shared/communication/callRecording.ts`, and the web and mobile recording UI.

Everything below was tested with a **fake recorder**. No real LiveKit Egress,
device, S3 bucket or ClamAV run has been done for this task (see Pending lab).

## Design

| State | Meaning | Next |
|---|---|---|
| `consent_pending` | The host asked. Nothing is captured. | `requested`, `failed` |
| `requested` | Everyone consented; the recorder start is queued. | `recording`, `stopping`, `processing`, `failed` |
| `recording` | The recorder runs. | `stopping`, `processing`, `failed` |
| `stopping` | The recorder stop is queued or the file is being finished. | `processing`, `failed` |
| `processing` | The file is being verified, scanned and stored. | `ready`, `failed` |
| `ready` | Stored and playable. | `expired`, `deleted` |
| `failed`, `expired`, `deleted` | Terminal. Nothing is playable and the bytes are removed. | `failed` may be `deleted` |

- A call has at most one active recording (partial unique index).
- Every change writes a `connect_call_recording_transitions` row and a `connect:` audit row.
- Durable jobs are `start`, `stop`, `ingest` and `discard`, keyed by (recording, operation), leased and retried with backoff.
  - `start` and `ingest` give up after 10 attempts, and the recording becomes `failed`.
  - `stop` and `discard` never give up.
  - Start/stop and storage run in separate workers, so storing a large file cannot delay a stop.
- If the answer to a start is lost, the next attempt asks the recorder for the existing egress and adopts it. A stop does the same, so no capture is left running unnoticed.
- The reconciler runs every 5 seconds. It handles consent timeouts (2 minutes), ended calls, hosts who lost the right to record, missing consent, missing jobs and the recorder's reported status. Signed `egress_*` webhooks settle the state sooner.
- Recording is off unless `RECORDING_EGRESS=livekit` is set with complete settings, and it works only for companies in `RECORDING_COMPANY_IDS`. Otherwise a start answers 503 `recording_unavailable`.

## Consent model

The stricter option was chosen: recording is blocked, not edited around, when someone does not consent.

- The host's own request counts as the host's consent.
- Everyone whose device is connected to media must consent before capture starts.
- A person who dropped out without leaving on purpose still counts for 30 seconds, because the provider may hold their connection that long.
- A decline by a connected person while the request waits fails it. A decline later (withdrawal) stops the recording.
- While a recording is pending or running, a person who has not consented gets no join token (409 `recording_consent_required`), and the transport refuses the connection. This covers late joiners and reconnects.
- A late joiner who declines stays out; the recording continues. They are asked again if they try to join again.
- Each decision is stored with a version and audited with its before and after values.

Everyone is told in four ways: the `call_recording_changed` realtime event, a `recording` field on the call and the join token, a status route, and an ordinary room message for older clients. An older client cannot consent, so it can never be recorded: if it is in the call the request times out, and it cannot join while a recording is active.

## Access model

- Only the host may start or stop, through `meetingCanRecord`. Until T039 that is the meeting organizer, or the person who started the call when there is no meeting.
- Playing or listing a recording requires all of these, checked on every request (range requests too) and every second while bytes stream:
  - a valid session and current access to the room;
  - the recording is inside the reader's room history window;
  - the reader is the host, or consented **and** was really connected to the call;
  - the recording is `ready` and not past its expiry.
- Any failed check is a 404. Each playback start is audited; without the audit row nothing is served.
- There is no public or presigned URL.
- Only the host may delete a recording early.

**Stricter than T002.03 in two places.** T002 also lets company admins start recordings and play them. This task's dispatch says host-only, and playback here is for participants only. The admin retention hold in T002.03 is not built (T051).

## Storage and retention

The output is copied into the T047 media store while it is hashed and counted. The stored copy is read back and must match. It must be an MP4 of the size the recorder reported, pass the scanner and fit the company media quota, which recordings now share with chat media. Only then does it become `ready`. A scanner or storage outage is retried; a rejected or invalid file is removed and the recording fails.

Recordings expire 90 days after they are ready. The setting can shorten this but not extend it. The media cleanup worker commits `expired` first and then deletes the bytes.

## Revocation matrix

| Column | Follows | Reason |
|---|---|---|
| `recording_start` | `call_join` | The actor hosts its own call; needs the room's call right. |
| `recording_state` | `call_join` | Same rule as reading the call. |
| `recording_play` | `media` | A read inside the reader's history window. Play and list must agree. |

A 200 answer with the wrong content is an error, not a deny. The cross-tenant column also probes nine recording requests under both company paths; each must be 404.

## Tests and results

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

| Requirement | Test |
|---|---|
| QA-044-01, E023 steps 1 and 3: consent, stop, play the exact bytes | `TestRecordingConsentedArtifactIsPlayableFromProtectedStorage` |
| QA-044-02: consent refused | `TestRecordingDeclineBlocksCapture` |
| QA-044-02: withdrawal | `TestRecordingWithdrawalStopsCapture`, `TestRecordingWithdrawalBeforeStartNeverCaptures` |
| QA-044-02: late arrival | `TestRecordingLateJoinerMustConsentBeforeMedia`, `TestRecordingGatesTheTransportJoin` |
| QA-044-02, E023 step 4: unauthorized playback | `TestRecordingConsentWithoutJoiningGivesNoPlayback`, `TestRecordingPlaybackStopsWhenAccessEnds`, the matrix |
| QA-044-02, E023 step 5: recorder killed | `TestRecordingEgressCrashFailsExplicitly` (fake recorder) |
| E023 step 4: expired artifact | `TestRecordingRetentionDeletesArtifact` |
| No orphaned capture | `TestRecordingLostStartAnswerLeavesNoOrphanCapture` |

The QA and E2E cases themselves stay "Not run" until the lab run.

## Pending lab

- A real LiveKit Egress run: start, stop, a killed egress, and the real webhook and API answers (QA-044-01, QA-044-02, E023).
- Correct audio and video in the recorded file, checked by a person.
- Consent, banner and playback on real browsers, iOS and Android.
- Storage in a real S3 bucket, and a real ClamAV scan of a recording-sized file. ClamAV refuses streams above its `StreamMaxLength`; such recordings end as `failed`.
- The guest page: guests do not exist on this branch.
