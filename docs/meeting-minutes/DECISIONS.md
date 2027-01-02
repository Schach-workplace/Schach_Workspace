# Meeting minutes: decisions and contracts

## Decisions of the owner, 1 Jan 2027

| # | Question | Answer |
|---|---|---|
| 1 | How people agree | Minutes are taken directly. Nobody is asked and nobody gives permission |
| 2 | Who gets the minutes | Everybody who took part, by itself, as soon as they are written |
| 3 | Which talks | Meetings only (planned and instant). Not group calls, not calls between two people |
| 4 | Language | "What was agreed" and "Next steps" in English. The full record in the language each person spoke |

Decisions for the release, 2 Jan 2027: finished work goes to the branch `test`; `main` only after a new yes of the owner. When minutes go live, they are switched on for both companies at the same time.

How decision 1 is built:

- No question, no "No" button, no "Stop for me" for people of the company. The company's switch decides (`minutes_mode = policy`).
- The meeting still shows a small sign "Minutes on", and the room gets one notice line. This is information, not a question. Reasons: Google Play asks for a clear notice when an app takes speech; our own privacy page says people are told; and a hidden record of what people say is against the law in many places.
- Guests (people from outside, who join by link) are not written down in the first version. Their join page says that minutes are taken in this meeting.
- The company should add one sentence to its staff rules: meetings in Workspace are written down.
- The minutes are marked "Written by the computer. Not checked by a person." until the host corrects them.

## Names

- In the app and on the website the word is **Minutes**. The old word "Recap" is replaced where it means the result of a meeting.
- In the code the recap tables stay. A recap has `origin`: `auto` (minutes written by the computer) or `person`.

## Server switches

| Setting | Meaning | Default |
|---|---|---|
| `MINUTES_ENABLED` | Minutes exist on this server | `false` |
| `MINUTES_COMPANY_IDS` | Companies that may use them; empty = all | empty |
| `SPEECH_URL` | Address of the speech service. Must be private (loopback, private range or a single-label container name) | empty = old per-sentence program |
| `SPEECH_TOKEN` | Shared secret between server and speech service | empty |
| `MINUTES_SPOOL_ROOT` | Folder of the waiting line, mode 0700 | `<INTELLIGENCE_SCRATCH_ROOT>/minutes` |
| `MINUTES_SPOOL_MAX_BYTES` | Limit of the waiting line in total | 4 GiB |

Company setting (existing route `caption-settings`): `minutesEnabled` (admins), default off until the company's admin switches it on.
Meeting: `takeMinutes`, default true.

## Speech service (container `speech`)

Plain HTTP on a private network. Python, faster-whisper. The model is loaded at start, rests when nobody speaks, and comes back with the next sentence. `/health` stays 200 while it rests.

| Route | In | Out |
|---|---|---|
| `GET /health` | — | `200 {"ok":true,"identity":"faster-whisper/<version>/<model name>/<first 12 of model.bin sha256>","workers":2}`; `503` while the model loads |
| `GET /languages` | — | `200 {"languages":["en","hi",…]}` |
| `POST /rest` | — | `200 {"resting":true}`: the model is out of the memory. `false`: somebody is heard, or it always stays |
| `POST /transcribe?language=<code or empty>` | body: sound, 16 kHz, mono, signed 16 bit little endian, at most 30 s (960,000 bytes). Header `X-Speech-Hints`: percent-encoded names and words, at most 1,000 characters, optional. Header `X-Speech-Clips`: the sentences in the sound, optional, see below | `200 {"language":"hi","text":"…","startMs":0,"endMs":4210}` |

Errors are `{"error":"<code>"}`: 400 `invalid_audio` (also without `Content-Length`), 400 `invalid_language`, 400 `invalid_clips`, 401 `unauthorized`, 404 `not_found`, 405 `method_not_allowed`, 413 `too_long`, 429 `busy` (all workers busy for more than 90 s, or 32 requests already wait), 500 `failed`, 503 `not_ready` (the model loads for the first time, or could not come back after a rest).
What the server does with a code:

| Code | Meaning for the sentence |
|---|---|
| 429 | It waits for the running pass to end. This is no try, and the pause does not grow |
| 500 and other 5xx, no answer in 4 minutes | One try failed. It is tried again later |
| 401, 403, 404, 405, 503, broken connection | The service is away or set up wrongly, for example with another secret. The sentence is kept, nothing more is sent, and the server asks `/health` until all is right |
| 400, 413 and the rest | Final |

