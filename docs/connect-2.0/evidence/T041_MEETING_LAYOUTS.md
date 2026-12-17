# T041 evidence: meeting layouts and quality gate

Scope: T041.01 (gallery, speaker, pin, full screen, mobile mini-player), T041.02 (quality indicators and degraded mode), T041.03 (capacity fixture and participant cap), T041.04 (procedure only). QA-041-01, QA-041-02 and E020 (automated parts only). Branch `c2/t041` on `2ee229e` (T028, T029, T032, T036), started before T038, T039 and T040 were merged. Acceptance criterion: "real media, responsive UI and cap".

Everything below ran on one developer machine with synthetic participants. **No LiveKit server, real camera, phone, second browser or real network was used, and no native build was made. "Real media" is therefore not shown here**: it is the lab procedure [`MEETING_CAPACITY.md`](../lab/MEETING_CAPACITY.md), not run yet.

## Capacity: written for 25, limit 50, not load-tested

The plan's capacity target ([delivery](../04_DELIVERY_AND_GATES.md), "25 participants per largest scheduled meeting"), T041.03, QA-041-01/02 and E020 were written for **25 people**. On 2026-12-17 the product owner set the limit for every call, meeting, huddle and voice room to **50**. The fixtures and the server cap are tested at 50 here, with synthetic people and no media. **50 people on a real media server are not load-tested.** That is Pending lab ([`MEETING_CAPACITY.md`](../lab/MEETING_CAPACITY.md#load-50-people-on-a-real-media-server)) and must be done before a customer relies on it.

## Design

Decisions are pure functions in `shared/communication/`; the web and native components draw the result.

| Module | Decides |
|---|---|
| `callLayout.ts` (T032, extended) | stage, strip and gallery order, pages, tiles on screen, page sizes per window, what the person chose (`stageViewReducer`), names and initials |
| `callSpeakers.ts` | who holds the stage while people talk |
| `callVideo.ts` | which remote videos are subscribed, how many are shown on a weak link, quality labels |
| `callStage.ts` | one model and one room session for both clients and the mini-player |

### Layout rules (T041.01)

- **Stage**: the pin, else the newest remote share, else the steady active speaker, else whoever was there, else the first remote camera. A pin is personal. A pin whose tile is gone is dropped with "The pinned video ended. Showing the active speaker.".
- **Order**: shares, the pin, people to surface first (raised hands), then everyone in a fixed order; newcomers go last. A speaker from a later page swaps places with the last silent person of page 1 and nobody else moves. Nothing is reordered for speakers while a later page is open.
- **Pages**: web 12 tiles (6 under 900 px or on a phone on its side, 4 under 480 px) with a strip of 6, 4, 2 or 3 in speaker view. Phones use the same rule.
- **Active speaker**: another person takes the stage only after the current one stopped and they have been talking for 1.2 s. Talking over someone, a pause or a cough changes nothing. If the speaker leaves, the next one takes over at once.
- **Full screen (web)**: the whole call dialog, so mute, share and Leave stay available. The button is absent where the browser has no full screen API, and a refusal is explained. Escape ends full screen only; it never reaches the dialog, where it would leave the call.
- **Mini-player (Android, iOS)**: **Minimize** or the system back gesture turns the call screen into a small card over the app: the stage's video, the status, mute, return, leave and, while sharing, "Stop sharing". The LiveKit room is now outside the call screen's modal, so minimizing does not reconnect, and the screen share is held by `NativeShareSession`, so it continues. The card is dragged to a corner or moved with the screen reader action "Move to another corner". The pin, the view, the person on the stage and the order of the tiles are kept. A failed join always shows the full call screen. It is in-app only, not the system's picture-in-picture.
- **Camera**: minimizing pauses one's own camera, because the screen that showed it is gone, and the card says "Camera paused while minimized". Opening the call again restores it only if it was on and the person has not chosen otherwise. The card has a camera button; a camera turned on there stays on and the card says "Your camera is on". A camera that starts late while the call is minimized is paused too.
- **Always on top**: sheets and the `ai-chat` modal screen are windows of their own and would cover the card, and iOS refuses to present the call screen from under them. So the call is drawn in the topmost window (`callOutlet.tsx`): every `Sheet` and `ai-chat` has an outlet, as the feedback banner does. The card moves with them; the full call screen stays where it opened. The LiveKit room does not move.
- **Disconnected**: when a call goes away by itself, full screen or minimized, a message says whether it ended, the person was removed or the connection was lost. In the background it waits on the page.
- **Status in the card**: "Reconnecting…" comes before any older error, and a reconnect clears old errors.
- **Behaviour change**: the Android back gesture in a call used to leave the call. It now minimizes.

