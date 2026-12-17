# T044 — Recording and private artifacts: evidence

Branch `c2/t044`, based on `c835eb4`. Migration 96.

**Integration note (2026-12-17, `c2/t044-integrate`):** merged into the Connect 2.0
line after T043 (migration 95). The migration number did not change: it is 96,
contiguous after 95, byte-identical in `backend/migrations` and
`encore/api/migrations`, new tables only (nothing for `online.go`). The merge
changes (guests on T037's real paths, the recorder never a member, T033 renew and
handoff consent, T039 current host, stage listeners and moderator-only pending
list, T041 cap) and their tests are in
`docs/connect-2.0/handoff/reports/integration-t044-report.md`.
Code: `backend/platform/call_recording.go` (state, consent, access, routes),
`call_recording_jobs.go` (jobs, reconciler, retention, webhook),
`call_recording_egress.go` (recorder interface, LiveKit adapter, settings),
`call_recording_policy.go` (who may record and play, what is kept, guests),
`call_recording_trim.go` (cutting at a withdrawal), `call_recording_strays.go` (unsupervised recorders),
`shared/communication/callRecording.ts`, and the web and mobile recording UI.

Everything below was tested with a **fake recorder**. No real LiveKit Egress,
device, S3 bucket or ClamAV run has been done for this task (see Pending lab).

## Design

| State | Meaning | Next |
|---|---|---|
| `consent_pending` | The host asked. Nothing is captured. | `requested`, `failed` |
| `requested` | Everyone consented; the recorder start is queued. | `recording`, `stopping`, `failed` |
| `recording` | The recorder runs. | `stopping` |
| `stopping` | The recorder is being stopped. This state ends only when the recorder confirmed that nothing of this recording runs. | `processing`, `failed` |
| `processing` | The file is being verified, scanned and stored. | `ready`, `failed` |
| `ready` | Stored and playable. | `expired`, `deleted` |
| `failed`, `expired`, `deleted` | Terminal. Nothing is playable and the bytes are removed. | `failed` may be `deleted` |

- A call has at most one active recording (partial unique index).
- Every change writes a `connect_call_recording_transitions` row and a `connect:` audit row.
- Durable jobs are `start`, `stop`, `ingest` and `discard`, keyed by (recording, operation), leased and retried with backoff.
  - `start` and `ingest` give up after 10 attempts, and the recording becomes `failed`.
  - `stop` and `discard` never give up.
  - Start/stop and storage run in separate workers, so storing a large file cannot delay a stop.
- If the answer to a start is lost, the next attempt adopts the recorder it finds. A stop ends every recorder it finds for the recording and is done only when each is confirmed ended.
- The join gate holds until then. A recorder that goes missing, fails or never answered its start goes through `stopping` like any other.
- A recorder in one of our rooms that no recording supervises (seen through a signed webhook) is stopped too, and nobody joins that call until it has ended.
- The reconciler runs every 5 seconds. It handles consent timeouts (2 minutes), ended calls, hosts who lost the right to record, missing consent, missing jobs and the recorder's reported status. Signed `egress_*` webhooks settle the state sooner.
- Recording is off unless `RECORDING_EGRESS=livekit` is set with complete settings, with a media store and a scanner, and it works only for companies in `RECORDING_COMPANY_IDS`. Otherwise a start answers 503 `recording_unavailable`.

## Consent model

The stricter option was chosen: recording is blocked, not edited around, when someone does not consent.

- The request counts as the consent of the person who made it.
- Everyone whose device is connected to media must consent before capture starts.
- A person who dropped out without leaving on purpose still counts for 30 seconds, because the provider may hold their connection that long.
- A decline by a connected person while the request waits fails it. A decline later (withdrawal) stops the recording, also when the person has left the call by then.
- While a recording is pending or running, a person who has not consented gets no join token (409 `recording_consent_required`), and the transport refuses the connection. This covers late joiners and reconnects.
- A late joiner who declines stays out; the recording continues. They are asked again if they try to join again.
- Each decision is stored with a version and audited with its before and after values.

Everyone is told in four ways: the `call_recording_changed` realtime event, a `recording` field on the call and the join token, a status route, and an ordinary room message for older clients. An older client cannot consent, so it can never be recorded: if it is in the call the request times out, and it cannot join while a recording is active.