**Several sentences in one request.** `X-Speech-Clips: 0-22400,38400-107200` gives the first sample and the one after the last of each sentence: numbers only, in order, no overlap, at most 40. Anything else is 400 `invalid_clips`. The answer then has one more field, `"clips":[{"text":"…","startMs":0,"endMs":1350},…]`, one for each sentence, with times that count from its own start. Without the header nothing changes. Each piece of text of the model belongs to exactly one sentence: one that fills more than one goes to the first, else the largest overlap counts. An empty text means: nothing was said there.
One request has one language. It is chosen from all its sound. This is the price of sending sentences together when a person mixes Hindi and English; choosing for each sentence would take a whole pass each.
The service looks between two passes of the model whether its caller is still there, and drops the work if not. One process of the server never has more requests open than `workers`, live captions included.
Hints longer than 1,000 characters are cut. `language` must be a code from `/languages`.
With `SPEECH_TOKEN` set, every request needs `Authorization: Bearer <token>`, `/health` and `/languages` too.
The service never opens a connection to the outside, never downloads a model, and refuses to start when a model file does not match its recorded checksum.

## Database (migration 133)

| Table | New column | Meaning |
|---|---|---|
| `connect_caption_sessions` | `purpose varchar(16) not null default 'captions'` | `captions` or `minutes` |
| `connect_caption_sessions` | `pending bigint not null default 0` | Sentences waiting on disk |
| `connect_caption_sessions` | `unheard boolean not null default false` | The minutes run, but no sound of anybody reaches the server |
| `connect_caption_settings` | `minutes_enabled boolean not null default false` | Company switch |
| `connect_caption_settings` | `minutes_mode varchar(16) not null default 'policy'` | `policy` (nobody is asked). `ask` is kept for later |
| `connect_meetings` | `take_minutes boolean not null default true` | Switch of one meeting |
| `connect_meeting_recaps` | `origin varchar(16) not null default 'person'` | `auto` or `person` |

Index `connect_meeting_occurrences_call (company_id, call_id) where call_id <> ''`: the worker looks every few seconds for the meeting of each running call.

A minutes session is one caption session with `purpose = minutes`. Live captions and minutes may run at the same time: at most one active session per call **and purpose** (the unique index of migration 98 is made again in 133). `connect_caption_consents.source` also allows `policy`.
Consent rows are written by the server for every company member who is connected, with `source = policy`.

## Routes for the clients

All under `/api/companies/{cid}`.

| Route | Who | Answer |
|---|---|---|
| `GET /calls/{call}/minutes` | People of the meeting | The read model below |
| `POST /calls/{call}/minutes/stop` | Host | Stops writing for this meeting |
| `POST /calls/{call}/minutes/start` | Host | Starts again |
| `POST /calls/{call}/minutes/retry` | Host | Writes the summary again after a failure |
| existing recap and transcript routes | as today | The text itself |

The host can move a running call to the next meeting. Each of the two meetings has minutes of its own then. So all four routes take `?occurrence=<id>`: the minutes of that meeting in this call. Without it the answer is about the meeting that the call runs for now, or ran for last. An occurrence that never used the call is 404.

Refusals of `start` and `stop` (409): `minutes_unavailable`, `minutes_company_off`, `minutes_deleted`, `minutes_too_long` (the first 4 hours are over), `minutes_written` (the summary of this meeting was begun already).

Read model:

```json
{
  "state": "off | unavailable | listening | writing | ready | failed | none",
  "reason": "meeting_switch | company_switch | nobody_spoke | speech | summary | too_long | ''",
  "transcriptId": "", "recapId": "",
  "summary": true, "checked": false,
  "pending": 0, "gaps": 0,
  "startedAt": "", "endedAt": "", "retentionDays": 0,
  "canControl": false
}
```

| State | Meaning | Words for people |
|---|---|---|
| `off` | Switched off for this meeting or this company | "Minutes are off for this meeting." |
| `unavailable` | The server cannot write minutes, or hears nobody in this meeting now | "Minutes are not available." |
| `listening` | The meeting runs and is being written down | "Minutes on" |
| `writing` | The meeting is over, text is still being written | "The minutes are being written." |
| `ready` | Minutes can be read | "Minutes" |
| `failed` | Writing failed | "The minutes could not be written." + "Try again" for the host |
| `none` | Nothing was said by a person of the company | "Nobody spoke. There are no minutes." |