### Accessibility

Every control is a labelled button with its pressed state. Page Up and Page Down turn pages while the focus is in the stage (not in a text field or the side panel). Pinning keeps the focus on the same button although the tile moves. Page changes and a lost pin are announced politely; speaker changes are not announced. Quality is shown as bars and words, never color alone. Nothing animates, and LiveKit's own transitions are off with reduced motion. Coarse pointers get 44 px targets.

### Quality and weak link (T041.02)

The only inputs are T029's: LiveKit's `ConnectionQualityChanged` and the remote video cap of the media session, now also published as `CallMediaState.videoCap` (optional). No statistics are collected for the UI.

| T029 cap | Stage |
|---|---|
| high, medium | all videos of the page |
| low | "Your connection is weak: less video": at most 4 remote videos, the shared screen first; the other tiles show initials and "Video paused" |
| off | "Your connection is weak: audio only": initials on every remote tile. Subscriptions are frozen: none is added, none dropped (T029 already stopped the streams), so a failing link gets no new work and video returns without renegotiation |

One's own quality is in the bar; another person's tile is marked only when their link is weak or lost. The existing call status line still announces the change.

### Video subscriptions (T041.03)

Only the remote cameras and screens on the current page are subscribed. A video that comes on screen is subscribed at once; one that leaves is dropped after 2 s, so a quick page flip costs nothing; one published off screen is dropped at once. Microphones are never touched: everyone is always heard. `autoSubscribe` stays on, so audio needs no new code path and older clients are unaffected.

### Participant cap (T041.03, F226)

There was no cap on this base. Every way into a call's media is a join token and every token needs the person's T028 reservation, so the cap is checked immediately before the reservation, in the same transaction and under the same row locks (`requireCallSeat` in `backend/platform/call_capacity.go`, called by `/answer` and `/token`).

- Refusal: `409 call_full`, "This call is full (50 people). You can join when someone leaves.". No reservation, grant or token is written.
- `CALL_MAX_PARTICIPANTS`: 2 to 150, default **50** (product owner, 2026-12-17). The server refuses to start on an invalid value.
- A seat belongs to a person. It is kept through token refreshes, reconnecting and a takeover by their other device, and is free once they leave or the sweeper marks them gone.
- An accepted person who has not connected holds the seat for 2 min 5 s, as long as the issued token can still be used. The 30 s connect window alone would let a late joiner exceed the cap.
- A client that crashed and whose "left" webhook was lost does not keep its seat: `RunCallOccupancy` already asks the provider every 10 s who is in the room, and a connected person it does not list gets the mark of a held-back provider leave (`provider_left_at`). The existing expiry sweeper ends the participation after the 30 s grace. A client report, a provider join or the next list with the person clears the mark; an unreachable provider changes nothing.
- No migration. No new route, so no new revocation matrix column.
- Web: a full call keeps ringing and shows the reason. Before this change every 409 on answer read "is no longer available".

Access rules are unchanged: the cap is checked after the room access, the active-call and the device checks, so an outsider still gets the uniform 404 and learns nothing about the size.

### Voice notes and the call's audio

iOS has one audio session per app. Playing or recording a voice note changes its category, and expo-audio deactivates it 100 ms after a note stops, so either could silence a minimized call while its microphone shows on. While a call is on (`callAudio.ts`): no voice note plays or records, on both platforms, and the person is told it works after the call. A note that is playing or recording when a call starts is stopped first and the call waits for that deactivation. A recording is kept; a stopped note does not resume by itself. Videos are not blocked: expo-video keeps a recording session's category (`AudioSessionPolicy.swift`).

### Seam for host controls, hands and chat

