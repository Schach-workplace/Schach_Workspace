# T045 report: live captions and transcript

Branch `c2/t045`, from `c2/t044` at `b8445f1`. Evidence doc: `docs/connect-2.0/evidence/T045_CAPTIONS_TRANSCRIPT.md` (design, access model, settings, pending lab).

## What was built

**T045.01 Engine, languages, policy.** `localCaptionEngine` wraps the existing `LocalWhisper`. The script has a new `--languages` option that prints the loaded model's own list. Captions need `CAPTIONS_ENABLED`, approved companies, a private audio address and a verified engine; otherwise they are unavailable (503) and nothing is captured.

**T045.02 Streaming and storing.** `captionRuntime` leases a session, opens one audio stream per consenting connected speaker, cuts utterances, transcribes them with bounded workers and stores them under a re-check of lease, state, company switch and consent version. `liveKitCaptionAudio` is the LiveKit track egress source. The realtime frame `captions` carries ids only.

**T045.03 Speakers, times, corrections.** The speaker is the user of the join grant. Corrections are revisions with an editor and an audit row without text.

**T045.04 Retention and accessibility.** Retention follows `recordingRetention()` in the media cleanup job. Web and mobile share the caption feed, words, sizes, colors and announcement choice.

## Files

- Backend, new: `call_captions.go` (rules, REST), `call_captions_runtime.go`, `call_captions_segmenter.go`, `call_captions_engine.go`, `call_captions_livekit.go`, `call_captions_models.go`, `call_transcripts.go`, `transcript_contract.go`, `realtime_captions.go`, migration `100_call_captions`.
- Backend, small edits: `call_lifecycle.go` (end captions with the call), `communication_runtime.go`, `communication_event_kinds.go`, `conversations.go`, `realtime_gateway.go`, `realtime_presence.go`, `server.go`, `migrations/online.go`, `tools/whisper_transcribe.py`.
- Shared: `callCaptions.ts`, `realtime.ts`, `events.ts`, `scopeStores.ts` and their cases.
- Web: `CallCaptions.tsx`, `CallTranscripts.tsx`, `callCaptionsClient.ts`; wired in `CallRoom.tsx`, `Calls.tsx`, `IncomingCallHost.tsx`.
- Mobile: the same three names; wired in `Calls.tsx`, `NativeConversation.tsx`.

## Test results

RESULTS

## Merge notes

1. **T044.** Captions use only these names from T044: `meetingCanRecord`, `recordingHostAllowed`, `recordingSubjectStates`, `recordingRetention()`, `LiveKitRecordingEgress.call` and `.Stop`. All still exist with the same signatures on `c2/t044` at `2d417d8`. I removed the duplicate `errorCode` helper from `call_recording_test.go`; T044 removed it too.
2. **T046.** Take `transcript_contract.go` from this branch whole. Then set `options.Transcripts = transcriptStore{}` and replace the body of `transcriptSourceChanged` with a call to `markMeetingRecapsStale` (same signature and reason strings). Not compiled together yet.
3. **T039.** Host rules change in `meetingCanRecord` only.
4. **T051.** Retention holds are not implemented here, as in T044: `RunCaptionRetention` needs the hold check. The company switch (`connect_caption_settings`) is a candidate for the admin policy page.
5. **T037.** Guests must stay excluded from `POST .../captions`, consent, live words and transcripts (T002.02).
6. Migration 100 leaves a gap after 96. Renumbering also changes `online.go` (7 entries), both mirrors and the two migration tests.

## Decisions for the product owner

- T002.03 says the host **or a company admin** may start captions, and that participants **and admins** may read transcripts. I followed T044's stricter rule: host only to start, host and consenting participants to read.
- A person who withdraws has their earlier text hidden for good. It stays stored until the retention ends; it is not erased at once.
- A correction by the host changes words attributed to someone else. Clients show who corrected the line and what the engine heard.
