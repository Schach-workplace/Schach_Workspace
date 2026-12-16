# iOS CallKit and PushKit lab procedure (T031)

Covers the device-only parts of T031: T031.04 (provisioned build, DND and expiry), QA-031-01, QA-031-02 and the iPhone legs of E012 and E013. Code and automated tests are described in [T031_IOS_CALLKIT.md](../evidence/T031_IOS_CALLKIT.md). **None of the steps below has been run.** Record results in the evidence file only after running them on real devices.

Nothing in this file is a secret. The APNs key, key id and team id go only in `deploy/lab.env` and `deploy/lab-secrets/` (both ignored), as in [README.md](README.md).

## 1. What you need

| Item | Notes |
|---|---|
| Apple Developer account with the app id | The app id must have **Push Notifications** enabled. PushKit VoIP pushes use the same capability; there is no separate VoIP certificate when you use a token (`.p8`) key. |
| APNs auth key (`.p8`) | The one already used for ordinary pushes (T005.02). Store it at `deploy/lab-secrets/apns-auth-key.p8`. |
| Two iPhones on iOS 17 or later | "iPhone A" (callee, the device under test) and optionally "iPhone B" (second device of the same person). One must be locked during the tests. |
| One web browser or Android phone | The caller ("Caller"), signed in as a different person in the same company. |
| A second browser signed in as the callee | Used to answer or decline "elsewhere". |
| The lab stack | [README.md](README.md) sections 1 to 3, with HTTPS reachable from the phones. LiveKit and a relay as in [RTC_CONNECTIVITY.md](RTC_CONNECTIVITY.md). |

## 2. Server configuration

In `deploy/lab.env`, next to the T005.02 APNs values:

```
APNS_AUTH_KEY_FILE=/run/lab-secrets/apns-auth-key.p8
APNS_KEY_ID=<10 characters>
APNS_TEAM_ID=<10 characters>
APNS_BUNDLE_ID=<the app's bundle identifier>
APNS_VOIP_ENABLED=true
```

- The VoIP topic is `APNS_BUNDLE_ID` + `.voip`. It is derived, not configured.
- `APNS_VOIP_ENABLED=true` with a missing or unreadable key makes the server refuse to start. That is intended (fail closed). Check `docker compose logs app` for `APNS_VOIP_ENABLED` if it does not start.
- Each token carries its own environment, which the app reads from the `aps-environment` entitlement of its embedded provisioning profile (`sandbox` for a development build, `production` for ad-hoc; App Store and TestFlight builds have no embedded profile and report `production`). On `BadDeviceToken` the server retries once in the other environment and stores the one that worked. `APNS_SANDBOX` does not affect VoIP pushes.
- Without `APNS_VOIP_ENABLED`, `PUT /api/devices/{device}/voip` answers 503 `voip_unavailable`; the app then keeps its in-app ringing and ordinary call alerts. Run test 6.8 in this state once.

## 3. Provisioned build (T031.04)

1. `cd mobile && npx expo prebuild --platform ios --clean`. Check that `ios/<App>/Info.plist` has `UIBackgroundModes` containing `audio` and `voip`, and that the entitlements file has `aps-environment`. Both come from `plugins/withCallKit.js`.
2. Check that `ios/Podfile.lock` lists `SchachCallKit` (the local module in `modules/schach-callkit`) and `LiveKitWebRTC`.
3. Build a development build with EAS (`eas build --profile development --platform ios`) or Xcode with automatic signing for the team. For the production-environment checks in 6.9, build an ad-hoc or TestFlight build: EAS writes `aps-environment = production` for those.
4. Install on iPhone A. Sign in once **while unlocked**. This is required once after an upgrade: it re-saves the session in the keychain with "after first unlock" access, so the app can read it while the phone is locked.
5. Confirm registration on the server (PostgreSQL):

   ```sql
   SELECT device_id, environment, left(token, 8) AS token_prefix, updated_at
   FROM communication_voip_tokens ORDER BY updated_at DESC LIMIT 5;
   ```

   One row for iPhone A, environment `sandbox` for a development build, `production` for ad-hoc/TestFlight.

Record: build profile, iOS version, device model, app version, the row above (token prefix only, never the full token).

## 4. Useful queries

Outcome of each VoIP ring and cancel push:

```sql
SELECT call_id, device_id, ring_outcome, ring_attempts, rung_at, cancel_reason, cancel_outcome, cancelled_at
FROM communication_call_voip_pushes ORDER BY created_at DESC LIMIT 10;
```

