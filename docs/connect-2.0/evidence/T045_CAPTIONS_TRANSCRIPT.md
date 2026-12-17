# T045 evidence: live captions and transcript

Scope: T045.01 to T045.04, with the automated parts of QA-045-01, QA-045-02, E023 and E024. Branch `c2/t045`, early start from `c2/t044` at `b8445f1`. Acceptance criterion: "captions visible and transcript linked to permitted occurrence".

Everything here was checked with a **fake speech engine, fake audio and stand-ins for the LiveKit API**. No real speech was transcribed. Real accuracy, latency, audio and devices are listed under [Pending lab](#pending-lab).

## T045.01: engine, languages and policy

- **Engine:** the self-hosted Whisper integration already used for voice notes (`LocalWhisper`, `backend/tools/whisper_transcribe.py`): faster-whisper 1.2.1, the pinned `tiny` model, offline, as a local process. No setting names a cloud service, and there is no network call in the transcription path.
- **Languages** come from the loaded model. The script's new `--languages` option prints `WhisperModel.supported_languages` after the same version and file-hash checks as `--verify`; the server offers and accepts only those codes. Supported does not mean accurate: quality per language is pending lab.
- **Fail closed:** without a verified engine, an audio source and an approved company, the status says `available: false` and a start answers 503 `captions_unavailable`.

Policy as implemented (T002.03 and the decisions of 2026-12-16):

| Rule | Implementation |
|---|---|
| Off by default; who may start | Only the call's host, by the T044 rule `meetingCanRecord` |
| Consent | Per person and captions session. Consent to be recorded is **not** consent to be transcribed |
| Declining | The person stays in the call; their audio is never requested, sent to the engine or stored |
| Withdrawing | Capture stops, held audio is dropped, stored text is withheld from everyone for good |
| Tenant | Deployment allowlist `CAPTIONS_COMPANY_IDS`, plus a switch for founder, CEO and admin. Switching off ends running captions |
| Retention | The recording retention (`recordingRetention`, 90 days), fixed on the session when it starts |

## T045.02: capture and live captions

```
LiveKit track egress (one consenting speaker's microphone)
  -> single-use WebSocket on this server -> 16 kHz mono -> utterances
  -> bounded queue -> LocalWhisper workers -> storing transaction
  -> realtime hint (no words) -> clients read GET /calls/{id}/captions
```

- **Seams:** `CaptionAudioSource` (production: `liveKitCaptionAudio`; tests: a fake) and `CaptionEngine` (production: `localCaptionEngine`).
- **Only consenting speakers.** One stream is opened per person who consented, is connected to the call and holds an active join grant. The server asks for that participant's microphone track only.
- **Audio address.** The egress service connects to a random 256-bit address that works once, for at most 20 s, and only while that speaker's capture is open.
- **Withdrawal.** In the same process the stream is closed before the request is answered and a running transcription is killed. A different process notices at its next tick (1 s). In both cases nothing can be stored: the storing transaction re-checks the lease, session state, company switch and the exact consent version.
- **Ends.** When the host stops or the call ends, words already captured are still transcribed (at most 60 s). Every other end discards them.
- **Ownership.** One process captures a session, under a 15 s lease. A session nobody captures for 60 s ends with `capture_unavailable`.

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
- The speaker or the host can correct a line. Each text is kept as a revision with its editor. A stale revision is 409. The audit row holds hashes and revision numbers, never text.

## T045.04: retention and accessibility

- `RunCaptionRetention` runs in the existing media cleanup job. It deletes segments and revisions when the retention ends and writes an audit row. Reads are refused from the expiry itself, before the job runs. The session row and consent ledger stay; they hold no speech.
- The host can delete a transcript earlier.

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
| `POST /calls/{id}/captions`, `/stop` | The host |
| `POST /calls/{id}/captions/consent` | The person themself. Agreeing needs a running session; withdrawing works until the transcript is deleted |
| `GET /conversations/{id}/transcripts`, `GET /transcripts/{id}` | The host, and people who consented **and** really joined the call, within their room history window. Re-checked on every read |
| `POST /transcripts/{id}/segments/{s}/corrections` | Of those readers: the speaker or the host |
| `DELETE /transcripts/{id}` | The host |
| `GET`, `PUT /caption-settings` | Founder, CEO, admin |
| Realtime frame `captions` | People connected to that call, re-checked at delivery; carries ids and a sequence, no words |

Outsiders get the uniform 404. Audit actions: `connect_call_captions_started`, `_consent`, `_ended`, `connect_call_caption_corrected`, `connect_call_transcript_deleted`, `connect_captions_setting`.

## Read contract for T046 (E024)

`backend/platform/transcript_contract.go` is the only way other code reads a transcript. A segment has a stable id, a revision, its session, call and occurrence, the speaker's user id, start and end, the text, the SHA-256 of that text, and the consent state. A withdrawn segment stays listed without text or hash, so a recap built on it can be recognised as stale. `transcriptStore` matches T046's `TranscriptSource`. `transcriptSourceChanged` is called in the same transaction as every correction, withdrawal, deletion and expiry.

## Configuration

| Setting | Meaning |
|---|---|
| `CAPTIONS_ENABLED` | `true` turns the feature on |
| `CAPTIONS_COMPANY_IDS` | Approved companies, comma separated, or `*` |
| `CAPTIONS_AUDIO_URL` | Private `ws://` or `wss://` address of **this server process**, as the egress service reaches it. Public addresses are refused |
| `CAPTIONS_AUDIO_RATE`, `CAPTIONS_AUDIO_CHANNELS` | PCM format of track egress, default 48000 and 2 (read from the public egress source; confirm in the lab) |
| `INTELLIGENCE_PYTHON`, `INTELLIGENCE_WHISPER_SCRIPT`, `INTELLIGENCE_WHISPER_MODEL`, `INTELLIGENCE_SCRATCH_ROOT` | The existing Whisper settings. Ollama is not needed |

With several replicas, each needs its own `CAPTIONS_AUDIO_URL`: an audio address is known only to the process that created it. The egress service must be allowed to connect to private addresses.

## Migration 100

`100_call_captions` adds five tables and changes no existing one. Up and down are mirrored in `encore/api/migrations`. Its state check and six links to existing tables are added `NOT VALID` and registered in `online.go`.

## Test results

_To be filled from the final runs._

## Pending lab

- Real Whisper: accuracy per language, latency, and running it at the configured concurrency.
- The real `--languages` output on the pinned engine.
- Real LiveKit track egress to the audio address: PCM format, mute behaviour, reconnects, track replacement.
- How fast capture stops on real media after a withdrawal, in one process and across replicas.
- Real screen readers (NVDA, VoiceOver, TalkBack) and physical phones.
- QA-045-01, QA-045-02, E023 and E024 as written, with real calls.