`summary: false` with `ready` means: only the written record, because the local model is not there.

More words, the same in the app and on the website (`shared/communication/meetingMinutes.ts`):

| Where | Words |
|---|---|
| Short label per state | "Minutes off", "Minutes not available", "Minutes on", "Writing the minutes", "Minutes", "Minutes not written", "No minutes" |
| `off` with `company_switch` | "Minutes are off for this company." |
| `listening` | "This meeting is being written down." |
| `ready` | "The minutes are ready." |
| `too_long`, added to listening, writing and ready | "Only the first 4 hours of a meeting are written down." |
| Not checked | "Written by the computer. Not checked by a person." |
| No summary | "Only the written record. The summary could not be made." |
| Lost parts | "1 part could not be written down." / "3 parts could not be written down." |

The answer of `GET …/minutes` is the bare object, not wrapped.

The notice in the meeting (heading "This meeting is being written down"), once for each person and for everybody who joins later, with OK and Leave, like the notice of a recording:

1. "What people of the company say is turned into text on the company's own servers. No sound is kept."
2. "Everybody who takes part gets the minutes after the meeting." For a guest: "What you say as a guest is not written down."
3. "The text is kept until the host deletes it." (`retentionDays` of the read model is 0. Not shown to a guest)

**How long (owner, 2 January 2027): forever.** Recordings still go after 10 days, and other transcripts by the rule for recordings. Minutes have no end date (`expires_at` is empty) and no job deletes them. The rules of a company or a chat for recordings do not change that. Careful when an older server version runs again after a rollback: it does not know this rule and deletes the text of minutes that are older than the time for recordings. Make a copy of the database first.

## Storage

Minutes that the server wrote by itself count for the 5 GB of the **host** of the meeting, under "Meeting notes". The host can download and delete them in My storage. A deleted record is gone for everybody.

## Size rules

- One sentence: at most 10 s today (`captionMaxUtterance`). Unchanged.
- One meeting: at most 4 hours are written down. After that the state says so (`too_long`).
- Waiting line: raw sound is about 115 MB an hour for one speaker. Limit per meeting 1 GiB, in total `MINUTES_SPOOL_MAX_BYTES`. Over the limit a sentence is lost and counted as a gap.
- The summary job reads the whole record in parts of about 4,500 tokens and joins them.

## Capture (M2)