Ordinary pushes for the same call (should show `superseded` for iPhone A's call alert):

```sql
SELECT id, device_id, kind, outcome FROM communication_pushes
WHERE kind = 'call_started' ORDER BY created_at DESC LIMIT 10;
```

Call and participant state (T028):

```sql
SELECT id, phase, end_reason FROM communication_calls ORDER BY created_at DESC LIMIT 3;
SELECT call_id, user_id, state, device_id FROM communication_call_participants ORDER BY updated_at DESC LIMIT 6;
```

## 5. Recording

For each test write: date, build, iOS version, device, lock state, Focus state, what the phone showed (screen recording from a second phone or the built-in recorder where possible), how long from "Call" on the caller to the iPhone ringing, the rows from section 4, and pass or fail. Do not paste tokens, keys or message content.

## 6. Tests

### 6.1 QA-031-01: answer a real VoIP call on a locked iPhone

1. iPhone A signed in, app swiped away (not running), phone locked, Focus off, ringer on.
2. Caller starts an audio call in a direct conversation with the callee.
3. Expected: iPhone A shows the full-screen system call UI within a few seconds, with the caller's name and the app name, as an audio (or video) call. No message content anywhere.
4. Slide to answer. Expected: the app opens behind the lock screen call UI, the call connects, Caller and callee hear each other within about 5 s. The CallKit timer runs.
5. Lock button once: audio continues. Speaker and mute in the system UI work; muting in the system UI mutes the microphone in the app and the reverse (acceptance "CallKit state and remote audio match").
6. Hang up in the system UI. Expected: the call ends in the app, the caller sees the callee leave, `communication_call_participants` shows `left`.
7. Repeat with a video call. Expected: answer from the lock screen gives audio; the video appears after unlocking and opening the app.

### 6.2 QA-031-02a: caller cancels before a late push

1. iPhone A locked. Put it in Airplane mode.
2. Caller starts a call and cancels it after 5 s.
3. Turn Airplane mode off within 30 s.
4. Expected: either nothing rings, or the system call UI appears and ends at once ("Call ended" / missed), within a few seconds. Never a call that can be answered. `communication_call_voip_pushes` shows the ring and, if it was delivered, `cancel_reason = ended`.
5. If it appeared, try to answer before it ends. Expected: the answer fails and the app shows "The call from ... is no longer available." No LiveKit join (check the LiveKit room list: no participant for the callee). This is "no ghost join, never a grant after cancellation".

### 6.3 QA-031-02b: answered or declined on another device

1. Callee signed in on iPhone A (locked) and on a web browser.
2. Caller calls. Both ring. Answer in the browser.
3. Expected: iPhone A's system call UI ends within a few seconds with "answered elsewhere" (no missed-call entry). `cancel_reason = answered_elsewhere`, `cancel_outcome = accepted`.
4. Repeat, declining in the browser of a **direct** call: iPhone A stops with "declined elsewhere". For a **group** call, declining on the web stops only that person's devices; others keep ringing.
5. Two iPhones of the same person: answer on both within one second. Exactly one joins; the other ends with "answered elsewhere" and joins nothing.

### 6.4 QA-031-02c: no CallKit permission or CallKit unavailable

1. Settings, Workspace: there is no CallKit switch, but check these cases:
   - Signed out on iPhone A (Settings or app). Call the person. Expected: iPhone A does not ring at all (`communication_voip_tokens` has no row for it after sign-out), and ordinary notifications do not arrive either.
   - Server without `APNS_VOIP_ENABLED` (6.8): the ordinary call notification arrives instead.
2. A phone with a China mainland storefront: Apple does not allow CallKit there. This build has no storefront check; record the behaviour if such a device is available and file it.

### 6.5 Expiry (T031.04)

1. iPhone A locked. Caller calls and waits without anyone answering.
2. Expected: the system UI rings for at most 60 s (T028 ring window), then ends as unanswered; the caller sees "missed". No cancel push is sent for a missed call (`cancel_outcome` is `skipped` or `expired`); the phone's own expiry timer ended it. Workspace calls do not appear in the Phone app's Recents.
3. Push delivered late: put the phone in Airplane mode, call, wait 70 s, turn Airplane mode off. Expected: nothing rings (APNs `apns-expiration` equals the ring expiry), or the UI appears and ends immediately.

### 6.6 Do Not Disturb (Workspace) and Focus (iOS) (T031.04)

1. Workspace DND on for the callee (T025/T026, account menu). Caller calls. Expected: no VoIP ring and no ordinary alert; `ring_outcome = suppressed_dnd`. If the app is open in the foreground, its own poll still finds the call and shows it through CallKit, as the in-app incoming screen did before T031. Record what is shown.
2. Conversation muted or device "quiet": `ring_outcome = quiet`, no ring.
3. Workspace DND off, iOS Focus "Do Not Disturb" on, with Workspace **not** in allowed apps and calls allowed from "Favourites": the call is reported to CallKit and shows in the lock screen as silenced (no sound or vibration). Record exactly what is shown.
4. Same with Focus set to "Allow calls from: Everyone": the call rings.
5. Same with Workspace added to the Focus's allowed apps: record whether it rings (it should).
6. Record Focus filters and "Silence unknown callers" behaviour: calls use a generic handle, not a phone number or contact.

### 6.7 Sign-out and company departure

1. During a ringing call on iPhone A, sign out from another device ("sign out everywhere") or remove the callee from the company. Expected: iPhone A's ring ends within about 4 s (revalidation) or on the cancel push; no join is possible.
2. Sign out on iPhone A while a call is active. Expected: the CallKit call ends, the room is left, and no further VoIP pushes arrive (call the person again: nothing rings).

### 6.8 Server without VoIP credentials

1. Unset `APNS_VOIP_ENABLED`, restart the app container, open the app on iPhone A.
2. Expected: the app keeps its in-app incoming call screen and the ordinary call notification arrives for calls (older behaviour). No CallKit UI.

### 6.9 Production environment

Repeat 6.1 with a TestFlight or ad-hoc build. Expected: `environment = production` and the call rings. A wrong environment shows `ring_outcome = gone` and the token row removed.

### 6.10a Token state after APNs errors (fix round 1)

1. Edit the iPhone's row to the wrong environment: `UPDATE communication_voip_tokens SET environment='production' WHERE device_id='<iPhone A>'` on a development build. Call the person.
2. Expected: the call rings; the row's `environment` is back to `sandbox` and `status = active` (the server retried in the other environment).
3. Uninstall the app on iPhone A (its token becomes unregistered at APNs after a while), call again. Expected: `ring_outcome = gone`, the row has `status = retired` and stays; ordinary alerts would go to the device again. Reinstall and sign in: a new token registers (`status = active`).

### 6.10 E012 and E013 iPhone legs

Run the iPhone legs of E012 (one-to-one call, incoming on a locked phone) and E013 (group call, several devices of the same person) with the steps above as the incoming-call part. Record the media checks as in the E012/E013 scripts.

### 6.11 Duplicate report of the same call (fix round 1, to confirm)

1. App open in the foreground on iPhone A (its poll reports rings to CallKit), then lock it at once.
2. Caller calls. The poll and the VoIP push both report the same call; the second report reuses the call's UUID.
3. Expected: one system call UI only, and the app keeps receiving VoIP pushes afterwards (call again 2 minutes later: it rings). If the second call does not ring, iOS treated the duplicate report as a PushKit violation: record it as a failure.

### 6.12 Audio engine handoff (fix round 1)

1. Answer a call from the lock screen (6.1). Expected: two-way audio within about 5 s, and no "audio session activation failed" in the device log (Console app, filter `com.livekit.react-native-webrtc` and `SchachCallKit`).
2. During the call, receive a regular phone call and decline it, or let Siri interrupt. Expected: Workspace audio returns afterwards.
3. After hanging up, start an in-app call (not through CallKit's lock screen). Expected: audio works (engine availability was restored).

### 6.13 Microphone prompt while locked

1. Fresh install, never grant the microphone, sign in, lock the phone.
2. Call the person and answer from the lock screen. Expected: the answer cannot complete (the permission prompt cannot show while locked); after about 20 s CallKit ends the call as failed, no reservation is taken (the person's web client keeps ringing), and the app explains it when opened.

## 7. Failure notes for the tester

- iOS kills an app that receives a VoIP push and does not report a call. The native module always reports first, then ends stale calls, so this should never happen. If the app stops receiving VoIP pushes after a crash, delete and reinstall, then note it as a failure.
- The first call after upgrading from a build before T031, on a phone that stayed locked since the upgrade, may fail to answer (the old keychain item is not readable while locked). Step 3.4 avoids it; record it if seen without 3.4.