`CallStage` (web, through `CallRoom`'s `stageSlots`) and `NativeCallStage` (`slots`) take:

| Slot | For |
|---|---|
| `tileBadge(person)` | role, raised hand |
| `tileActions(person)` | host controls on a tile |
| `toolbar` | raise hand, open chat or people |
| `panel` (web) | chat or people beside the stage; phones use their existing sheets |
| `priority` | identities shown first, e.g. raised hands in order |

`person.identity` is the LiveKit identity, which T039 lists per participant in `ModerationParticipant.identities`. The slots are tested with stand-ins. They are **not connected** to T039 or T040 here, because those are not on this base.

## Tests

Code commit `4446f1f3` (fix round 1 and the limit of 50); later commits change documents only.

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| SQLite, `-short`: `TestCallCapacity*` (including 50 people and the race for the 50th seat), `TestCallSeat*`, `TestAnswer*`, `TestCallLifecycle*`, `TestMeeting*`, occupancy, expiry, provider and worker tests | pass, 154.3 s |
| SQLite: `TestRevocationMatrix` without `-short` | pass, 198.4 s |
| Web: `tsc --noEmit` | clean |
| Web: full vitest | 1169 of 1170 pass (161 files). `Reports.intelligence.test.tsx` "N2 web: actual source retires late report inspection (error=false)" timed out after 15.7 s on the loaded machine; the file passes alone (33 of 33). T041 does not touch it |
| Mobile: `tsc --noEmit` | clean |
| Mobile: full vitest | 1269 of 1269 pass (142 files) |
| PostgreSQL 18 and the full `go test -short ./...` | **not run on this commit.** They last ran on `68ce8ab`, before fix round 1 and with the limit of 25: the cap, seat and answer tests and `TestRevocationMatrix` passed on PostgreSQL; `-short` passed except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |

The full suites on the merged tree are in [integration-t041-report.md](../handoff/reports/integration-t041-report.md).

### Visual check

The web stage was rendered in headless Chromium with LiveKit's own `simulateParticipants` (24 people, generated video, no server) at 1440×900, 390×800 and 844×390, from a temporary page that is not committed. It showed, and led to fixes for, a collapsed strip at desktop size, unreadable colors on the dark call background and captions overlapping the page controls on a phone on its side. After the fixes nothing overflowed at any of the three sizes. With the SDK's real publication objects the stage kept 4 videos subscribed on a weak link, 3 of 4 tiles at 390 px (the fourth is oneself) and 2 in speaker view sideways. Full screen opened on the dialog, Escape closed it without reaching the dialog, and the focus stayed on the pin button. Native screens were not rendered on a device or emulator.

## QA mapping

| Case | Automated here | Open |
|---|---|---|
| QA-041-01 (25 people, share, speaker) | layout, paging, subscriptions, share and speaker rules for 25 and 50 synthetic people on both clients; 50 server joins | real media, real devices, responsiveness under load |
| QA-041-02 (seat over the limit, poor network) | the person over the limit (now the 51st) refused on `/token` and `/answer`; the race for the last seat; fewer videos, then audio only, then recovery from T029's cap | a real poor network, two real clients racing |
| E020 | cap enforced atomically (step 2) | steps 1 and 3–7: after T038, T039 and T040 are merged, with real clients |

## Pending lab (not done, not claimed)

1. **50 people on a real media server** (load, loss, server CPU and egress). Required before a customer relies on the limit.
2. T041.04: actual media and host controls on real devices at 25 people. Procedure: [`MEETING_CAPACITY.md`](../lab/MEETING_CAPACITY.md).
3. CPU, memory and bandwidth with 25 and 50 people in gallery and speaker view, and the decoded-frame proof that off-page video is not received.
4. Full screen in Firefox and Safari; mini-player placement, drag and keyboard overlap on Android and iOS; the card over sheets and `ai-chat`, and returning to the call from there; camera pause and restore; a voice note during and right before a call on an iPhone; screen sharing while minimized, including the iOS broadcast picker.
5. VoiceOver, TalkBack and NVDA passes.
6. T035's physical-device gate, on which T041 depends.

## Limits

- Guests (T037) are not on this base and have their own grant table, so the cap does not count them until the merge step in the task report is done.
- T038's meeting capacity defaults to 100 seats. The call's limit of 50 is the lower one and applies; see the merge notes.
- Calls written before T028 have no participant rows and are not counted.
- An audio call keeps its simple screen: the stage, the slots and the tile indicators are for video calls. The mini-player works for both.