## What is kept after a withdrawal

Product owner decision, 2026-12-17: the part before the withdrawal is kept only if the system can prove where it ends; otherwise nothing is kept. `recordingPublication` holds the rule, and every change of state goes through it. The database refuses a `ready` recording with a withdrawal and no cut time.

**Off by default.** `RECORDING_KEEP_PART_BEFORE_WITHDRAWAL` must be `true` for anything to be kept; until then a withdrawal deletes the whole recording. The cut is implemented and tested on generated media, but how a real recorder stamps its files has not been checked. Turn it on only after that lab check.

When it is on, the cut is a verified trim of the finished file:

1. The withdrawal time is when the request reached the server, before any waiting.
2. The time of the file's first moment is taken as the **latest** of three observations: when this server first saw the recorder running, the recorder's own start time of the file, and its end time minus the length measured in the file. An error in one of them can only shorten the kept part.
3. The kept part ends at the withdrawal minus 2 seconds (`recordingCutMargin`), and minus any time missing from the file.
4. `ffmpeg` copies the packets before that point into a new file. `ffprobe` then measures the last packet of the new file; if it ends after the cut, nothing is kept.
5. Size, length, hash and scan are computed on the new file. The full file and all working copies are deleted.

Everything is discarded when a time is missing, the clocks disagree by more than 1 second, the file's length does not match its time span, the person withdrew while the recorder was starting, the recorder ran on for more than a minute after the withdrawal, the trim fails, or `ffmpeg` is not installed. Someone recorded who never agreed (`consent_missing`) always discards everything.

The room gets a plain message about what was kept, the call screen says why, and the audit holds the withdrawal time, the cut time and the outcome. The person who withdrew cannot play the kept part.

## Access model

Who may record (`recordingMayControl`) and play (`recordingReader`), confirmed by the product owner on 2026-12-17:

- **Start and stop:** the host, or a company admin (founder, CEO or admin role) who is connected to the call. The host is the meeting organizer, or the person who started the call when there is no meeting (T039 replaces this).
- **Play and list:**
  - the host, and people who consented, were really connected and were a subject of this recording while it could capture (`captured_at` on their consent row, set by `markRecordingCaptured`), with current access to the room and only within their room history window. Having been in the call only before or after the recording is not enough (integration review fix);
  - company admins, for every recording of their own company. They do not need access to the room.
- Every check runs again for each request, ranges included, and every second while bytes stream. Losing the admin role ends a running playback.
- Any failed check is a 404. Every playback request is audited, with a separate action when admin access was used; without the audit row nothing is served.
- There is no public or presigned URL. Only the person who asked for a recording may delete it early.
- Each admin right is one switch: `companyAdminsMayRecord` and `companyAdminsMayPlayRecordings`.
- The consent sheet and both lists say that company admins can play recordings.

Guests and recordings exclude each other until guest consent is built: nothing is recorded while a guest is, or was in the last 30 seconds, in the call, or while the provider removal of a guest who left is not confirmed.

On a stage only speakers are recorded subjects (product decision 2026-12-17). Listeners are not asked, do not block a start, join without consent, and their withdrawal does not stop the recording. Promotion still needs consent, and listeners play only what captured them as speakers.

Only someone who may hold media in the call may consent: a meeting member the lobby has not admitted, or one removed from the occurrence (T039), is refused (`meetingCallMediaAllowed`). Withdrawing stays open.

**Retention holds are not built.** The policy reads "90 days unless an audited hold", but no hold exists: every recording expires at 90 days. Holds (the admin retention hold in T002.03) are deferred to T051.

## Storage and retention

The output is copied into the T047 media store while it is hashed and counted. The stored copy is read back and must match. It must be an MP4 of the size the recorder reported, pass the scanner and fit the company media quota, which recordings now share with chat media. Only then does it become `ready`. A scanner or storage outage is retried; a rejected or invalid file is removed and the recording fails.

Recordings expire 90 days after they are ready. The setting can shorten this but not extend it. The media cleanup worker commits `expired` first and then deletes the bytes.

## Revocation matrix