1. **Start by itself.** The caption worker looks every few seconds for live calls that belong to a meeting occurrence (`connect_meeting_occurrences.call_id`) with `take_minutes`, in a company with `minutes_enabled` that `minutesAllowed` accepts. Without a minutes session it makes one. No hook in the join request: a meeting never waits for, or fails because of, minutes.
2. **One session per meeting in a call**, for ever: `retry_key = "minutes:" + callID + ":" + occurrenceID`, `requested_by` = the host of the meeting (so the text counts for the host's storage). "Stop" ends it with the reason `host_stopped`; "Start" makes the same session active again. When the host moves the running call to the next meeting, the session ends in the same commit (`next_meeting`), its summary is written at once, and the next meeting gets its own session, notice, switch and readers. The host of the next meeting cannot read the minutes of the one before.
3. **Who is heard.** Every connected, active member of the company gets a consent row `granted`, source `policy`, and `captured_at` (so everybody who was connected may read the text, also a listener on a stage, who is not heard). Guests get no row and are never heard. A guest in the call does not stop minutes (live captions keep their rule). Breakout rooms are not written down in the first version.
4. **Waiting line on disk.** A finished sentence of a minutes session is a file in `MINUTES_SPOOL_ROOT/<session>/`, mode 0600, written to a temporary name and renamed. The name carries the capture time, so the oldest comes first. Live captions keep their queue in memory and go first when both wait. `pending` is the number of files.
5. **Worker.** Sentences of one session are stored in the order of their time.
   - **Together.** One pass of the model takes about the same time for 1 s and for 28 s of sound. So the worker joins waiting sentences of the same person in the same session, the oldest first, with 1 s of silence, up to 28 s. What others say in between goes into requests of their own. A sentence waits until it is 45 s old, or until 20 s of sound are there. After the meeting nothing waits. Each sentence stays a segment with its own id and times, so nothing is stored twice after a crash.
   - **Tries.** An error that may pass keeps the file; after 20 tries over at least 10 minutes, or on a final error, the sentence is a gap. When the service broke off or has no room for its model, 200 tries are allowed. When a request with several sentences fails for good, each of them gets one more try alone.
   - **Load.** Never more requests than the service has workers, and the oldest sentence gets the first free one. After a slow answer (45 s), a timeout or a 429 there is one request at a time for 5 minutes. A request may take 4 minutes: giving up early only makes the service do the work twice.
   - The file is deleted as soon as its text is stored.
6. **After the end.** The waiting line goes on after the meeting, also after a restart of the server. Nothing older than 24 hours is kept: it is deleted and counted. This happens first, before the database is asked, and also on a server where minutes or captions are switched off. A deleted session deletes its files at once.
7. **Ends:** `call_ended`, `host_stopped`, `company_disabled`, `meeting_switch`, `too_long` (4 hours), `next_meeting`. `capture_unavailable` does not end minutes: capture starts again when the service is back.
8. **Finished** means: state `ended`, no lease, `pending = 0`, and the call is over or runs for another meeting. Only then the summary is written.
9. One notice line in the room when minutes start for the first time in a meeting. It sends no push, like the line "ready": people in the meeting see the sign, and the others have nothing to do.
10. **Lines that break.** A person's audio line that ends while the person is still there is opened again at once; if it breaks again within 3 s, the next try comes after 3 s. The log has `caption audio line broke` with a short reason (`closed`, `closed_<code>`, `connection_lost`, `never_connected`) and never a name. A line that was away for more than 5 s is one gap.
11. **Nobody is heard.** When every line is broken for 30 s, or no process takes the meeting for 1 minute (more than 16 at the same time), the session has `unheard`. The state is `unavailable` then. It goes back to `listening` as soon as one line works. If nothing was written down by the end, the state is `failed` with `speech`, and not "Nobody spoke". People without a microphone do not count.
12. Sound that arrives up to 1.2 s late does not cut a sentence of the minutes in two (live captions: 0.4 s).

## Summary (M3)

1. A worker of its own takes finished minutes sessions. It does not use the jobs of a person (no request, no opt-in of one person), but the same local model and the same checks of the answer (`validateMeetingRecapOutput`).
2. State on the session (added to migration 133): `minutes_state` (empty, `writing`, `done`, `failed`), `minutes_attempts`, `minutes_error`, `minutes_next_at`. A lease makes sure that only one process writes. 8 tries with a growing pause (about 8 hours together, one answer may take 5 minutes), then `failed`; the host can try again. Everybody who took part then gets one update "The text of the meeting is ready".
3. The whole record goes to the model in parts. If the parts give more points than fit, a second pass joins them. Every point keeps the sentences it comes from.
4. The result is a recap with `origin = auto`, state approved, recipients = everybody of the company who took part. No person approved it: the audit entry says `system`, and the clients show "Not checked by a person" until the host edits it.
5. Next steps are listed. They become tasks only when a person presses the button, as today.
6. No local model, or nothing that the model could say: `done` with `summary = false`. The written record alone is the result.
7. Then one notification for everybody who took part ("Minutes are ready", opens the minutes) and one line in the room. Never the content in the notification.
8. Deleting the record or the minutes deletes both. The time of keeping is the one of recordings.

## Split between capture and summary (2 Jan 2027)

| | Capture (M2-T02 to T05) | Summary (M3) |
|---|---|---|
| New files | `backend/platform/meeting_minutes_capture.go`, `meeting_minutes_spool.go`, `meeting_minutes_routes.go` | `backend/platform/meeting_minutes_summary.go`, `meeting_minutes_share.go` |
| Changes | `call_captions_runtime.go`, `call_captions_access.go`, `call_captions.go`, `communication_runtime.go`, compose | `meeting_recap*.go`, `intelligence_runtime.go`, `attention_push.go`, notification texts |
| Routes | `GET .../minutes` with all states, `stop`, `start` | `retry` (handler `retryMinutes` in the summary file) |
| Session columns | writes `state`, `reason`, `pending` | writes `minutes_state`, `minutes_attempts`, `minutes_error`, `minutes_next_at` |

Meeting point, in `meeting_minutes_summary.go`: `func minutesFinished(tx *gorm.DB, session ConnectCaptionSession) (bool, error)` is true when the session has purpose minutes, is ended, has no lease, `pending = 0`, and its call is over or runs for another meeting.
