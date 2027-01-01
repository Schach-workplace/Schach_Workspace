# Meeting minutes (MoM) for every meeting

Written 1 Jan 2027. Status: decisions taken (part 4), work started with M0.
Branch for the work: `meeting-minutes` (from `test`, commit c838386f). Nothing here is on `main`.

Goal: after every meeting the people who took part get the minutes as text: what was agreed, the next steps, and the full written record of what was said. The text is made on our own servers with faster-whisper. No audio and no text goes to another company.

## 1. What the code has today

| Part | State | Where |
|---|---|---|
| faster-whisper | In the server since T045, version 1.2.1, model "tiny", CPU only. A new program is started for every sentence, so the model is loaded again each time | `backend/tools/whisper_transcribe.py`, `backend/platform/intelligence_whisper.go`, `Dockerfile` stage `intelligence` |
| Live captions | Work. Audio of each person who agreed is taken from LiveKit, cut into sentences, sent to Whisper, stored with speaker and time | `backend/platform/call_captions*.go` |
| Transcript | The stored captions of one meeting. Read, correct, delete, expiry | `call_transcripts.go`, `transcript_contract.go` |
| Recap | A person chooses up to 200 sentences, the local model (Ollama, qwen3:4b) writes a draft, the person approves it, next steps become tasks | `meeting_recap*.go`, mobile `features/meetings/result/`, web `communication/MeetingRecap.tsx` |
| Recording | Video file through LiveKit egress, own consent, not used for text | `call_recording*.go` |
| Storage | Transcript and recap count as "Meeting notes" in the 5 GB of the person who started them | `personal_storage.go` |

Why there are no minutes for every meeting today:

1. Captions start only when the host presses a button. Nobody does, so most meetings have no text.
2. Every person is asked in every meeting.
3. Captions stop when a guest joins.
4. When the computer is busy, sentences are dropped (counted as "gaps"). Fine for live captions, wrong for minutes.
5. The model "tiny" is weak, above all for Hindi, Marathi and mixed speech.
6. A recap covers at most 19,000 characters and needs a person to choose the parts. An hour of talk has about 50,000.
7. It is not known whether the live server has captions, the local model or recordings switched on at all (check 1 in part 6).

Open meeting fixes: branch `fix/meeting-admission` has 11 commits (guest admission, calls with a closed app, lost connection) that are only on this computer. They fit onto today's code with one conflict, in a test file. They go in first (M0).

## 2. Architecture

```
Meeting starts
   │  rule: the company allows minutes and the meeting has "Take minutes" on
   ▼
Minutes session starts by itself ── notice in the meeting + each person's choice
   ▼
Microphone of every person who agreed (LiveKit track, as captions do today)
   ▼
Cut into sentences (existing segmenter)
   ▼
Waiting line on disk  ◄── new: nothing is dropped when the computer is busy
   ▼
Speech service (new container: faster-whisper, model loaded once, private network, no internet)
   ▼
Transcript in the database (existing tables: speaker, time, language, text)
   ▼  meeting over and waiting line empty → transcript complete
Minutes job (new): whole transcript in parts → local model → what was agreed, next steps, each with its source sentences
   ▼
Draft minutes → the host gets "Minutes are ready" → reads, corrects, shares
   ▼
People of the meeting read the minutes; next steps become tasks (existing)
```

Design choices and the reason for each:

| Choice | Reason |
|---|---|
| Keep capture per person from LiveKit, not the mixed recording | Speaker names are right without guessing. Consent per person keeps working. No recording is needed |
| One session type with a purpose: `captions` or `minutes` | One runtime, one consent rule, one transcript store. Minutes add the waiting line and the automatic start |
| Speech service as its own container | The model is loaded once (large models need many seconds to load). It can get its own CPU and memory limit, so calls stay smooth. It can move to a stronger machine later by changing one address |
| The app reaches it only on a private address | Same rule as today for Ollama: no audio leaves our servers. A public address is refused at start |
| Waiting line on disk, with limits | An hour of speech is about 115 MB as raw 16 kHz sound. Files are private, deleted right after they are written down, swept after a crash. Over the limit: counted as a gap, shown in the minutes |
| Minutes reuse the recap tables and screens | Review, approval, recipients, tasks and storage already exist and are tested. New: origin `auto`, the whole transcript as source, a merge step for long meetings |
| A person shares the minutes (default) | A wrong sentence from the computer must not go out as a company record. Changeable by decision 2 |
| Without the local model the minutes are the written record only | The feature still gives text. The state says so |
| Everything behind switches, off at first | `MINUTES_ENABLED`, list of companies, company setting, per meeting. Switch off needs no new release |

