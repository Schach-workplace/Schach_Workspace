# T041 evidence: meeting layouts and quality gate

Scope: T041.01 (gallery, speaker, pin, full screen, mobile mini-player), T041.02 (quality indicators and degraded mode), T041.03 (25-person capacity fixture and participant cap), T041.04 (procedure only). QA-041-01, QA-041-02 and E020 (automated parts only). Branch `c2/t041` on `2ee229e` (T028, T029, T032, T036), started before T038, T039 and T040 were merged. Acceptance criterion: "real media, responsive UI and cap".

Everything below ran on one developer machine with synthetic participants. **No LiveKit server, real camera, phone, second browser or real network was used, and no native build was made. "Real media" is therefore not shown here**: it is the lab procedure [`MEETING_CAPACITY.md`](../lab/MEETING_CAPACITY.md), not run yet.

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
- **Mini-player (Android, iOS)**: **Minimize** or the system back gesture turns the call screen into a small card over the app: the stage's video, the status, mute, return, leave and, while sharing, "Stop sharing". The LiveKit room is now outside the call screen's modal, so minimizing does not reconnect, and the screen share is held by `NativeShareSession`, so it continues. The card is dragged to a corner or moved with the screen reader action "Move to another corner". The pin and the view are kept. A failed join always shows the full call screen. It is in-app only, not the system's picture-in-picture.
- **Behaviour change**: the Android back gesture in a call used to leave the call. It now minimizes.

### Accessibility

Every control is a labelled button with its pressed state. Page Up and Page Down turn pages while the focus is in the stage (not in a text field or the side panel). Pinning keeps the focus on the same button although the tile moves. Page changes and a lost pin are announced politely; speaker changes are not announced. Quality is shown as bars and words, never color alone. Nothing animates, and LiveKit's own transitions are off with reduced motion. Coarse pointers get 44 px targets.

### Quality and weak link (T041.02)

The only inputs are T029's: LiveKit's `ConnectionQualityChanged` and the remote video cap of the media session, now also published as `CallMediaState.videoCap` (optional). No statistics are collected for the UI.

| T029 cap | Stage |
|---|---|
| high, medium | all videos of the page |
| low | "Your connection is weak: less video": at most 4 remote videos, the shared screen first; the other tiles show initials and "Video paused" |
| off | "Your connection is weak: audio only": initials on every remote tile. Subscriptions are kept (T029 already stopped the streams), so video returns without renegotiation |

One's own quality is in the bar; another person's tile is marked only when their link is weak or lost. The existing call status line still announces the change.

### Video subscriptions (T041.03)

Only the remote cameras and screens on the current page are subscribed. A video that comes on screen is subscribed at once; one that leaves is dropped after 2 s, so a quick page flip costs nothing; one published off screen is dropped at once. Microphones are never touched: everyone is always heard. `autoSubscribe` stays on, so audio needs no new code path and older clients are unaffected.

### Participant cap (T041.03, F226)

There was no cap on this base. Every way into a call's media is a join token and every token needs the person's T028 reservation, so the cap is checked immediately before the reservation, in the same transaction and under the same row locks (`requireCallSeat` in `backend/platform/call_capacity.go`, called by `/answer` and `/token`).

- Refusal: `409 call_full`, "This call is full (25 people). You can join when someone leaves.". No reservation, grant or token is written.
- `CALL_MAX_PARTICIPANTS`: 2 to 150, default **25**, the size this gate covers. The server refuses to start on an invalid value.
- A seat belongs to a person. It is kept through token refreshes, reconnecting and a takeover by their other device, and is free once they leave or the sweeper marks them gone.
- An accepted person who has not connected holds the seat for 2 min 5 s, as long as the issued token can still be used. The 30 s connect window alone would let a late joiner become the 26th.
- No migration. No new route, so no new revocation matrix column.
- Web: a full call keeps ringing and shows the reason. Before this change every 409 on answer read "is no longer available".

Access rules are unchanged: the cap is checked after the room access, the active-call and the device checks, so an outsider still gets the uniform 404 and learns nothing about the size.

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

Final runs on commit `68ce8ab` (the later commits change documents only). The Go command, queue and container setup are those of the task rules.

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| `TestCallCapacity*`, `TestCallSeat*`, `TestAnswer*`, `TestCallLifecycle*`, `TestMeeting*` (SQLite) | pass, 139.7 s |
| `TestRevocationMatrix` without `-short` (SQLite) | pass, 164.0 s |
| `go test -short ./...` | pass except the known, unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg); platform package 1622 s |
| PostgreSQL 18: cap, seat and answer tests, including the concurrent race for the last seat | pass, 69.4 s |
| PostgreSQL 18: `TestRevocationMatrix` without `-short` | pass, 660.6 s |
| Web: `tsc --noEmit` | clean |
| Web: full vitest | 1163 passed (1163); files: 161 passed (161) |
| Mobile: `tsc --noEmit` | clean |
| Mobile: full vitest | 1253 passed (1253); files: 141 passed (141) |

The PostgreSQL container and network were removed afterwards.

### Visual check

The web stage was rendered in headless Chromium with LiveKit's own `simulateParticipants` (24 people, generated video, no server) at 1440×900, 390×800 and 844×390, from a temporary page that is not committed. It showed, and led to fixes for, a collapsed strip at desktop size, unreadable colors on the dark call background and captions overlapping the page controls on a phone on its side. After the fixes nothing overflowed at any of the three sizes. With the SDK's real publication objects the stage kept 4 videos subscribed on a weak link, 3 of 4 tiles at 390 px (the fourth is oneself) and 2 in speaker view sideways. Full screen opened on the dialog, Escape closed it without reaching the dialog, and the focus stayed on the pin button. Native screens were not rendered on a device or emulator.

## QA mapping

| Case | Automated here | Open |
|---|---|---|
| QA-041-01 (25 people, share, speaker) | layout, paging, subscriptions, share and speaker rules for 25 synthetic people on both clients; 25 server joins | real media, real devices, responsiveness under load |
| QA-041-02 (26th seat, poor network) | 26th refused on `/token` and `/answer`; the race for the last seat; fewer videos, then audio only, then recovery from T029's cap | a real poor network, two real clients racing |
| E020 | cap enforced atomically (step 2) | steps 1 and 3–7: after T038, T039 and T040 are merged, with real clients |

## Pending lab (not done, not claimed)

1. T041.04: actual media and host controls on real devices at 25 people. Procedure: [`MEETING_CAPACITY.md`](../lab/MEETING_CAPACITY.md).
2. CPU, memory and bandwidth with 25 people in gallery and speaker view, and the decoded-frame proof that off-page video is not received.
3. Full screen in Firefox and Safari; mini-player placement, drag and keyboard overlap on Android and iOS; screen sharing while minimized, including the iOS broadcast picker.
4. VoiceOver, TalkBack and NVDA passes.
5. T035's physical-device gate, on which T041 depends.

## Limits

- Guests (T037) are not on this base and have their own grant table, so the cap does not count them until the merge step in the task report is done.
- T038's meeting capacity defaults to 100 seats. The call's cap of 25 is the lower one, so a meeting above 25 needs `CALL_MAX_PARTICIPANTS` raised, with load evidence.
- Calls written before T028 have no participant rows and are not counted.
- An audio call keeps its simple screen: the stage, the slots and the tile indicators are for video calls. The mini-player works for both.