| Column | Follows | Reason |
|---|---|---|
| `recording_start` | `call_join` | The actor hosts its own call; needs the room's call right. |
| `recording_state` | `call_join` | Same rule as reading the call. |
| `recording_admin_start` | `call_join`, admins only | A company admin who is in a call they do not host. |
| `recording_play` | `media`, plus company admins | Admins keep access while their session, account and role hold, whatever happens to the room. Play and list must agree. |
| `recording_consent` | `call_join` | Agreeing to a pending recording of the call. |
| `recording_stop` | `call_join` | The actor stops a recording of the call it hosts. |
| `recording_delete` | `recording_room_list` | The requester deletes their own recording through the room scope and the reader rule. |
| `recording_room_list` | `media`, or admins with `room_search` | The room list shows what the reader may play there; admins see all of a room they can still open. |
| `recording_company_list` | company admins | Members are always refused. |

A 200 answer with the wrong content is an error, not a deny. The cross-tenant column also probes ten recording requests under both company paths; each must be 404.

## Tests and results

Fix round 1, commit `e709c12e`.

| Run (2026-12-17) | Result |
|---|---|
| `go vet ./...` | Clean |
| T044's own tests and the migration 96 mirror test, SQLite: `-run "Recording\|MeetingCanRecord\|Migration96\|EventKinds\|Trimmer\|LastPacketEnd"` | Pass. Skipped here: two PostgreSQL tests, and the ffmpeg test (next row) |
| `TestFFmpegTrimmerOnRealMedia`, with ffmpeg 7.1 installed in the test container | Pass, in an earlier run the same day; only the on/off switch was added to the trimming code afterwards |
| Part of `TestRevocationMatrix`, SQLite: `none`, `removal`, `role_change_relogin`, `announcement`, `public_ban`, `logout`, `dm_none`, for member and admin | Pass, 14 of 52 rows |
| Web: `tsc`, and the 4 touched test files | Clean, 63 passed |
| Mobile: `tsc`, and 6 test files around the change | Clean, 121 passed |

**Not run on this code:** full Go `-short`, the full matrix on SQLite and PostgreSQL, every PostgreSQL test (including `TestMigration96ConstraintsAndDownUp` and `TestRecordingReadyNeedsAProvenCut`), and the full web and mobile vitest suites. The last full runs were on `2d417d8`, before this round. Expect one known failure in the Go suite: `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg).

| Requirement | Test |
|---|---|
| QA-044-01, E023 steps 1 and 3 | `TestRecordingConsentedArtifactIsPlayableFromProtectedStorage` |
| QA-044-02: refused, withdrawn, late arrival | `TestRecordingDeclineBlocksCapture`, `TestRecordingWithoutConsentIsNeverPublished`, `TestRecordingLateJoinerMustConsentBeforeMedia`, `TestRecordingGatesTheTransportJoin` |
| QA-044-02, E023 step 4: unauthorized and expired playback | `TestRecordingConsentWithoutJoiningGivesNoPlayback`, `TestRecordingPlaybackStopsWhenAccessEnds`, `TestRecordingPlaybackByACompanyAdmin`, `TestRecordingRetentionDeletesArtifact` |
| QA-044-02, E023 step 5: recorder killed | `TestRecordingEgressCrashFailsExplicitly`, `TestRecordingKeepsTheGateUntilTheRecorderEnded` (fake recorder) |

The QA and E2E cases themselves stay "Not run" until the lab run.

## Pending lab

- A real LiveKit Egress run: start, stop, a killed egress, and the real webhook and API answers (QA-044-01, QA-044-02, E023).
- Correct audio and video in the recorded file, checked by a person.
- Consent, banner and playback on real browsers, iOS and Android.
- Storage in a real S3 bucket, and a real ClamAV scan of a recording-sized file. ClamAV refuses streams above its `StreamMaxLength`; such recordings end as `failed`.
- The recorder's real file times, and the 2 second margin, against a visible clock in the recorded picture.
- The `recording` compose profile on a real host, including write access of the recorder to the shared volume. Only the compose files were validated.
- The guest page: guest consent is not built. On the integrated line guests exist (T037); a recording and a guest still exclude each other (start refused with a guest in the call or one who left less than 30 s ago; guest tokens and guest media refused while a recording is pending or running). See the integration report.