Limits that stay: audio is never stored after it is written down; guests are not captured (first version); a person who says no is not captured and the minutes say that speech is missing; text is deleted with the recording retention.

Known risks, said plainly:

- Accuracy. Whisper is good for clear English, weaker for Hindi and Marathi, and weak for mixed speech, site noise and several people on one phone. M1 measures it with real samples before anything is promised.
- Computer power. A large model on CPU can be slower than the talk. Then minutes arrive later, not wrong. The live server's size decides the model (check 1).
- The model for the summary is small (qwen3:4b). It can miss or invent a point. That is why the source sentences are shown under each point and a person shares.

## 3. Milestones, tasks, subtasks

Rules for the work: one task = one small commit on `meeting-minutes`. Two agents never change the same file. The main session runs the checks and commits. Help articles, design skill and tests go in the same commit as the change. No test is removed or weakened.

### M0 Ground

| Task | Subtasks | Done when |
|---|---|---|
| M0-T01 Server size | Owner runs `cap.sh` on live and test (read only). Note cores, memory, switches | Numbers are in `DECISIONS.md`; model candidates chosen |
| M0-T02 Meeting fixes in | Branch `meeting-minutes`; merge `fix/meeting-admission`; resolve `mobile/src/features/guests/GuestListSheet.test.tsx`; type check, lint, app and web tests, server tests in Docker, help check | All local checks pass; pushed to `test`; GitHub green |
| M0-T03 Push test that fails now and then | E11 in `frontend/e2e/pwa-push-simulation.spec.ts` failed on main (1 Jan) and on test (c838386f), passed on repeat. Find the cause. No longer waiting time, no skip | Cause written down and fixed, or proven to be the test machine; 30 runs in a row pass |
| M0-T04 Test server follows `test` | It still has the code of 29 Dec. Read its update setup with a script, correct it | test.work.schachengineers.com shows the newest `test` commit |

### M1 Speech service

| Task | Subtasks | Files |
|---|---|---|
| M1-T01 Service | `speech_server.py`: model loaded once; `GET /health`, `GET /languages`, `POST /transcribe` (16 kHz sound in, text with times out); same version and file checks as today; limit of parallel runs; offline settings; Python tests with a sample | `backend/tools/` |
| M1-T02 Container | Dockerfile stage `speech`; `deploy/compose.speech.yaml` with private network, CPU and memory limit, read-only model folder with the SELinux label; docs | `Dockerfile`, `deploy/`, `docs/deploy/` |
| M1-T03 Server talks to it | `httpCaptionEngine` beside the old one; `SPEECH_URL` must be private; time limits; one retry; unavailable when it does not answer; tests with a fake service | `backend/platform/call_captions_engine.go` + new file |
| M1-T04 Model choice | Measure script; samples in English, Hindi, Marathi, mixed; table of speed and of mistakes counted by a person; names of the invited people and projects as hints; checksums of the chosen model | `scripts/speech-bench/`, `docs/meeting-minutes/MODEL.md` |

### M2 Capture for minutes

| Task | Subtasks | Files |
|---|---|---|
| M2-T01 Database | Migration 133: session `purpose` and `pending`; company `minutes_enabled`; meeting `take_minutes`; table for the remembered choice; same file for encore; mirror and up-down-up tests | `backend/migrations/`, `encore/api/migrations/`, models |
| M2-T02 Waiting line | Sentences wait on disk when the service is busy; limits per meeting and in total; emptied after the meeting; "complete" only when empty; sweep after a crash; tests for race, takeover by another process, full disk | `call_captions_runtime.go` + `call_minutes_spool.go` |
| M2-T03 Start and stop | Starts with the meeting call; host can stop and start; guests allowed in the meeting but never captured; notice in the room; audit entry | `call_minutes.go`, `call_captions.go`, `call_captions_access.go` |
| M2-T04 No question | Company mode `policy`: the server writes the consent rows for every connected person of the company; sign and notice; guests never captured; status for the clients | `call_minutes_consent.go` |
| M2-T05 Keeping and deleting | Expiry also clears the waiting line; storage is charged to the organiser; delete for everyone | `call_recording_expiry.go`, `personal_storage.go` |

### M3 Minutes text

