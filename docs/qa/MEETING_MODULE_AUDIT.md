# Meeting module audit and repair plan

Originally reviewed on 19 December 2026 at `0b2819a1`. Reverified on 19 December 2026 at **`d54de88e`**, on `connect-2.0-handoff-workspace`. The review covers scheduled and instant Connect meetings, their web and mobile entry points, and the parts of calls, notifications, storage and tasks that meetings use. Webinars, huddles and ordinary calls are in scope where they share a meeting path.

## Implementation follow-up

After the audit at `d54de88e`, the meeting repair work addresses the twenty findings below. The original findings and baseline measurements remain as historical evidence. See the [verification record](#repair-verification-record) for the checks on the repaired code.

| Finding | Implementation |
|---|---|
| G01 | Ended occurrence state is included in Calendar, detail and invitation reads. Join, RSVP, reminders and lobby actions respect the recorded end. |
| G02 | Meeting-bound end uses the host's meeting moderation authority. Native Leave remains personal, and End for everyone terminates the occurrence. |
| G03 | Meeting creation stores the room's intended voice or video capability. Each person's camera preference is applied during prejoin without downgrading a newly created room. An adopted already-running call retains its established media capability. |
| G04 | Native Calendar, reminder, DM invitation and instant meeting paths use prejoin, lobby, the existing grant/consent workflow and the workspace call host. |
| G05 | Native admission consumes one intent, clears stale attempts and requires explicit retry after failure. Web prejoin also guards late replies. |
| G06 | Explicit zero reminder lead is preserved at creation, retry and series split. |
| G07 | Invitation resolution follows the original invitation event and current membership, allowing retained recipients to open an older DM after organizer transfer. |
| G08 | Native chat renders a meeting invitation card and distinguishes meeting call history from ordinary redial. |
| G09 | The in-call web prompt handles waiting members and guests. Native active lobby and notification routing support both types. The complete queue shows authorized display names and versioned decisions. |
| G10 | Native calls expose chat/activity, people controls and the host lobby while keeping media mounted. Web meeting tools remain integrated. |
| G11 | Chat has explicit Load more messages after end, advances its cursor, supports retry, merges removals and discards stale occurrence reads. |
| G12 | Ended occurrence actions are hidden and rejected server-side. Series cancellation preserves completed history. Organizer cancellation requires confirmation. |
| G13 | Open reminder views refresh at join/end boundaries and on relevant changes. |
| G14 | Web and native provide series RSVP, invitee management and explicit organizer transfer with version checks and confirmation. |
| G15 | Ended agenda and transcript rows link to recaps. A new durable occurrence-to-call association retains session IDs for future restarts and moves. |
| G16 | Native roster loading distinguishes errors from empty membership, with retry. Creation accepts only a valid meeting response and retains the retry key on failure. |
| G17 | Both forms support a last date or count, description and recurrence previews. Running-series previews account for retained dates and explain changes that the server must re-anchor. |
| G18 | Server pagination uses a stable start-time/ID cursor with a 500-row page limit. Clients drain the pages, deduplicate overlaps, split ranges for older servers and surface incomplete or failed reads. |
| G19 | Scheduling displays effective configured capacity, including organizer and guests, with a warning if invitees can exceed seats. |
| G20 | Scheduling and calendar export explain the existing delivery policy and snapshot semantics. External join URLs and optional additional delivery channels remain separate product capabilities. |

**Migrations.** Migration 108 adds persisted meeting room capability with a video default. Migration 109 adds durable occurrence/call association history and backfills known room-scoped links. Both migrations have mirrored backend and Encore up/down files. Older overwritten call IDs that have no durable association cannot be reconstructed safely.

**Recording storage.** The Windows filesystem store uses a same-volume write-through move of a flushed temporary object. The POSIX implementation continues to rename and sync the parent directory. Cancellation before publication preserves the existing object. See [the Windows API specification](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-movefileexw).

## Repair verification record

| Check | Result |
|---|---|
| Web meeting, calendar, calling, recording/caption, lobby, breakout, recap and device suites | 447 passing test executions across 45 files. A final focused rerun after the shared preview and lobby refinements passed 75 tests across 9 files. Both frontend type checks and the production frontend build completed. |
| Native meeting and related calling suites | 444 passing test executions across 38 files. A final focused rerun passed 47 tests across 5 files. Additional native join and notification tests passed during implementation. The final type check and the project Expo lint command exited 0. Lint reported 120 warnings. |
| PostgreSQL integration suite | 230 distinct selected tests in the broad candidate. 227 passed initially. The three failures were the two Windows recording commits and a legacy test that expected the joiner's audio preference to determine the room type. The final storage implementation and corrected explicit voice-meeting fixture passed their reruns. |
| Final focused backend suite | 21/21 passed, including terminal readers/reminders, transfer authority, retained invitations and re-invitation, zero reminders through split, durable call history, 500/501 pagination, both recording storage regressions, recap from stored transcripts and retention holds. Across the broad and focused runs, plus the corrected test rerun, 234 distinct Go tests have passing results. |
| Migration parity | 108 and 109 up/down files matched between backend and Encore, and the migration/model/down/up tests passed. |
| Browser E2E 1 | Two isolated signed-in Chrome contexts used the built frontend and real PostgreSQL/API. Host scheduled video with an at-start reminder, recipient opened the invitation from a DM at a mobile-sized viewport, and termination removed Join from Calendar/DM and refused a fresh start. |
| Browser E2E 2 | Host transferred a recurring meeting in the UI, the original recipient DM remained usable, the recipient saved a whole-series RSVP, and the new organizer confirmed cancellation of the remaining dates. |
| Browser E2E 3 | On the final backend and frontend build, the host admitted a waiting member and guest from the web lobby. After ending a meeting with 201 persisted messages, chat displayed the first page, then the final message on Load more messages. The completed occurrence exposed its linked call session. |
| Windows media store | Standalone real filesystem regression passed initial publication, replacement, canceled replacement preserving previous bytes, and temporary-file cleanup. The two failing recording playback integration tests then passed using the repaired storage implementation. |

The Windows Go test harness uses temporary overlays for the same two unrelated Linux-only process/file-open operations described in the original audit. PostgreSQL schemas, browsers and test identities were isolated. The broad backend run started before the final history and storage changes; the focused final run covered those changes and the earlier failures. The web tests retained simulated media providers. A private real LiveKit container was attempted but its local endpoint did not become reachable. No native device or emulator was available. Physical media, relay behavior, production recording infrastructure and multi-attendee load tests remain the deployment lab checks. The disposable PostgreSQL instance was stopped. Docker timed out during removal of the isolated test container `schach-meeting-audit-1797692761368`; its removal could not be verified.

**Pre-fix verdict.** Eight high-priority issues were present at the audited revision. Database checks reproduced inconsistent meeting termination, reminder delivery, invitation access and media room selection. The web meeting shell already exposed chat, activity, people, notes and breakout tools.

## Reverification summary before the repair

Seven commits followed the original audit. The meeting shell and tools were introduced by `459b9ba5`, `5ae83b99` and `8352fb29`, followed by meeting branding and call layout changes. A Git comparison verified identical tracked backend, Encore, shared communication and mobile source and test files across the two revisions. Current web implementations were inspected directly. All findings below retain their original IDs for tracking.

| Finding | Status at d54de88e | Evidence before the repair |
|---|---|---|
| G01 | Open · P1 | Database reproduced Calendar ended, card scheduled, detail canJoin, start 409 and one obsolete reminder. Native component and shared eligibility checks reproduced the incorrect Join. |
| G02 | Open · P1 | Generic call end followed by start returned 200 with another call ID. Web now confirms separate Leave and End actions. Native still uses the generic end route. |
| G03 | Open · P1 | The first audio start and a second video request reused one audio call with microphone-only publish sources. |
| G04 | Open · P1 | Current native agenda and reminder tests explicitly expect chat navigation after start. The returned call ID is discarded on those paths. |
| G05 | Open · P1 | Fresh native probe recorded three start attempts after one tap, with two simulated refusals. |
| G06 | Open · P1 | Explicit zero returned 10, with a stored ten-minute reminder lead. |
| G07 | Open · P1 | Transferring organizer changed a retained invitee's DM card from 200 to 404. |
| G08 | Open · P2 | New native component probe rendered a meeting-marked call as an ordinary completed video call with a redial action. Native still lacks the web card resolver. |
| G09 | Open · P1 | Current lobby test exercises both waiting types and expects the in-call prompt to display only the guest. The new People tab uses connected media identities. |
| G10 | Partially addressed · P2 | Web now mounts occurrence chat, activity, people, notes and breakout tools in the call. A fresh shell test sent chat and raised a hand without disconnecting. Native still needs these entry points. |
| G11 | Open · P2 | Database returned 200 of 201 messages, then one via cursor. Both clients stopped after the initial read in fresh component probes. |
| G12 | Open · P2 | Early-end RSVP succeeded, scheduled expiry returned 409, and cancellation still changed the parent state. Native continued to offer elapsed-date actions. |
| G13 | Open · P2 | Fresh web and native component checks crossed the join boundary without showing Join. |
| G14 | Capability gap · P2 | Transfer organizer, roster replacement and whole-series RSVP are supported API operations without corresponding complete UI flows. The new web Invite action reuses the add-only dialog. |
| G15 | Open · P2 | Current agenda, meeting panel and transcript list still lack a direct transcript-only recap action. Completed ordinary calls and recording rows provide the existing entry points. |
| G16 | Open · P2 | Two new native probes reproduced false “Everyone is invited” on roster error and sheet dismissal on malformed creation success. |
| G17 | Open · P2 | Native component check showed 10 for a date-limited series, then editing count sent a replacement count-based rule. Web has the same count-only control. |
| G18 | Open · P2 | Fresh database boundary check returned 500 of 500 with complete=true. Adding one more returned 422 range_too_large. The same-range retry behavior remains. Six same-day meetings returned all six. |
| G19 | Product improvement · P3 | The invitation cap of 100 and default media cap of 50 remain intentional independent limits. Show capacity during planning. |
| G20 | Product decision · P3 | The existing ICS snapshot and in-app-only invitation/update policy are explicit. Decide whether to add authenticated external join links or additional notification channels. |

Of the original 20 findings, **16 remain open, one is partially addressed and three are capability or product decisions**. Eight of the open findings are P1. Keep the original IDs when creating implementation tickets.

| Fix first | User impact | Where to start |
|---|---|---|
| G01–G02 · End and rejoin | A host ends the meeting, yet reminders and Join can remain. The mobile call button can end just the call. | Meeting controls, occurrence reads, reminders, mobile dock |
| G03–G05 · Entry and media | One participant’s camera choice can affect everyone. A mobile join can open chat or retry repeatedly. | Prejoin, start, native call handoff |
| G06–G08 · Scheduling and invitations | A reminder fires early, a transferred meeting loses its DM link, and mobile misses the meeting card. | Meeting creation, invitation identity, native timeline |
| G09–G11 · Participation and history | Waiting members can be overlooked, native in-call tools need integration and long meeting chat is incomplete. | Admission prompt, native call stage, live chat cursor |
| G12–G16 · Recovery and follow-up | Past meetings can look cancelled, reminders go stale and recap actions are missing from some paths. | Action permissions, clock refresh, roster errors, transcript links |
| G17–G20 · Planning | Date-based rules, crowded calendars, room size and export behavior can surprise organizers. | Recurrence editor, range handling, capacity and delivery labels |

**Reading guide.** Start with the [functional review](#functional-review-by-participant-journey) for individual features, [verification results](#verification-results-and-limits) for test evidence, [repair order](#recommended-repair-order) for implementation and [coverage appendix](#coverage-appendix) for individual server handlers.

**Evidence labels.** *Reproduced* means an isolated API, component or shared-function check exercised the behavior. *Traced* means the linked implementation establishes the behavior or missing integration. *Lab needed* means the result depends on actual devices or external services. Priorities indicate repair order. P1 affects core participation or meeting state, P2 affects reliable completion or recovery, and P3 is a product improvement. The latest checks are recorded under Verification results. The full backend coverage run belongs to the original revision.

## How the pieces connect

```mermaid
flowchart TD
  W[Web Calendar] --> S[Meeting scheduler]
  N[Mobile agenda] --> S
  S --> E[Recurrence and time zones]
  E --> O[Occurrence and exceptions]
  S --> I[Invitees and RSVP]
  I --> D[Private DM and notification center]
  O --> R[Reminder worker]
  R --> D
  O --> X[ICS export]
  D --> P[Meeting details and prejoin]
  O --> P
  P --> L[Lobby and seat reservation]
  G[Guest link and restricted session] --> L
  L --> C[Start or reuse the call]
  C --> T[Grant, transport and media room]
  L --> A[Chat, hands, reactions and polls]
  H[Host controls] --> L
  H --> T
  H --> B[Breakout assignments]
  B --> T
  T --> V[Recording consent and playback]
  T --> F[Caption consent and transcript]
  F --> Q[Recap review and approval]
  Q --> K[Confirm or link task]
  H --> Z[End occurrence for all]
  Z -. must agree .-> O
  Z -. must agree .-> D
```

Three identities explain most of the gaps.

- **Meeting ID** identifies the series, organizer and source conversation. An invitation delivered in a private chat can belong to a different group conversation.
- **Occurrence ID** identifies one scheduled session. Lobby decisions, early termination, chat, hands, polls and individual RSVP belong here. A “this and following” change can create another series.
- **Call ID** identifies the media session. An occurrence may use another call after a call ends. Recordings, captions and recaps refer to the call. Preserve that distinction when adding links to history.

## Findings and acceptance checks

Paths below are relative to [backend/platform](../../backend/platform/), [shared/communication](../../shared/communication/), [frontend/src/communication](../../frontend/src/communication/) and [mobile/src](../../mobile/src/). Line numbers refer to the reviewed revision.

### G01 · P1 · Early termination reaches only some readers — reproduced

A host used `end_for_all` before the scheduled end. Calendar returned `endedAt`. The invitation still returned `scheduled` without `endedAt`, detail returned `canJoin=true`, and start returned `409 meeting_ended`. Running the due reminder worker produced one reminder. A mobile component check still found **Join** and **Lobby** with an explicit early end. No push was sent to a real user.

- **Cause.** [End for all](../../backend/platform/meeting_moderation.go#L1782) records termination on the occurrence control. [Calendar](../../backend/platform/meeting_views.go#L211) reads it. Detail at lines 66–114, [DM and notification selection](../../backend/platform/meeting_invitations.go#L145), and [reminder generation and revalidation](../../backend/platform/meeting_reminders.go#L141) use different conditions. [Shared join eligibility](../../shared/communication/meetings.ts#L254) ignores `endedAt`.
- **Repair.** Derive occurrence status and permitted actions once on the server. Include terminal time in detail and card responses. Exclude ended occurrences when selecting the next invitation, counting active invitations and delivering reminders. Retire outstanding reminder work atomically on end and recheck before delivery. Keep the scheduled end for calendar history. Have both clients use the same terminal-aware predicate.
- **Pass when** ending early immediately removes Join and Lobby everywhere, late pushes cannot reopen the occurrence, repeated ends are harmless, and a recurring invitation advances to the next valid date.

### G02 · P1 · Two “end for everyone” actions mean different things — reproduced at API level

[Web CallRoom](../../frontend/src/communication/CallRoom.tsx#L799) reads the current host's permission and [uses moderation](../../frontend/src/communication/CallRoom.tsx#L821). It now confirms Leave and End separately. [Mobile Calls](../../mobile/src/Calls.tsx#L829) uses the general call permission and [ordinary end route](../../mobile/src/Calls.tsx#L936). The latter [finishes the call](../../backend/platform/communication_calls.go#L545). In a fresh fixture, immediately starting the same occurrence returned 200 and a new call ID. A separate moderation action ends the occurrence permanently. The general call permission can also diverge from the current host after transfer.

- **Repair.** On meeting connections use the moderation view's `canEndForAll` and the same confirmed end action on both platforms. Keep Leave personal. Define how existing clients should handle a meeting-bound generic end, preserving ordinary calls and intentionally restartable sessions.
- **Pass when** a transferred host can end from either device, the old host sees the correct personal actions, guests and breakouts close, and a fresh start is refused after the meeting ends.

### G03 · P1 · First joiner's camera preference can determine the room type — reproduced

Both [web](../../frontend/src/communication/MeetingPrejoin.tsx#L125) and [mobile](../../mobile/src/MeetingPrejoinSheet.tsx#L93) send `audio` for camera-off or camera failure. The [call seam](../../backend/platform/meeting_call_seam.go#L68) reuses a running call. [Audio grants](../../backend/platform/call_publish.go#L40) only allow the microphone. In a two-member API check, the second member requested video and received the same audio call with only the microphone source. A person selecting “Join without camera” can unintentionally remove video and screen sharing for later joiners.

- **Repair.** Store the organizer's intended room capabilities separately from each participant's initial camera and microphone settings. Keep explicit audio meetings audio-only. Test a missing camera, denied camera permission and the camera-off checkbox.
- **Pass when** the first participant joins a video meeting with their camera off, the second participant can use allowed video and sharing, and the first camera stays off until the person enables it.

### G04 · P1 · Mobile start does not finish the media join — traced

[Native prejoin](../../mobile/src/MeetingPrejoinSheet.tsx#L88) discards the returned call ID and invokes `onJoined(conversationId)`. [Calendar](../../mobile/src/MeetingsSection.tsx#L322) navigates to chat. [Reminder Join](../../mobile/src/MeetingsSection.tsx#L743) posts video start directly, then opens chat. Instant creation also opens the room. The native call list offers a separate Join action. Existing tests assert that navigation, so a green test does not establish a connected microphone.

- **Repair.** Share one native meeting coordinator across calendar, reminder, DM and instant start. Pass meeting, occurrence, call and source-room IDs through prejoin, waiting, recording consent, device ownership, placement and native connection. Reuse the existing grant flow. Complete Join only once connected or show a recoverable reason.
- **Pass when** one Join reaches the correct main or breakout room, with a visible waiting state when needed, on iOS and Android. Cover an active call on another device and a declined consent prompt.

### G05 · P1 · Failed native join can retry without another tap — reproduced

In the mobile prejoin component, one tap produced **three** start requests when two successive responses returned `room_call_busy` and the lobby continued to say admitted. The third success bounded the probe. [The catch block](../../mobile/src/MeetingPrejoinSheet.tsx#L100) clears the entry guard and reloads the lobby while `asked` stays true. The effect at lines 115–117 starts again. Web clears `asked` on failure.

- **Repair.** Consume each admission intent once. Clear the intent on failure, withdrawal, navigation or dismissal. Use explicit retry for a refusal and a bounded backoff for transient transport failures.
- **Pass when** 10 repeated admitted snapshots after one failure produce no additional starts until Retry. Closing while waiting must never navigate later.

### G06 · P1 · “At start” becomes ten minutes early — reproduced

Created a future meeting with `reminderMinutes=0`. The response contained `10` and the stored reminder was exactly ten minutes before the start. Both clients offer zero. The [model's default](../../backend/platform/meetings.go#L47) causes GORM to substitute 10 when [creating the row](../../backend/platform/meeting_handlers.go#L123). The handler already supplies 10 for omitted input. [Series splitting](../../backend/platform/meeting_engine.go#L299) also inserts a new model.

- **Repair.** Preserve explicit zero on insert while keeping the omitted default at the request boundary. Check the schema default and GORM migration behavior together. Do not bulk-change existing tens because intentional choices cannot be distinguished from overwritten zeros.
- **Pass when** create, edit, split, retry and worker delivery preserve omitted → 10, disabled → −1, at start → 0 and custom allowed leads. Verify one delivery per eligible occurrence version.

### G07 · P1 · Organizer handover invalidates a retained attendee's DM — reproduced

An owner invited Alice and Bob. Alice's card resolved with 200. The owner transferred the series to Bob. Alice was still invited in meeting detail, but the same card now returned 404. [The resolver](../../backend/platform/meeting_invitations.go#L123) equates the historical sender with the current organizer. [Transfer](../../backend/platform/meeting_moderation.go#L1950) changes that organizer without replacing the cards.

- **Repair.** Bind cards to the invitation event, attendee, source meeting and original sender. Resolve the current organizer separately after checking current membership, invitation generation and room access. Alternatively issue replacement cards and retire old ones explicitly. Preserve blocks, archive rules, removal and re-invitation invalidation.
- **Pass when** retained attendees can still open an invite after handover, removed attendees cannot, and former and new organizers see the correct roles without duplicate messages.

### G08 · P2 · Mobile chat loses meeting identity — reproduced in call history

[Web Connect](../../frontend/src/communication/Connect.tsx#L1736) renders a meeting card and [filters meeting calls](../../frontend/src/communication/Calls.tsx#L317). [Mobile timeline](../../mobile/src/NativeConversation.tsx#L578) merges history with ordinary messages. [ChatCallHistory](../../mobile/src/ChatCallHistory.tsx#L11) has no meeting discriminator and mobile has no corresponding invitation resolver. A fresh native component check passed a completed video call with meeting and occurrence metadata and found the ordinary Video call · Completed row with its redial button.

- **Repair.** Share the typed card resolver and eligibility logic. Render title, local time, current status and View or Join. Resolve the source room again on tap. Exclude meeting rows from ordinary redial and retain a separate meeting history entry where useful.
- **Pass when** one group invite produces one usable DM per eligible attendee, with correct reschedule, cancel, unavailable and offline states and no ordinary redial for a meeting.

### G09 · P1 · Hosts can miss waiting members — verified against the current lobby tests

[Admission policy](../../backend/platform/meeting_lobby.go#L14) can require a member to wait, including in “everyone” mode. [The active web prompt](../../frontend/src/communication/MeetingAdmissionPrompt.tsx#L33) filters on both `guest` and `waiting`. The current [lobby component test](../../frontend/src/communication/MeetingLobbyPanel.test.tsx#L42) supplies a waiting member and guest, expects the guest prompt, and expects that prompt to disappear after the guest is admitted even while the member waits. The new [People tab](../../frontend/src/communication/MeetingRoomPanel.tsx#L93) lists media-connected participants and the scoped moderation panel filters by room identities. The complete lobby queue is still in [Calendar](../../frontend/src/communication/MeetingScheduler.tsx#L456). The [notification target](../../backend/platform/communication_notification_center.go#L149) contains meeting and occurrence IDs, but the [web destination](../../frontend/src/communication/Connect.tsx#L347) opens the general reminder experience. Hosts need the admission queue there.

- **Repair.** Show all waiting people to eligible hosts, distinguishing guests from members. Route admission notices to the correct queue in the active meeting or agenda on both platforms. Re-read the queue if the decision version changes or the host loses authority.
- **Pass when** a member and guest wait concurrently, both are visible, two hosts deciding at once get a consistent result, and expired notices cannot admit anyone.

### G10 · P2 · Native member controls are separated from the active meeting — partially addressed

The new web [CallRoom](../../frontend/src/communication/CallRoom.tsx#L1106) mounts [MeetingRoomPanel](../../frontend/src/communication/MeetingRoomPanel.tsx#L222) with occurrence chat and activity, searchable media-room participants, moderation, guest links, local notes and permission-gated breakout management. The existing [panel tests](../../frontend/src/communication/MeetingRoomPanel.test.tsx) passed. A fresh component probe mounted the actual CallRoom with a simulated media provider, opened Chat and Activity, sent an occurrence-scoped message and raised a hand while the room stayed connected. The guest interface already provides meeting tools. G09 still covers waiting-member admission.

The native [active call](../../mobile/src/Calls.tsx#L1133) exposes personal moderation and breakout controls. Native meeting chat, hands, polls and the full people controls remain in the agenda sheets.

- **Repair.** Reuse the existing native live and moderation sheets in an active call, scoped to the occurrence. Show relevant waiting and raised-hand counts, preserve media while switching panels, and keep host-only and guest permissions enforced. Extend web verification to polls, moderator actions, full screen and moving between breakout rooms.
- **Pass when** web and native participants can chat, react, raise a hand and vote during the call, and hosts can manage the corresponding controls from the call. Confirm media stays connected while switching tools and check keyboard and device focus. Member admission remains tracked under G09.

### G11 · P2 · Post-meeting chat stops at 200 messages — reproduced

After sending 201 messages and ending the meeting, [the API](../../backend/platform/meeting_live.go#L831) returned 200 rows, `chatMore=true` and `pollAfterMs=0`. The next cursor returned the missing message. [Shared polling](../../shared/communication/meetingLive.ts#L286) correctly stops for an ended meeting. [Web](../../frontend/src/communication/MeetingLivePanel.tsx#L107) and [mobile](../../mobile/src/MeetingLiveSheet.tsx#L80) rely on that polling for additional pages. Both component checks made only the initial request.

- **Repair.** Separate history pagination from live polling. While more history exists, fetch the next page or show Load more. Require an advancing cursor, merge by message ID and honor removals. Abort on room change or loss of access.
- **Pass when** 200, 201 and 401 messages load exactly once each after end, a failed page can be retried and an unchanged cursor cannot cause an infinite loop.

### G12 · P2 · Past meetings can be relabelled as cancelled — reproduced

After an early end, an RSVP still returned 200. With the scheduled end in the past, RSVP returned `409 meeting_started`. Cancelling the entire one-off meeting then returned 200. The occurrence stayed scheduled while the parent became cancelled. [The cancellation handler](../../backend/platform/meeting_handlers.go#L623) checks the time for one occurrence and only updates future or ongoing rows for a whole series. [Web](../../frontend/src/communication/MeetingScheduler.tsx#L160) and [mobile](../../mobile/src/MeetingsSection.tsx#L203) apply the parent cancellation to past rows as well. Mobile still offered Going and Cancel this one after expiry in a component check.

- **Repair.** Use per-occurrence action flags for RSVP, editing and cancellation. Reject an action if there are no eligible dates. Keep completed history intact when cancelling future sessions. Confirm the affected scope and date count before cancellation.
- **Pass when** an ended one-off cannot be cancelled retroactively, a cancelled series retains its completed dates and stale buttons refresh on conflict.

### G13 · P2 · An open reminder misses the join window — reproduced on web and native

Both the [web reminder](../../frontend/src/communication/MeetingScheduler.tsx#L901) and the [native reminder](../../mobile/src/MeetingsSection.tsx#L731) opened at 13:44:59 UTC for a 14:00 start. In fresh fake-clock component tests, five seconds later Join was still absent despite crossing the 15-minute boundary. Both read the time during render without a scheduled refresh. The web agenda has a clock update.

- **Repair.** Schedule refresh at the next eligibility boundary. Invalidate on changes, resume and focus. Read current details on entry and surface a move, cancellation or early end.
- **Pass when** an open reminder becomes joinable on time, then closes access at the actual end, including after the device wakes.

### G14 · P2 · Several scheduling operations stop at the API — traced capability gaps

| Operation | Existing linkage | Recommended completion and test |
|---|---|---|
| Transfer ownership of a series | [Organizer transfer](../../backend/platform/meeting_moderation.go#L1885) and [shared path](../../shared/communication/meetingModeration.ts#L96) exist. The visible transfer-host action changes one occurrence. | Add a separately named organizer action with confirmation, or document it as administrative only. Test future sessions, saved cards and current host rights independently. |
| Remove an invitee | [Meeting patch](../../backend/platform/meeting_handlers.go#L456) supports replacement. [Shared editor](../../shared/communication/meetings.ts#L428) omits the roster and the invite dialog adds people. | Add a versioned roster editor. Test removal and re-invitation, preserving unrelated responses. Explain that conversation membership and live removal are separate actions. |
| Respond to a series | [Server RSVP](../../backend/platform/meeting_handlers.go#L722) accepts series scope. [Web](../../frontend/src/communication/MeetingScheduler.tsx#L313) and [mobile](../../mobile/src/MeetingsSection.tsx#L228) submit occurrence responses. | Offer “This date” and “Series” for recurring meetings. Show how individual exceptions apply. Test a stale series version and a moved occurrence. |

### G15 · P2 · Transcript-only meeting recaps are hard to reach — traced

[The recap service](../../backend/platform/meeting_recap.go#L471) can use an eligible transcript. [Web call history](../../frontend/src/communication/Calls.tsx#L317) filters meeting calls from ordinary history. Recap actions exist on regular calls and [recordings](../../frontend/src/communication/CallRecordings.tsx#L192). [Transcripts](../../frontend/src/communication/CallTranscripts.tsx#L282) identify the meeting but lack the corresponding action. The ended agenda row and the new meeting panel have no direct recap entry. This matters when captions were saved without a recording.

- **Repair.** Link authorized transcript rows and completed occurrences to the existing recap workflow by call ID. List sessions separately if the meeting restarted. Show unavailable, pending, failed and expired states using server eligibility.
- **Pass when** an eligible user can open a recap with a transcript alone, review it, and confirm a task once. A user without access sees no content. Recheck after transcript withdrawal or expiry.

### G16 · P2 · Mobile invitation errors can look like success — reproduced

[Mobile roster loading](../../mobile/src/MeetingsSection.tsx#L398) turns a failed request into an empty list. In a fresh component check, the picker displayed “Everyone in this conversation is invited” with no alert after the roster request failed. A second check returned an empty success object from creation and observed the schedule sheet close. [Creation](../../mobile/src/MeetingsSection.tsx#L793) clears the retry key when parsing yields no meeting. [Web](../../frontend/src/communication/MeetingScheduler.tsx#L1022) checks the created object.

- **Repair.** Distinguish loading, failed, empty and complete. Keep the draft and idempotency key until a valid response or recovery lookup confirms creation.
- **Pass when** a roster timeout offers Retry, a malformed success preserves the draft and retrying after a lost response produces one meeting and one set of invitations.

### G17 · P2 · Date-based recurrence can display the wrong control — reproduced on native

The [shared form](../../shared/communication/meetings.ts#L396) preserves a last-date rule and defaults the count field to 10 when no count exists. [Web](../../frontend/src/communication/MeetingScheduler.tsx#L595) and [mobile](../../mobile/src/MeetingsSection.tsx#L486) show the count field. A fresh native component probe opened a weekly series ending on 24 March, observed “Number of meetings” displaying 10, changed it to 3, and verified the PATCH replaced the date limit with count 3. The shared edit builder preserves the until rule on unrelated edits. Neither form exposes the supported description field.

- **Repair.** Show the active rule explicitly, support “Until” as well as “Number of meetings”, and preview the last generated local date. Expose the description or indicate that it is read-only.
- **Pass when** opening and saving a date-limited meeting preserves the rule, an unrelated edit leaves future dates intact and switching modes previews the new dates before saving.

### G18 · P2 · Busy calendars have a hard failure boundary — reproduced

[Calendar reads](../../backend/platform/meeting_views.go#L176) accept at most 62 days and reject over 500 visible occurrences with `422 range_too_large`. A fresh database check seeded 500 visible one-off meeting rows on one date and received 200, 500 occurrences and complete=true. Adding one eligible meeting produced 422 range_too_large. The [web hook](../../frontend/src/communication/MeetingScheduler.tsx#L101) retries the same range on focus and on a timer. A first load can have no meeting list. A failed refresh can leave an older list with an error. The server bound is intentional. The remaining scalability gap is recovery from a dense range, including a single day with more than 500 occurrences.

- **Repair.** Split large ranges on calendar-day boundaries, deduplicate overlapping occurrences by ID and handle a single dense day with a stable cursor. Label incomplete or stale data. Avoid timed retries for unchanged invalid ranges.
- **Pass when** 500 and 501 visible occurrences, including an overnight meeting and a time-zone change, render once each or have a clear recovery path. Never count unreadable conversations toward the limit.

### G19 · P3 · Invitation size does not establish room capacity — product improvement

[Scheduling allows up to 100 invitees](../../backend/platform/meetings.go#L142). [The default call cap is 50](../../backend/platform/call_capacity.go#L27) and can differ by deployment. Invitations and seats serve different purposes. The scheduler gives no warning that the invite list can exceed the available places.

- **Repair.** Show effective capacity when planning, including how guest seats and host reservations count. Allow oversubscription only with a clear explanation. Keep the atomic admission check on the server.
- **Pass when** the invitation screen predicts a capacity shortfall, the last seat has one winner and a waiting attendee can retry after a departure.

### G20 · P3 · External calendar and notification expectations need a decision — product decision

[ICS events](../../backend/platform/meeting_ics.go#L259) contain time, title, optional description and series metadata, with no generated join URL. A downloaded file is a snapshot. [Push selection](../../backend/platform/communication_notifications.go#L438) deliberately keeps invitations and changes in-app, while reminders and lobby notices have delivery paths. A DM or calendar export is insufficient evidence of email, background invite push or ongoing calendar sync.

- **Repair.** Label export and delivery behavior clearly. If external joining is desired, include a sign-in link that resolves the correct occurrence and rechecks access. Keep private guest credentials out of shared exports. Decide separately whether updates need opt-in notifications.
- **Pass when** importing a moved or cancelled series preserves dates and exceptions, a signed-out user signs in to the right occurrence, and no unauthorized details appear in link previews or alerts.

## Functional review by participant journey

The route inventory below covers **71 meeting route registrations**. Several routes implement many actions. The general call, notification, storage and task routes are additional dependencies. The following checks combine source inspection and focused automated tests. A tested service rule does not establish that every client exposes it.

| Area and entry points | Functions checked together | Evidence and remaining boundary |
|---|---|---|
| [Scheduling and calendar · 11](../../backend/platform/meetings.go#L369) | List, create, detail, series patch, occurrence move, cancel, RSVP, invite, DM card resolution, start, ICS. Check organizer vs attendee, membership, retry key, stale versions and notification invalidation. | [Scheduler tests](../../backend/platform/meetings_test.go), [exceptions](../../backend/platform/meetings_fix2_test.go), [DM delivery](../../backend/platform/meeting_invitation_dm_test.go). See G01, G06–G08 and G12–G20. |
| [Time and recurrence](../../backend/platform/meeting_time.go) | One-off, recurring and instant creation, interval/count/date, wall clock gaps and folds, generation across zones, “this and following”, moved/cancelled exceptions, answers and split-series ICS. | [Time vectors](../../backend/platform/meeting_time_test.go) and [export tests](../../backend/platform/meetings_fix1_test.go). Verify an external calendar import separately. |
| [Guest entry · 11](../../backend/platform/meeting_guests.go#L1852) | Issue, list, revoke, redeem link, read session, list guests, admit, remove, request media token, enter gateway and leave. Trace cancellation, link exhaustion, expiry, host loss and return. | [Guest tests](../../backend/platform/meeting_guests_test.go), [revocation and presence](../../backend/platform/meeting_guests_fix2_test.go). Real cross-browser guest cookies and transport still need a lab. |
| [Lobby · 8](../../backend/platform/meeting_lobby.go#L1371) | Read, request entry, withdraw, lock, change settings, admit, reject, remove. Check versions, seat races, sticky rejection, renewal and handoff. | [Lobby tests](../../backend/platform/meeting_lobby_test.go), [call gates](../../backend/platform/meeting_lobby_fix1_test.go). Client paths G04, G05, G09. |
| [Join and active call](../../backend/platform/meeting_call_seam.go) | Calendar, DM and reminder → device preview → admission → create or reuse call → recording consent → grant, placement and transport. Check busy room, participant expiry, leave, disconnect, renewal and rejoin. | [Web join](../../frontend/src/communication/MeetingJoinDialog.tsx#L93), [call integration](../../backend/platform/meeting_batch3_integration_test.go), [call lifecycle](../../backend/platform/meeting_batch3_fixes_test.go). G01–G05. |
| [Stage and devices](../../frontend/src/communication/CallRoom.tsx#L927) | Speaker/gallery, pinning, focus and full screen, microphone, camera, screen share, device switching, quality and reconnect. Check direct-call and meeting controls separately. | Web and native stage, device and call component suites. Physical camera, audio route, screen capture and reconnection remain unverified. G03, G10. |
| [Moderation · 4](../../backend/platform/meeting_moderation.go#L2027) | Read state, apply action, transfer organizer, guest media. Trace mute, mute all, unmute policy and consent, stop/restart video, stop/allow share, lock, removal, re-admit, co-host change, transfer/claim host and end for all. | [Role tests](../../backend/platform/meeting_moderation_test.go), [cross-feature roles](../../backend/platform/meeting_t039_merge_test.go), [presence and grants](../../backend/platform/meeting_token_test.go). G01, G02, G07, G10, G14. |
| [Participation · 15](../../backend/platform/meeting_live.go#L1944) | Member and guest view, chat send, hand up/down, reaction and poll vote. Host creates and closes polls and removes chat lines. Check audience, history visibility, hand order, throttling and retention. | [Participation tests](../../backend/platform/meeting_live_test.go), [realtime delivery](../../backend/platform/realtime_meeting.go). G10–G11. Cross-node and offline recovery need a lab. |
| [Breakouts · 13](../../backend/platform/meeting_breakout_actions.go#L950) | Read plan, plan, assign, open, move, announce, close, return, placement from call, member and guest tokens and gateways. Check countdown, stale moves, host loss, moderation carryover, seat counting and recording separation. | [State transitions](../../backend/platform/meeting_breakouts_test.go), [integration](../../backend/platform/meeting_breakouts_integration_test.go). Prove audio isolation and actual recording contents with two rooms. |
| [Recording and captions](../../backend/platform/communication_runtime.go#L187) | Authority, late join, decline, withdrawal, guest policy, recording start/stop, crash, storage, playback, transcript correction and retention. | Linked Go tests and client suites. See recording diagnostics below. Real recorder, object storage and speech processing still need verification. |
| [Recaps and tasks · 9](../../backend/platform/meeting_recap.go#L105) | Source selection, list, draft, read, preview, approve, discard, preview task and create/link task. Check stale transcript, changed authority, review edits, repeat confirmation and maintenance. | [Recap tests](../../backend/platform/meeting_recap_test.go), [correction race](../../backend/platform/meeting_recap_race_test.go). G15. Real summary quality requires separate evaluation. |
| [Background jobs](../../backend/platform/communication_runtime.go#L166) | Reminder leasing and rechecks, guest revocation and presence, permission retries, breakout transitions, hand cleanup, retention and recording reconciliation. | Worker methods exercised in isolation. Validate deployment startup, backlog recovery and multiple workers under load. G01, G06. |

**Calendar count check.** A database-backed check created six meetings on one local day in Asia/Kolkata. The calendar returned all six with `complete=true`. The [web test](../../frontend/src/pages/CalendarMeetings.test.tsx#L116) showed four previews, then opened the full six from overflow. This covers the reported pattern with synthetic data. It does not establish what was stored for the original 18 December account.

## Verification results and limits

### Current revision d54de88e

| Reverification check | Result |
|---|---|
| Web existing suites | 265 meeting-related tests across 31 files and 174 related calling/stage tests across 15 files passed. **439 test executions passed.** |
| Mobile existing suites | 180 meeting-related tests across 25 files and 252 related calling/stage tests across 12 files passed. **432 test executions passed.** |
| Web and mobile type checks | Both exit 0. |
| Database workflow scenarios | **Nine scenarios passed** with fresh test schemas and PostgreSQL 18. Several reproduce defects. Exact results appear below. |
| Targeted component scenarios | **12 checks passed**, three web and nine native, with named assertions from the final cache-disabled runs. |
| Shared-function check | After an early end, canJoinNow returned true. On ended chat with more history, meetingLivePollDelay returned null. |

The current regular web suite emitted the same localhost port 3000 connection warnings as the original suite. The tests use simulated media and API dependencies. The temporary component probes were injected in memory. A cached transform initially reused a prior probe, so the final named probe runs used fresh cache directories and disabled the module cache. The successful final run is the source of the twelve-check count.

**Fresh database observations**

| Scenario | Input and observed result |
|---|---|
| G01 · End propagation | Calendar ended=true, invitation state=scheduled with no endedAt, detail canJoin=true with no endedAt, start=409 meeting_ended, one reminder generated. |
| G02 · Generic end | After the ordinary call end, start=200 and a different call ID. |
| G03 · Camera preference | First start audio, second requested video, same call ID, actual kind=audio, publish sources=[microphone]. |
| G06 · At start | reminderMinutes=0 submitted, returned value=10, stored lead=10m. |
| G07 · Organizer transfer | Retained attendee card before=200 and after=404, invited=true. |
| G11 · Chat cursor | Ended, first page 200, chatMore=true, pollAfterMs=0, next page one message. |
| G12 · History lifecycle | Early-ended RSVP=200, clock-expired RSVP=409 meeting_started, whole cancellation=200 with parent cancelled and occurrence scheduled. |
| Calendar day count | Six scheduled meetings on one local date, returned six, complete=true. |
| G18 · Visible calendar limit | 500 synthetic meetings=200, 500 rows, complete=true. 501 synthetic meetings=422 range_too_large. |

The probes use the real PostgreSQL database and existing HTTP test harness with test media providers. For Windows compilation, temporary Go overlays adapted Linux-only process-group and open-file operations in two unrelated files. Meeting sources and meeting storage behavior were preserved for the probes. Each database was isolated to this audit.

### Original full baseline at 0b2819a1

**225 of 227 distinct Go tests passed in the original Windows test build.** All 195 tests selected from the meeting test files passed. Of the 32 additional checks, 30 passed, including the [stored transcript and recap tests](../../backend/platform/transcript_source_test.go) and [retention and breakout hold tests](../../backend/platform/connect_retention_line_test.go). The two failures are detailed below. The diagnostic rerun is excluded from that count. Backend, Encore, shared and mobile files match the original audit revision. The entire 227-test run and coverage measurement were not repeated during this follow-up.

### Recording playback failed in the Windows harness

Two linked tests failed with the original storage code. `TestRecordingConsentedArtifactIsPlayableFromProtectedStorage` logged “Access is denied” on the directory sync. `TestRecordingRemovedMeetingMemberGetsNoPlayback` stopped at “not stored” before checking playback. [FileMediaStore](../../backend/platform/media_storage.go#L72) syncs the file, renames it and then syncs the directory.

Both tests passed in a separate diagnostic build that bypassed **only the directory sync** relative to the first test build. This isolates the failure on this machine. It does not prove a deployment failure or a playback authorization defect. Keep the durability step in production. Run both tests unchanged on the deployment OS and storage adapter. If native Windows storage is supported, implement and test a platform-specific durable commit, including recovery after a rename followed by a sync failure.

### Original client and workflow checks

| Check | Outcome |
|---|---|
| Web Vitest | 256 meeting-related, 95 linked call and 26 additional conversation/calling test executions passed. **377 passed** across three runs. |
| Mobile Vitest | 180 meeting-related, 77 linked call and 175 additional native conversation, stage and device test executions passed. **432 passed** across three runs. |
| Static checks | Web and mobile type checks completed without diagnostics. Mobile lint completed with 111 warnings. |
| Database-backed workflow probes | Eight temporary scenarios exercised reminder lead time, organizer transfer, early end across readers, generic call end and restart, 201 chat messages, camera-off first join, post-end RSVP/cancellation and same-day calendar counts. |
| Client probes | Six temporary component checks exercised repeat start, ended chat on both clients, ended mobile actions, elapsed mobile actions and the web reminder boundary. Two shared-function checks isolated join eligibility and polling. |
| Migration parity | 18 up/down files across versions 83, 91–94, 97, 100, 103 and 104 matched between [backend](../../backend/migrations/) and [Encore](../../encore/api/migrations/). File parity alone cannot establish deployed schema state. |

The client counts are test executions. The web harness also logged refused and reset connections to localhost port 3000. The assertions passed with simulated dependencies. The temporary probes exercised the behavior described in the findings and were not added to the application suite. A probe that confirms an undesirable outcome is evidence of a gap.

### How to repeat the checks

Use isolated test identities, a disposable PostgreSQL database and test providers. Run these filters in each client directory. The final pair of commands is platform-specific.

```powershell
# In frontend and again in mobile
npm.cmd run typecheck
npm.cmd test -- meeting breakout lobby guest recap moderation recording caption transcript calendar callroom invitation --maxWorkers=3
npm.cmd test -- callcapacity calllayout callvideo callpermissions callstage callmoderation callhandoff calldevices callaudio callmedia callplace sharecontrol joincall workspacecallhost callquality prejoindevices notificationtarget --maxWorkers=2

# In frontend
npm.cmd test -- ConnectCalling ConnectNotifications Calls.test.tsx CallsDevice.test.tsx --maxWorkers=2

# In mobile
npm.cmd test -- Calls.test.tsx NativeConversation.test.tsx ChatCallHistory NativeStage NativeDevices screenSharePlugin --maxWorkers=2
npm.cmd run lint
```

For a clean rerun on the supported Go build environment, point `TEST_DATABASE_URL` only at the disposable test instance. This broader rerun includes the meeting files and their adjacent recording, caption and capacity suites.

```sh
cd backend
meeting_tests=$(awk -F '[ (]' '/^func Test/ {print $2}' platform/meeting*test.go | paste -sd '|' -)
go test ./platform -count=1 -timeout=90m -coverprofile=meeting.out \
  -run "^(${meeting_tests}|Test(CallCapacity|CallSeat|Meeting|Recording|Captions?|Transcript|ReleaseCallSetup|BreakoutAnnouncementPrune).*)$"
go tool cover -func=meeting.out
```

The audit used the test names from every `meeting*test.go` file and 32 selected dependency tests. The Linux Docker run did not start here. The Windows run used a temporary build copy with two unrelated Linux-only operations adapted for compilation, process-group handling in `intelligence_whisper.go` and the file-open flag in `report_artifacts.go`. Meeting source stayed unchanged. The first concurrent migration attempt exhausted the disposable database's lock allocation. The measured run used a fresh start with a larger lock allocation and separate schemas. PostgreSQL was real. Media, recorder and other provider fixtures do not establish real network delivery.

## Recommended repair order

1. **Make the occurrence authoritative.** Start with failing regression cases for G01, G02, G06, G12 and G13. Have one server read model return actual end, scheduled end, effective status, allowed actions and next change time. Apply the same rules at mutation time. Invalidate Calendar, DM, notifications and mobile when the occurrence changes. Test split series before migrating any stored state.
2. **Complete the join journey.** Address G03–G05 and G08–G09 together. Use the same prejoin and connection steps from every entry point. Record separate events for admitted, grant received, connected, refused and exited so a successful start request cannot be mistaken for successful media. Never log room tokens or transcript text.
3. **Keep identity and history stable.** Fix G07 and G11 before exposing more transfer controls. Complete G10 on native using the existing web call-panel behavior as a reference. Add G15 with occurrence-scoped UI, explicit call selection and access rechecks. Include the recording checks on deployment storage.
4. **Finish scheduling and recovery.** Fix G16–G18. Agree on product scope for G14, G19 and G20. Preserve intentionally different role permissions and distinguish snapshot exports from live updates.

## End-to-end checks still required

Use a host, a co-host, an invited member, a waiting member and an external guest in an isolated workspace. Run once with a web host and once with a mobile host. Capture build, browser or OS, meeting/occurrence/call IDs, timestamps, observed state on both devices and provider events. Redact credentials, private chat and recordings from evidence.

| Scenario | Required result before sign-off |
|---|---|
| Schedule → invite → update | Create one-off, instant and weekly meetings across two zones. Verify the right DM, in-app notice, calendar, RSVP, reminder lead, reschedule and cancellation. Import the ICS and compare exceptions. Verify no duplicates after retry. |
| Open → prejoin → admit | Enter from DM, Calendar and cold-start notification. Try camera denied, camera off, microphone denied, guest waiting, member waiting, lock and last-seat contention. One tap produces at most one connection. An expired guest link never reconnects. |
| In the room | Confirm two-way media with real devices, front/rear camera, headset change, speaker/gallery, pin, full screen, screen sharing and interruption. Confirm mic/camera preferences survive moves. Check keyboard, screen reader and mobile focus. |
| Host and participants | Transfer host, promote/demote co-host, mute, request unmute, stop share, remove, re-admit and test absent-host takeover. Verify participant consent before local media restarts. Compare roster and actions across devices. |
| Chat, hands and polls | Send 401 messages, remove one, raise/lower hands, react, vote as guest and member, close poll and reconnect. Check ordering, visibility, counts and full post-meeting history. |
| Breakouts | Open two rooms, move participants concurrently, broadcast, reconnect, hand off devices, return and close on countdown. Prove no cross-room audio and no breakout audio in the main recording. |
| Consent → retained output | Record with consent, decline, withdraw and add a late joiner. Check recorder failure, file playback by allowed users, caption withdrawal, transcript correction, recap approval and one task per item after repeated confirmation. Verify expiry and holds. |
| End and recovery | Distinguish personal Leave, dropped transport and End for everyone. Switch networks, background the app and stop a client abruptly. Confirm reconnect where intended, terminal state everywhere after host end and no obsolete reminders. |
| Capacity and delivery | Exercise 25 people and the default 50 with real media, then one extra join. Test relay-only networks, real device push, worker restart and storage recovery. Verify expected seat release and measure join failures, audio interruptions and recovery times. |

The repository's [E018–E020 plan](../connect-2.0/e2e/M5.md) marks its scenarios as not run. The [capacity lab](../connect-2.0/lab/MEETING_CAPACITY.md) also identifies the 50-person media check as pending. This audit did not run a live multi-device conference, contact real invitees, modify LAN data or deploy a build.

## Coverage appendix

The original `0b2819a1` coverage baseline is retained here. The union of ten Go coverage profiles for the 227 tests reached **538 of 548 functions and methods** in the 27 non-test `meeting*.go` files. **6,624 of 8,226 statements ran (80.5%)**. Of those 548 functions, 212 reported full statement coverage, 326 ran partially and 10 did not run. Each source block counts once across all workers. Temporary probes and the storage diagnostic build are excluded. The adjacent realtime file appears separately in the last row. Git confirms that the measured backend files match `d54de88e`, and a new full coverage run remains pending.

| Source file | Functions reached | Statements run | Functions with no coverage in this selection |
|---|---:|---:|---|
| [meeting_breakout_access.go](../../backend/platform/meeting_breakout_access.go) | 29/29 | 79.1% | — |
| [meeting_breakout_actions.go](../../backend/platform/meeting_breakout_actions.go) | 21/21 | 76.1% | — |
| [meeting_breakout_jobs.go](../../backend/platform/meeting_breakout_jobs.go) | 11/11 | 81.8% | — |
| [meeting_breakouts.go](../../backend/platform/meeting_breakouts.go) | 28/29 | 85.8% | `migrateMeetingBreakouts` |
| [meeting_call_seam.go](../../backend/platform/meeting_call_seam.go) | 12/12 | 81.7% | — |
| [meeting_engine.go](../../backend/platform/meeting_engine.go) | 10/10 | 82.1% | — |
| [meeting_guest_endings.go](../../backend/platform/meeting_guest_endings.go) | 7/7 | 79.8% | — |
| [meeting_guest_presence.go](../../backend/platform/meeting_guest_presence.go) | 3/3 | 73.9% | — |
| [meeting_guests.go](../../backend/platform/meeting_guests.go) | 61/63 | 81.2% | `meetingEndedError`, `Error` |
| [meeting_handlers.go](../../backend/platform/meeting_handlers.go) | 10/10 | 78.4% | — |
| [meeting_ics.go](../../backend/platform/meeting_ics.go) | 9/9 | 92.6% | — |
| [meeting_invitations.go](../../backend/platform/meeting_invitations.go) | 5/5 | 70.8% | — |
| [meeting_live.go](../../backend/platform/meeting_live.go) | 72/73 | 82.5% | `migrateMeetingLive` |
| [meeting_lobby.go](../../backend/platform/meeting_lobby.go) | 46/47 | 78.3% | `migrateMeetingLobby` |
| [meeting_moderation.go](../../backend/platform/meeting_moderation.go) | 68/71 | 74.6% | `migrateMeetingModeration`, `meetingOccurrenceForCall`, `forceMemberRemovedLocked` |
| [meeting_moderation_realtime.go](../../backend/platform/meeting_moderation_realtime.go) | 5/5 | 82.1% | — |
| [meeting_presence.go](../../backend/platform/meeting_presence.go) | 8/8 | 85.0% | — |
| [meeting_provider.go](../../backend/platform/meeting_provider.go) | 10/10 | 87.2% | — |
| [meeting_recap.go](../../backend/platform/meeting_recap.go) | 44/44 | 83.1% | — |
| [meeting_recap_generate.go](../../backend/platform/meeting_recap_generate.go) | 5/5 | 82.1% | — |
| [meeting_recap_output.go](../../backend/platform/meeting_recap_output.go) | 5/5 | 90.9% | — |
| [meeting_recap_source.go](../../backend/platform/meeting_recap_source.go) | 21/22 | 80.0% | `sweepMeetingRecaps` |
| [meeting_recap_transcripts.go](../../backend/platform/meeting_recap_transcripts.go) | 3/3 | 87.5% | — |
| [meeting_reminders.go](../../backend/platform/meeting_reminders.go) | 4/5 | 73.1% | `releaseMeetingReminders` |
| [meeting_time.go](../../backend/platform/meeting_time.go) | 13/13 | 96.4% | — |
| [meeting_views.go](../../backend/platform/meeting_views.go) | 4/4 | 85.3% | — |
| [meetings.go](../../backend/platform/meetings.go) | 24/24 | 93.3% | — |
| [realtime_meeting.go](../../backend/platform/realtime_meeting.go) | 3/4 | 75.9% | `receiveRemoteMeetingLive` |

**Next automated tests to add.** Exercise a successful call-to-breakout lookup through [getCallBreakouts](../../backend/platform/meeting_breakout_actions.go#L874), including a return after device handoff. The handler ran, but its occurrence lookup did not. Test removal after a participant already left, a reminder lease released after worker failure, recap cleanup after restart and cross-node live message receipt. Distinguish migration helpers from the SQL migration tests. An unexecuted helper alone does not identify a product defect.

<details>
<summary>Individual handler coverage for 71 route registrations</summary>

The registrations use 69 distinct handler names. Three lobby decisions share `decideMeetingLobby`. Percentages measure statements reached across fixtures. Registration, an early return or an expected refusal can execute a handler without proving its success path. Each link opens the implementation.

**meeting_invitations.go**

[`messageMeetingInvitation`](../../backend/platform/meeting_invitations.go#L109) 67.5%

**meeting_views.go**

[`listMeetings`](../../backend/platform/meeting_views.go#L162) 83.1% · [`getMeeting`](../../backend/platform/meeting_views.go#L119) 83.3%

**meeting_handlers.go**

[`createMeeting`](../../backend/platform/meeting_handlers.go#L17) 82.1% · [`patchMeeting`](../../backend/platform/meeting_handlers.go#L201) 78.7% · [`patchOccurrence`](../../backend/platform/meeting_handlers.go#L503) 73.1% · [`cancelMeeting`](../../backend/platform/meeting_handlers.go#L587) 69.5% · [`rsvpMeeting`](../../backend/platform/meeting_handlers.go#L690) 78.3% · [`inviteMeeting`](../../backend/platform/meeting_handlers.go#L391) 76.7% · [`startMeeting`](../../backend/platform/meeting_handlers.go#L787) 81.1%

**meeting_ics.go**

[`meetingICS`](../../backend/platform/meeting_ics.go#L29) 86.4%

**meeting_breakout_actions.go**

[`getBreakouts`](../../backend/platform/meeting_breakout_actions.go#L862) 80.0% · [`planBreakouts`](../../backend/platform/meeting_breakout_actions.go#L203) 65.5% · [`assignBreakouts`](../../backend/platform/meeting_breakout_actions.go#L299) 81.2% · [`openBreakouts`](../../backend/platform/meeting_breakout_actions.go#L331) 73.8% · [`moveBreakout`](../../backend/platform/meeting_breakout_actions.go#L428) 75.7% · [`announceBreakouts`](../../backend/platform/meeting_breakout_actions.go#L528) 72.7% · [`closeBreakouts`](../../backend/platform/meeting_breakout_actions.go#L586) 75.0% · [`returnFromBreakout`](../../backend/platform/meeting_breakout_actions.go#L644) 76.5% · [`getCallBreakouts`](../../backend/platform/meeting_breakout_actions.go#L874) 33.3%

**meeting_breakout_access.go**

[`breakoutToken`](../../backend/platform/meeting_breakout_access.go#L294) 70.5% · [`breakoutGateway`](../../backend/platform/meeting_breakout_access.go#L659) 100.0% · [`guestBreakoutToken`](../../backend/platform/meeting_breakout_access.go#L389) 80.9% · [`guestBreakoutGateway`](../../backend/platform/meeting_breakout_access.go#L662) 100.0%

**meeting_guests.go**

[`issueGuestLink`](../../backend/platform/meeting_guests.go#L623) 80.3% · [`listGuestLinks`](../../backend/platform/meeting_guests.go#L739) 82.2% · [`revokeGuestLink`](../../backend/platform/meeting_guests.go#L862) 71.7% · [`listMeetingGuests`](../../backend/platform/meeting_guests.go#L932) 78.6% · [`admitMeetingGuest`](../../backend/platform/meeting_guests.go#L1020) 100.0% · [`removeMeetingGuest`](../../backend/platform/meeting_guests.go#L1028) 100.0% · [`redeemGuestLink`](../../backend/platform/meeting_guests.go#L1093) 80.2% · [`guestSession`](../../backend/platform/meeting_guests.go#L1364) 100.0% · [`guestCallToken`](../../backend/platform/meeting_guests.go#L1388) 80.3% · [`guestLeave`](../../backend/platform/meeting_guests.go#L1510) 87.5% · [`guestCallGateway`](../../backend/platform/meeting_guests.go#L1652) 83.3%

**meeting_live.go**

[`getMeetingLive`](../../backend/platform/meeting_live.go#L1446) 83.8% · [`postMeetingChat`](../../backend/platform/meeting_live.go#L1502) 93.3% · [`raiseMeetingHand`](../../backend/platform/meeting_live.go#L1525) 84.6% · [`lowerMeetingHand`](../../backend/platform/meeting_live.go#L1545) 87.5% · [`sendMeetingReaction`](../../backend/platform/meeting_live.go#L1710) 85.0% · [`createMeetingPoll`](../../backend/platform/meeting_live.go#L1569) 83.3% · [`voteMeetingPoll`](../../backend/platform/meeting_live.go#L1616) 85.7% · [`closeMeetingPoll`](../../backend/platform/meeting_live.go#L1638) 71.4% · [`removeMeetingChatLine`](../../backend/platform/meeting_live.go#L1675) 84.2% · [`guestMeetingLive`](../../backend/platform/meeting_live.go#L1805) 93.8% · [`guestPostMeetingChat`](../../backend/platform/meeting_live.go#L1828) 80.0% · [`guestRaiseMeetingHand`](../../backend/platform/meeting_live.go#L1851) 76.9% · [`guestLowerMeetingHand`](../../backend/platform/meeting_live.go#L1871) 56.2% · [`guestSendMeetingReaction`](../../backend/platform/meeting_live.go#L1917) 80.0% · [`guestVoteMeetingPoll`](../../backend/platform/meeting_live.go#L1895) 85.7%

**meeting_lobby.go**

[`getMeetingLobby`](../../backend/platform/meeting_lobby.go#L833) 75.0% · [`joinMeetingLobby`](../../backend/platform/meeting_lobby.go#L865) 80.0% · [`leaveMeetingLobby`](../../backend/platform/meeting_lobby.go#L905) 68.3% · [`lockMeetingLobby`](../../backend/platform/meeting_lobby.go#L967) 75.0% · [`meetingLobbySettings`](../../backend/platform/meeting_lobby.go#L1031) 77.8% · [`decideMeetingLobby`](../../backend/platform/meeting_lobby.go#L1333) 91.3%

**meeting_moderation.go**

[`getMeetingModeration`](../../backend/platform/meeting_moderation.go#L899) 84.6% · [`postMeetingModeration`](../../backend/platform/meeting_moderation.go#L1159) 84.1% · [`transferMeetingOrganizer`](../../backend/platform/meeting_moderation.go#L1885) 67.9% · [`guestMedia`](../../backend/platform/meeting_moderation.go#L2064) 74.5%

**meeting_recap.go**

[`recapSources`](../../backend/platform/meeting_recap.go#L471) 79.7% · [`listRecaps`](../../backend/platform/meeting_recap.go#L863) 71.9% · [`createRecap`](../../backend/platform/meeting_recap.go#L568) 82.4% · [`readRecap`](../../backend/platform/meeting_recap.go#L911) 100.0% · [`previewRecap`](../../backend/platform/meeting_recap.go#L1157) 82.4% · [`approveRecap`](../../backend/platform/meeting_recap.go#L1183) 80.0% · [`discardRecap`](../../backend/platform/meeting_recap.go#L1245) 92.3% · [`previewRecapTask`](../../backend/platform/meeting_recap.go#L1404) 91.3% · [`createRecapTask`](../../backend/platform/meeting_recap.go#L1440) 82.9%

</details>
