# Lab: device controls and screen sharing (T032)

Procedures for the T032 items that need real devices, real browsers and native builds. None of them has been run yet (see [`evidence/T032_DEVICE_CONTROLS.md`](../evidence/T032_DEVICE_CONTROLS.md#pending-lab-evidence-not-done-not-claimed)). Record every run in the execution record of [QA-032-01](../qa/M4.md#qa-032-01), [QA-032-02](../qa/M4.md#qa-032-02) and [E016](../e2e/M4.md#e016), with build numbers, OS versions, browser versions and the LiveKit server version.

## Prerequisites

- The lab stack from [`README.md`](README.md) and [`RTC_CONNECTIVITY.md`](RTC_CONNECTIVITY.md) (LiveKit reachable, relay optional).
- Web: Chrome (latest stable), Firefox (latest), Safari 18+ on macOS. A second monitor or a tab with a moving marker: open `data:text/html,<body style="font:48px monospace"><div id=t></div><script>setInterval(()=>t.textContent=new Date().toISOString(),100)</script>` and also a page with 12 px body text (readability check).
- Android: a development or preview build made with `npx expo prebuild --clean` then `eas build --profile preview --platform android`, on one phone with Android 14 or 15 and, if possible, one with Android 10–13. Notification permission granted (for the "Stop sharing" notice).
- iOS: an EAS build (`eas build --profile preview --platform ios`) with the App Group `group.com.schachengineers.workspace` enabled for both `com.schachengineers.workspace` and `com.schachengineers.workspace.WorkspaceScreenShare` in the Apple developer account (EAS asks to provision the extension; the plugin adds `extra.eas.build.experimental.ios.appExtensions`). iPhone with iOS 17 or 18; optionally an iPad.
- A Bluetooth headset (HFP) and a wired or USB-C headset.
- Three accounts in one company, members of one group room; a second company for the tenant switch; an announcement channel with one moderator and one member.

## Build checks (once per native build)

1. `npx expo prebuild --clean` succeeds. In `android/app/src/main/AndroidManifest.xml`: `FOREGROUND_SERVICE_MEDIA_PROJECTION` permission, the meta-data `io.livekit.reactnative.expo.ENABLE_SCREEN_SHARE_SERVICE=true`; the merged manifest of the build contains `com.oney.WebRTCModule.MediaProjectionService` with `foregroundServiceType="mediaProjection"`.
2. In `ios/`: a `WorkspaceScreenShare` target (app extension, ReplayKit linked), embedded in the app ("Embed App Extensions" / Copy Files phase), entitlements with the App Group on both targets, and in the app's `Info.plist` `RTCAppGroupIdentifier` and `RTCScreenSharingExtension`.
3. The local Expo module `schach-call-media` is linked: `npx expo-modules-autolinking resolve` lists it; Android `MainApplication` / iOS `ExpoModulesProvider.swift` includes `SchachCallMediaModule` and `SchachCallOrientationSubscriber`.
4. Expected failure checks: remove `enableScreenShareService` from the LiveKit plugin options and confirm prebuild stops with "Screen sharing on Android needs …"; restore it.

## QA-032-01 — readable frame and user-controlled stop

1. Web (Chrome) starts a video call with Android and iOS in the room. Share a tab with the moving marker. On Android and iOS confirm:
   - the share takes the stage (fitted, not cropped), the 12 px text page is readable, the marker moves (no frozen frame);
   - `chrome://webrtc-internals` on the sender: outbound `screen_share` at up to 1920×1080, about 15 fps, `degradationPreference` maintain-resolution, `contentHint` detail; record frames sent and the receivers' frames decoded (frame counters).
2. Web: press **Stop sharing** in the red banner. Viewers return to the speaker/previous layout within 2 s; no black tile remains. Repeat using Chrome's own "Stop sharing" bar: same result, banner gone, "Screen sharing stopped." shown to the sharer.
3. Android shares: press **Share screen**, accept the system dialog ("Start now" / entire screen). Switch to another app: the share continues; the status-bar capture indicator and the Workspace "Stop sharing" notification are visible. Tap **Stop sharing** in the notification: the share ends for every viewer. Repeat and stop from the in-call banner.
4. iOS shares: press **Share screen**, the system broadcast picker opens with "Workspace" selected; press **Start Broadcast**. Confirm the screen is published only after the 3-second countdown (viewers see nothing before). Go to another app: the red status pill is shown; stop from the pill or Control Center: viewers' layouts recover and the app shows "Screen sharing stopped.". Repeat and stop from the in-call banner (the extension ends itself with "Screen sharing stopped in Workspace.").
5. Pin: on web pin a participant's camera while someone shares; the pin wins; stop the share while it is pinned: "The pinned video ended. Showing the active speaker." on every viewer that pinned it. Gallery view shows shares first.

## QA-032-02 — no unauthorized track publication

1. Web: press **Share screen** and cancel the picker. Expected: "Screen sharing did not start because permission was not given. Nothing was shared."; LiveKit room (`lk room participants list` or the dashboard) shows no `screen_share` track.
2. Android: cancel the MediaProjection dialog. iOS: dismiss the broadcast picker without starting (and separately: start, then stop within the countdown). Expected as in 1; no `screen_share` track at any moment.
3. Announcement channel: the member cannot join the call (T020/T028 rule). The moderator can share. Decode the member's and moderator's tokens if issued (`canPublishSources`): only the moderator's video grant lists `screen_share`. Try publishing a screen track with a modified client using a grant without `screen_share`: LiveKit refuses it.
4. Audio call: no share control on any client; the grant lists only `microphone`.
5. Switch company or sign out on the sharing web tab and on the sharing phone while sharing: the share stops at once (the room disconnects), the notification disappears (Android), the broadcast ends (iOS: the extension finishes itself once the app closes the socket), and no track remains in the room.
6. Background a phone during a video call with the camera on: the camera track is muted/unpublished while in the background (no background camera capture) and comes back when the app returns, unless the person turned it off.
7. Deny the camera and microphone permissions in system settings, then join: the call explains where to allow them ("… Allow it in the device Settings …" / "… your browser's site settings …").

## E016 — screen sharing and audio devices

Steps 1–5 are covered by QA-032-01/02 above. Step 6 (Bluetooth) and the audio route assertions:

1. Android, audio call, earpiece in use. Connect the Bluetooth headset: audio moves to it within 2 s and "Bluetooth connected. Call audio now plays through it." is shown. Disconnect it: audio goes back to the **earpiece** (never the loudspeaker in an audio call) with "Bluetooth disconnected. Call audio now plays through the phone.". In a video call it goes to the speaker. Record `adb shell dumpsys audio` (active device) before and after each step.
2. Android: plug a wired headset; choose **Use speaker**; end the call; start another call without the headset: the remembered route (speaker) is used; with the headset connected, the headset wins.
3. iOS: connect AirPods during a call: the system moves audio; the app shows "Bluetooth connected …". **Choose audio output** opens the system route picker; **Use speaker** forces the speaker. Record the route (Control Center audio card) at each step.
4. Web: in **Audio and video settings** choose a USB headset microphone and speaker (Chrome/Edge); leave and rejoin: both remembered. Unplug the headset during the call: "Your microphone was disconnected. Using …"; plug it back: "Using … again.". Firefox/Safari: the speaker list is replaced by the system-output note.

## Interruptions and rotation (T032.04)

1. iOS: during a call, receive a regular phone call and decline it; then accept one and end it. Expected: the microphone is shown muted to the others during the interruption ("Your microphone is paused by a phone call, Siri or another app. You are still in the call."), unmuted afterwards when iOS allows resuming ("Your microphone is back on."), otherwise "The interruption ended. Unmute when you are ready to talk." The participant stays in the call on the server (no `left`; `media_active` again after the interruption if the transport reconnected).
2. iOS: invoke Siri during a call: same as 1.
3. Android 12+: receive a GSM call during a call (mode change) and, separately, start a voice recorder app that takes the microphone (silenced recording). Same expectations as 1.
4. Rotation: in a video call rotate the phone: the call screen turns to landscape (Android: full sensor; iOS: all but upside down), the gallery uses 3 columns sideways; leaving the call returns the app to portrait. In an audio call the screen stays portrait. iPad: orientations follow Info.plist outside calls.

## Expected evidence to attach

- Screen recordings of the sharer and each viewer, frame counters from `webrtc-internals` / `getStats()` (outbound `framesSent`, inbound `framesDecoded`), LiveKit room track listings at each step, `adb shell dumpsys audio` extracts and iOS route screenshots, and the decoded `canPublishSources` of each grant used in QA-032-02 step 3.
