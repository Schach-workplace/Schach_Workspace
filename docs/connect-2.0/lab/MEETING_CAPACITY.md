# Lab: meeting layouts and capacity (T041)

Procedures for the T041 items that need real media, real devices and the merged host controls (T039, T040). None of them has been run yet (see [`evidence/T041_MEETING_LAYOUTS.md`](../evidence/T041_MEETING_LAYOUTS.md#pending-lab-not-done-not-claimed)). Record every run in [QA-041-01](../qa/M5.md#qa-041-01), [QA-041-02](../qa/M5.md#qa-041-02) and [E020](../e2e/M5.md#e020) with build numbers, OS and browser versions and the LiveKit server version.

The plan's gate (QA-041, E020) is 25 people. The product limit since 2026-12-26 is 500 for a meeting; everybody may speak, show the camera and present (product owner, 2026-12-27). `MEETING_FREE_SPEAKERS` lowers the number of speakers for a weaker server; everybody after them listens until a host lets them speak (`backend/platform/meeting_large.go`). A call, huddle or voice room without a meeting holds 50. **Neither 50 nor 500 has been load-tested on a real media server; the load run below must pass at 50, and again at 500 with microphones and cameras on, before a customer relies on it.**

The automated 25- and 50-person fixture (`shared/communication/callCapacity.fixture.ts`) proves layout, paging, subscription rules and the cap. It carries no media, so it cannot stand in for any step below.

## Prerequisites

- The lab stack from [`README.md`](README.md) with a relay from [`RTC_CONNECTIVITY.md`](RTC_CONNECTIVITY.md). `CALL_MAX_PARTICIPANTS=50` unless a step says otherwise (unset means 500 for a meeting).
- One group room with 53 members in a lab company and a scheduled meeting in it. The occurrence capacity (T038) at 50 or more, so the call's own limit is the one tested.
- **Real clients, at least 8**: Chrome, Firefox and Safari on three computers; two Android phones (one Android 14+); two iPhones (one iOS 17+); one guest in a browser (T037).
- **The rest, 17 (42 for the load run)**: signed-in browser profiles of lab members, each with a moving test camera: Chrome with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`. Spread them over enough machines that no machine is above 80 % CPU. Do not use `lk load-test` participants to fill seats: they bypass the app's join token, so they take no seat and prove nothing about the cap.
- `chrome://webrtc-internals` or `getStats()` on one web client, and the LiveKit participant list (`lk room participants list`).

## QA-041-01 — 25 people, a share and an active speaker

1. All 25 join the meeting's video call. Every client shows "25 people". Compare with the LiveKit participant list and the server's participants (`GET /api/companies/{cid}/calls/{call}`).
2. Decoded media: on every real client, confirm it hears one speaker from each platform and sees moving video. Record inbound audio `totalSamplesReceived` and video `framesDecoded` growing over 10 s.
3. Gallery view, web at 1440×900: 12 tiles on page 1 of 3 (or more with shares). Turn pages with **Next** and with Page Down. Within 3 s of a page change the new tiles move; in the stats the inbound video tracks with growing `framesDecoded` are only those of the page (at most 12). Audio from people on other pages continues.
4. Phones: 4 tiles upright, 6 sideways. Same checks.
5. Speaker view: two people talk in turn. The stage moves about a second after the first stops, not on a cough or a short "yes". Two people talking over each other do not make it jump.
6. Someone shares a screen: it takes the stage everywhere within 2 s and leads the gallery. Pin a person: the pin wins for that viewer only. Stop the share: the stage returns to the speaker.
7. **Full screen** on Chrome, Firefox and Safari (desktop): the whole call screen fills the display, mute and Leave work, Escape returns and the call continues. On iPhone Safari the button is not offered.
8. Mini-player on Android and iOS: **Minimize** (and the Android back gesture) keeps the call; open a chat, send a message, switch tabs, type with the keyboard open. The card shows the speaker, mute works, dragging moves it to a corner. While the phone shares its screen, minimize and open another screen of the app: viewers see it, and **Stop sharing** in the card ends it. Put the app in the background and bring it back. Return to the call: the pin and the view are kept. Then:
   - **Camera**: with the camera on, minimize: the card says "Camera paused while minimized" and the others see the camera off. Return: it is on again. Turn it off, minimize, return: it stays off. Minimize and turn it on in the card: the card says "Your camera is on" and the others see it.
   - **On top**: with the card shown open a sheet, a sheet from that sheet and AI chat. The card stays visible and usable on each. Press it there: the call screen opens over the sheet.
   - **Voice notes** (iPhone above all): minimize, press play on a voice note and try to record one. Both are refused with a message, and the others hear the person throughout. Start playing a note, then answer a call: two-way audio works and the note does not come back after the call.
   - **Ended elsewhere**: minimize on two phones, then end the call for everyone from a third. Both say "The call in … has ended.". Turn on airplane mode on one until it gives up: it says it was disconnected.
9. Accessibility: with VoiceOver and TalkBack reach every control of the stage, the page controls and the card, including the card's "Move to another corner" action. With NVDA or VoiceOver on the web, pinning keeps the focus on the same button. Repeat the web steps with the keyboard only, at 200 % zoom, at 390 px width and with reduced motion on.

Record CPU and memory of one phone and one laptop after 10 minutes, and inbound kbps with 25 people in gallery and speaker view.

## QA-041-02 — one person too many and a poor network

Steps 1–4 can run at 25 with `CALL_MAX_PARTICIPANTS=25`. Repeat them at 50 as part of the load run.

1. With the call full, one more person on the web and one on a phone press **Join** at the same time. Both read "This call is full (50 people). You can join when someone leaves."; the LiveKit list never shows more people than the limit.
2. One person leaves; the two press Join again at the same time. Exactly one gets in.
3. A person inside drops their network for 20 s and returns: they keep their seat.
4. Block the LiveKit webhook at the proxy and force-stop one phone's app. Its seat is free within a minute.
5. Poor network on one laptop and one phone (`tc netem` on the router, or Network Link Conditioner): 5 % loss and 300 kbps down, then 10 % loss and 100 kbps. Expected: first "Your connection is weak: less video" with at most four videos, then "Your connection is weak: audio only" with initials on the tiles and no new video subscriptions (`chrome://webrtc-internals`). Audio stays understandable throughout (record `concealedSamples`), the app does not crash or leave, and the others see that person marked "Weak connection". Remove the limit: video returns within a minute without rejoining.

## Load: 50 people on a real media server

Required before a customer relies on the limit of 50. Use the production size of the LiveKit and TURN servers, with the app's other load from the [scale runbook](../runbooks/SCALE_RELIABILITY.md) running.

1. 50 people in one video call: 8 real clients, 42 browser profiles with moving cameras. 15 minutes in gallery view, then 15 with a shared screen and people talking in turn.
2. Then 10 such calls at once, or as many as the pilot expects, and state the number. Extra rooms may use `lk load-test`, because they test the media server and not the cap.
3. Record for each phase: LiveKit CPU, memory and egress Mbps; TURN egress; packet loss and concealed audio on the real clients (p50, p95); time to first audio and first video for late joiners; CPU, memory and battery on one phone and one laptop.
4. Pass: concealed audio p95 at or below 2 %, joins within the plan's call setup target (p95 5 s), no client crash or forced leave, media server CPU at or below 70 %. If 50 fails, set `CALL_MAX_PARTICIPANTS` to the largest size that passes and report it.

## E020 — host controls at capacity (after T038, T039 and T040 are merged)

With the 25 people from above:

1. The host stops one attendee's permission to share; that person's share control goes and a running share ends. The co-host mutes an attendee from their tile and asks them to unmute. The microphone must stay off until that person turns it on.
2. Three attendees raise hands: their tiles come first, in order, on every client. An attendee votes in a poll.
3. A presenter shares; repeat step 6 of QA-041-01 with hands raised.
4. The host ends the meeting for all: every client shows the end within 5 s, the LiveKit room is gone, and the history lists the meeting once.

Attach the participant list, the decoded-media counters, the permission changes (LiveKit participant `permission` and the `connect:` audit rows) and screen recordings of one client per platform.