| Task | Subtasks | Files |
|---|---|---|
| M3-T01 Job | Kind `meeting_minutes`; starts when the transcript is complete; whole transcript in parts (existing part logic); merge step for many parts; limit 4 hours; repeat on failure; new prompt version | `meeting_minutes_job.go`, `meeting_recap_generate.go` |
| M3-T02 One read model | `GET /calls/{call}/minutes`: state (off, nobody agreed, writing, draft, shared, failed), progress, reason, ids; `POST …/minutes/retry`; recap `origin` auto or person | `meeting_minutes.go`, `meeting_recap.go` |
| M3-T03 Share by itself | The server approves the draft for everyone who took part; mark "not checked by a person" until the host corrects it; notification, push and room message "Minutes are ready" | `meeting_minutes.go`, notification files |
| M3-T04 Text file | `minutesText`: title, date, people, what was agreed, next steps, full record; copy, share, save as .txt | `shared/communication/storage.ts` |
| M3-T05 Without the local model | State "written record only"; no failed job | `meeting_minutes.go` |

### M4 Screens, help, texts

| Task | Subtasks |
|---|---|
| M4-T01 Shared | `shared/communication/meetingMinutes.ts`: types, paths, words for every state; tests |
| M4-T02 App, in the meeting | "Minutes on" sign; row in the tools sheet for the host; weak network |
| M4-T03 App, after the meeting | Row on the meeting page and the result page for every state; notification opens it; switch "Take minutes" in New meeting |
| M4-T04 App, settings | Company switch for admins |
| M4-T05 Website | The same four places |
| M4-T06 Guests | Notice on the guest pages of app and website |
| M4-T07 Words | Help articles (new: minutes of a meeting; changed: recap, captions, recording, storage); privacy page; Google Play data paper; design skill and its pictures |

Screens follow the nearest approved screen of the design (result page, caption sheets, tools sheet). Each new state is shown to the owner as a screenshot before M5 ends.

### M5 Proof

| Task | What is proven |
|---|---|
| M5-T01 | Server tests on SQLite and PostgreSQL, with the race detector |
| M5-T02 | Whole chain on this computer: LiveKit, speech service, local model, two browsers that play sample speech as microphone; minutes appear; time measured |
| M5-T03 | App flows on the emulator (agree, say no, ready, share, off); 390, 360 and 200 % text |
| M5-T04 | Fault drills: service stops in a meeting, server restarts in a meeting, disk full, model missing, a person withdraws, a guest joins, 3-hour meeting, two meetings at once |
| M5-T05 | Website flows in the browser test |
| M5-T06 | Virtual iPhone: the same short flow |
| M5-T07 | Review of the whole change by a second agent; security check (no audio outside, private address only, rights on every route) |

### M6 Release

| Task | Who | Done when |
|---|---|---|
| M6-T01 Test server | Owner runs scripts | Minutes work on test.work with the owner's own test meetings for two working days |
| M6-T02 Live server prepared | Owner runs scripts | Model files copied and checked, memory limits set, all switches still off, backup made |
| M6-T03 To `main` | Owner merges the pull request `test` → `main` at a quiet time | GitHub green, live check script green |
| M6-T04 Switch on | Owner | First one company, watch a day, then the other |
| M6-T05 Way back | — | Switch off works without a release; the database step down was tested |
| M6-T06 Apps | — | Android build with the minutes screens; Google Play file; iPhone build |

## 4. Decisions of the owner (1 Jan 2027)

1. Minutes are taken directly. Nobody is asked. The meeting shows a sign "Minutes on" and guests are not written down.
2. Everybody who took part gets the minutes by itself, marked as not checked by a person.
3. Meetings only.
4. Summary in English, the full record as spoken.

Details and all contracts: `docs/meeting-minutes/DECISIONS.md`.

## 5. How agents do the work

- Waves. Tasks in one wave touch different files and run at the same time; the main session checks and commits after each wave.
- Wave A: M0-T02, M0-T03, M1-T01, M1-T04 (script only).
- Wave B: M1-T02, M1-T03, M2-T01.
- Wave C: M2-T02, M2-T04, M4-T01, M3-T04.
- Wave D: M2-T03, M2-T05, M3-T01.
- Wave E: M3-T02, M3-T03, M3-T05.
- Wave F: M4-T02 to M4-T07 (app and website side by side).
- Wave G: M5, then M6.
- Each agent gets: the task row, the files it owns, the tests to write, and what it must not touch. Server and shared code by general agents, app screens by `mobile-builder`, tests by `mobile-tester`, the end check by `mobile-reviewer`.

## 6. Needed from the owner

1. Output of `cap.sh` on the live server and on the test server.
3. Three to five real sample recordings (English, Hindi, Marathi, mixed), from people who agreed, for M1-T04.
4. A yes before anything is merged to `main` or switched on for a company.
