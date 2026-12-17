# T045 evidence: live captions and transcript

> **Renumbering note (integration, 2026-12-17):** this migration was written as `100_call_captions` and renamed to `98_call_captions` when T045 was integrated into the Connect 2.0 line (the line ends at 96; T042 takes 97). Tests `TestMigration100*` are now `TestMigration98*`, and the `online.go` entries are version 98. Results below that name migration 100 were recorded under the old number on `c2/t045`; see `docs/connect-2.0/handoff/reports/integration-t045-report.md` for the results on the integrated line.

Scope: T045.01 to T045.04, with the automated parts of QA-045-01, QA-045-02, E023 and E024. Branch `c2/t045`, early start from `c2/t044` at `b8445f1`. Acceptance criterion: "captions visible and transcript linked to permitted occurrence".

Everything here was checked with a **fake speech engine, fake audio and stand-ins for the LiveKit API**. No real speech was transcribed. Real accuracy, latency, audio and devices are listed under [Pending lab](#pending-lab).

## T045.01: engine, languages and policy

- **Engine:** the self-hosted Whisper integration already used for voice notes (`LocalWhisper`, `backend/tools/whisper_transcribe.py`): faster-whisper 1.2.1, the pinned `tiny` model, offline, as a local process. No setting names a cloud service, and there is no network call in the transcription path.
- **Languages** come from the loaded model. The script's new `--languages` option prints `WhisperModel.supported_languages` after the same version and file-hash checks as `--verify`; the server offers and accepts only those codes. Supported does not mean accurate: quality per language is pending lab.
- **Fail closed:** without a verified engine, an audio source and an approved company, the status says `available: false` and a start answers 503 `captions_unavailable`.

Policy as implemented. The rules marked * were confirmed by the product owner on 2026-12-17 and are recorded in T002.03.

| Rule | Implementation |
|---|---|
| Off by default; who starts and stops * | The host, or a company admin who is in the call |
| Consent | Per person and captions session. Consent to be recorded is **not** consent to be transcribed |
| Declining | The person stays in the call; their audio is never requested, sent to the engine or stored |
| Withdrawing * | Cut by the audio's capture time. Text from before is kept and stays readable, nothing from that moment on is kept, and an utterance that spans it is dropped whole |
| Guests | Captions do not start while a guest is in the call or left in the last 30 seconds. If a guest joins, running captions end. This holds until guests can consent |
| Tenant | Deployment allowlist `CAPTIONS_COMPANY_IDS`, plus a switch for founder, CEO and admin. Switching off ends running captions |
| Retention | The recording retention (`recordingRetention`, 90 days), fixed on the session when it starts |

## T045.02: capture and live captions

```
LiveKit track egress (one consenting speaker's microphone)
  -> single-use WebSocket on this server -> 16 kHz mono -> utterances
  -> bounded queue -> admission check -> LocalWhisper workers
  -> storing transaction (same check, under the session lock)
  -> realtime hint (no words) -> clients read GET /calls/{id}/captions
```

- **Seams:** `CaptionAudioSource` (production: `liveKitCaptionAudio`; tests: a fake) and `CaptionEngine` (production: `localCaptionEngine`).
- **Only consenting speakers.** One stream is opened per person who consented, is connected to the call and holds an active join grant. The server asks for that participant's microphone track only.
- **Audio address.** The egress service connects to a random 256-bit address that works once, for at most 20 s, and only while that speaker's capture is open.
- **Withdrawal.** The moment is when the request arrived. In the capturing process the stream is closed and the unfinished sentence cleared before the request is answered. Another process closes its stream at its next tick (1 s). Either way `captionAdmitted` compares the utterance's real capture end with the withdrawal, before the engine hears it and again before it is stored. A slow engine changes nothing.
- **Never unsupervised.** Every end closes the audio source, also while it is still opening. If the database does not answer, capture stops. If the ticks stop altogether, capture ends by itself 15 s after the last confirmation. A failed provider stop is retried; meanwhile the socket is closed and its address refused.
- **Ends.** When captions are stopped, the call ends or a guest joins, words already captured are still transcribed (at most 60 s). Every other end discards them.
- **Ownership.** One process captures a session, under a 15 s lease. A session nobody captures for 60 s ends with `capture_unavailable`.
- **Lost hints.** Clients also poll during the whole call: every 4 s while captions are on, every 10 s while they look off. A screen therefore cannot keep showing "off" while captions run.

| Bound | Value |
|---|---|
| Sessions per process | 4 (`CAPTIONS_MAX_SESSIONS`) |
| Speakers per session | 32; people beyond that are not captured and a warning is logged |
| Audio per utterance | 10 s |
| Queued utterances per process | 32 (about 10 MB) |
| Engine runs at once | 2 (`CAPTIONS_CONCURRENCY`), 45 s each |

A full queue drops the newest utterance. Drops and engine failures are counted as `gaps`, and clients say that some speech is missing.

## T045.03: speakers, times and corrections

- The speaker is the user of the server-minted join grant. Nothing is derived from the audio.
- Times are milliseconds from the session start.
- The speaker, or the person who started the captions, can correct a line. Each text is kept as a revision with its editor. A stale revision is 409. The audit row holds hashes and revision numbers, never text.

## T045.04: retention and accessibility

- `RunCaptionRetention` runs in the existing media cleanup job. It deletes segments and revisions when the retention ends and writes an audit row. Reads are refused from the expiry itself, before the job runs. The session row and consent ledger stay; they hold no speech.
- The person who started the captions can delete the transcript earlier.

| | Web | Mobile |
|---|---|---|
| Text size | 16, 20, 28, 36 px | The same, in points |
| Colors | Standard, yellow on black, black on white; all at least 7:1 (tested) | The same |
| Screen reader | `role="log"`, focusable; not announced unless the person turns it on, so it does not talk over the call | Only the newest line is a live region, same opt-in |
| Language | `lang` per line | `accessibilityLanguage` per line |
| Keyboard | Native buttons and selects; the caption log scrolls by keyboard; Escape in a correction closes only the editor | Not applicable |

The display choice is kept per device and forgotten at sign-out (`caption_display` scope store).

## Access model

| Surface | Allowed |
|---|---|
| `GET /calls/{id}/captions` | State: anyone who may take part in the room's calls. Words: only a person connected to the call now, at most the last 2 minutes and never from before they joined |
| `POST /calls/{id}/captions`, `/stop` | The host, or a company admin who is in the call |
| `POST /calls/{id}/captions/consent` | The person themself, while captions run |
| `GET /conversations/{id}/transcripts`, `GET /transcripts/{id}` | Participants: the host, who started the captions, and people who consented **and** really joined, within their room history window. Also every company admin of that company, with or without access to the room. Re-checked on every read |
| `GET /companies/{id}/transcripts` | Company admins: a list without text |
| `POST /transcripts/{id}/segments/{s}/corrections` | The speaker, or who started the captions |
| `DELETE /transcripts/{id}` | Who started the captions |
| `GET`, `PUT /caption-settings` | Founder, CEO, admin |
| Realtime frame `captions` | People connected to that call, re-checked at delivery; carries ids and a sequence, no words |

Outsiders get the uniform 404. A person who withdraws loses the transcript, as T044 does for recordings.

**Admin reads** are audited per page (`connect_call_transcript_read`) before any text is sent. If the audit row cannot be written, nothing is served. An admin with a part in the call reads as a participant and is not recorded.

Other audit actions: `connect_call_captions_started`, `_consent`, `_ended`, `connect_call_caption_corrected`, `connect_call_transcript_deleted`, `connect_captions_setting`.

The rules that T044 owns are in one file, `call_captions_access.go`. They restate T044's uncommitted `call_recording_policy.go` and become calls to it at the merge.

## Read contract for T046 (E024)

`backend/platform/transcript_contract.go` is the only way other code reads a transcript. `TranscriptSegment`, `TranscriptSnapshot`, `transcriptTextHash` and the `transcriptStore` methods are unchanged since `c5b87abd`. What changed is meaning:

- A withdrawal leaves earlier segments `granted`, with their text. Only a segment that reached past the withdrawal becomes `withdrawn` and loses its text.
- `transcriptSourceChanged` fires, in the same transaction, for every correction, deletion and expiry, and on a withdrawal only for segments that lost their text.
- `CanRead` and `ForCall` now also allow company admins. Code that shows transcript text must first call `auditTranscriptRead`.

## Configuration

| Setting | Meaning |
|---|---|
| `CAPTIONS_ENABLED` | `true` turns the feature on |
| `CAPTIONS_COMPANY_IDS` | Approved companies, comma separated, or `*` |
| `CAPTIONS_AUDIO_URL` | Private `ws://` or `wss://` address of **this server process**, as the egress service reaches it. Public addresses are refused |
| `CAPTIONS_AUDIO_RATE`, `CAPTIONS_AUDIO_CHANNELS` | PCM format of track egress, default 48000 and 2 (read from the public egress source; confirm in the lab) |
| `INTELLIGENCE_PYTHON`, `INTELLIGENCE_WHISPER_SCRIPT`, `INTELLIGENCE_WHISPER_MODEL`, `INTELLIGENCE_SCRATCH_ROOT` | The existing Whisper settings. Ollama is not needed |

With several replicas, each needs its own `CAPTIONS_AUDIO_URL`: an audio address is known only to the process that created it. The egress service must be allowed to connect to private addresses.

## Migration 98

`98_call_captions` adds five tables and changes no existing one. Up and down are mirrored in `encore/api/migrations`. Its state check and six links to existing tables are added `NOT VALID` and registered in `online.go`.

## Test results

**Current rules, commit `6f27f76a`** (later commits change documents only). Docker `golang:1.26`, SQLite.

| Run | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test ./platform -run 'Caption\|Transcript\|Migration98\|RealtimeFrameTypes\|EventKind\|OnlineConstraint\|OnlineIndex'` | Pass. Two tests skip because they need PostgreSQL, one of them `TestMigration98DownUpOnPostgres` |
| The two deletion tests and the three withdrawal tests, `-count=20` | 20 of 20 each |
| `TestRevocationMatrix`, 10 of its rows: none, role_change_relogin, removal, room_epoch and public_unban, as member and as admin | Pass |
| Web `tsc` and the 6 touched test files (on `bece2b0d`, same client code) | Clean; 85 passed |
| Mobile `tsc` and the 6 touched test files (on `bece2b0d`, same client code) | Clean; 82 passed |

One rerun was needed: on `bece2b0d`, `TestCaptionWithdrawalCutsByCaptureTime` failed because a burst of audio got an end time in the future and was dropped. `6f27f76a` fixes the end time.

**Older runs, commit `dace2afa`, before the rules of 2026-12-17:**

| Run | Result |
|---|---|
| `go test -short ./...` | One failure, the known ffmpeg one (`TestIntelligenceVoiceBoundsAndCleanup`) |
| `TestRevocationMatrix`, all rows, SQLite | Pass |
| New tests and migration 98 down, up, down, up on PostgreSQL 18 | Pass |
| `TestNativeVersionedUpgradeRunner`, PostgreSQL | Fails with "noncontiguous migration version 96", the expected number gap; it stops before 98 |
| Full vitest | Web 1173 passed, mobile 1275 passed |

**Still to run on the final commit:** Go `-short`; the full matrix on SQLite and PostgreSQL (it has never passed on PostgreSQL here); the new tests, migration 98 and the 20 repeats on PostgreSQL; the new tests with `-race`; full web and mobile vitest.

**Matrix columns:** `caption_start`, `caption_state`, `caption_consent`, `caption_hint`, `transcript_read`, `transcript_correct`, `transcript_company`, `caption_settings`, `caption_cross_tenant`. A REST deny must be a real 401, 403 or 404. `caption_hint` also fails if a hint is sent without an active join grant under the actor's current membership.

## Pending lab

- Real Whisper: accuracy per language, latency, and running it at the configured concurrency.
- The real `--languages` output on the pinned engine.
- Real LiveKit track egress to the audio address: PCM format, mute behaviour, reconnects, track replacement.
- The withdrawal cut on real media. Capture time is taken when audio arrives, so network delay makes speech look slightly later than it was. That can drop words said just before a withdrawal, but not keep words said after it.
- Captions together with real guests (T037) and a device move (T033).
- Real screen readers (NVDA, VoiceOver, TalkBack) and physical phones.
- QA-045-01, QA-045-02, E023 and E024 as written, with real calls.
