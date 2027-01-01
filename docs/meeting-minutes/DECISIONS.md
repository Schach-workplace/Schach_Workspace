# Meeting minutes: decisions and contracts

## Decisions of the owner, 1 Jan 2027

| # | Question | Answer |
|---|---|---|
| 1 | How people agree | Minutes are taken directly. Nobody is asked and nobody gives permission |
| 2 | Who gets the minutes | Everybody who took part, by itself, as soon as they are written |
| 3 | Which talks | Meetings only (planned and instant). Not group calls, not calls between two people |
| 4 | Language | "What was agreed" and "Next steps" in English. The full record in the language each person spoke |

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

Plain HTTP on a private network. Python, faster-whisper, model loaded once at start.

| Route | In | Out |
|---|---|---|
| `GET /health` | — | `200 {"ok":true,"identity":"faster-whisper/<version>/<model name>/<first 12 of model.bin sha256>"}`; `503` while the model loads |
| `GET /languages` | — | `200 {"languages":["en","hi",…]}` |
| `POST /transcribe?language=<code or empty>` | body: sound, 16 kHz, mono, signed 16 bit little endian, at most 30 s (960,000 bytes). Header `X-Speech-Hints`: percent-encoded names and words, at most 1,000 characters, optional | `200 {"language":"hi","text":"…","startMs":0,"endMs":4210}` |

Errors are `{"error":"<code>"}`: 400 `invalid_audio` (also without `Content-Length`), 400 `invalid_language`, 401 `unauthorized`, 404 `not_found`, 405 `method_not_allowed`, 413 `too_long`, 429 `busy` (all workers busy for more than 20 s, or 32 requests already wait), 500 `failed`, 503 `not_ready`.
The server tries again later after 429, 500, 503 and a broken connection. The other codes are final for that sentence.
Hints longer than 1,000 characters are cut. `language` must be a code from `/languages`.
With `SPEECH_TOKEN` set, every request needs `Authorization: Bearer <token>`, `/health` and `/languages` too.
The service never opens a connection to the outside, never downloads a model, and refuses to start when a model file does not match its recorded checksum.

## Database (migration 133)

| Table | New column | Meaning |
|---|---|---|
| `connect_caption_sessions` | `purpose varchar(16) not null default 'captions'` | `captions` or `minutes` |
| `connect_caption_sessions` | `pending bigint not null default 0` | Sentences waiting on disk |
| `connect_caption_settings` | `minutes_enabled boolean not null default false` | Company switch |
| `connect_caption_settings` | `minutes_mode varchar(16) not null default 'policy'` | `policy` (nobody is asked). `ask` is kept for later |
| `connect_meetings` | `take_minutes boolean not null default true` | Switch of one meeting |
| `connect_meeting_recaps` | `origin varchar(16) not null default 'person'` | `auto` or `person` |

A minutes session is one caption session with `purpose = minutes`. At most one active session per call, as today.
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

Read model:

```json
{
  "state": "off | unavailable | listening | writing | ready | failed | none",
  "reason": "meeting_switch | company_switch | nobody_spoke | speech | summary | too_long | ''",
  "transcriptId": "", "recapId": "",
  "summary": true, "checked": false,
  "pending": 0, "gaps": 0,
  "startedAt": "", "endedAt": "", "retentionDays": 10,
  "canControl": false
}
```

| State | Meaning | Words for people |
|---|---|---|
| `off` | Switched off for this meeting or this company | "Minutes are off for this meeting." |
| `unavailable` | The server cannot write minutes | "Minutes are not available." |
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
3. "The text is deleted after 10 days." (`retentionDays` of the read model, the same time as recordings)

## Storage

Minutes that the server wrote by itself count for the 5 GB of the **host** of the meeting, under "Meeting notes". The host can download and delete them in My storage. A deleted record is gone for everybody.

## Size rules

- One sentence: at most 10 s today (`captionMaxUtterance`). Unchanged.
- One meeting: at most 4 hours are written down. After that the state says so (`too_long`).
- Waiting line: raw sound is about 115 MB an hour for one speaker. Limit per meeting 1 GiB, in total `MINUTES_SPOOL_MAX_BYTES`. Over the limit a sentence is lost and counted as a gap.
- The summary job reads the whole record in parts of about 4,500 tokens and joins them.
