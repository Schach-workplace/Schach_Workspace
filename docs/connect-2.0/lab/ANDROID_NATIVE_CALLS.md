# Android native call delivery: lab procedure (T030.04)

How to prove T030 on real Android phones with a release build: QA-030-01, QA-030-02, E012 and E013, plus the audio focus and routing checks of T030.03. Nothing in this file is a result. Record results in the evidence file ([`../evidence/T030_ANDROID_CALLS.md`](../evidence/T030_ANDROID_CALLS.md), "Lab results") with the device, Android version, build id and time of each run.

No secret belongs in git: the Firebase service account JSON, `google-services.json`, the upload/release keystore and its passwords live only on the build machine or in EAS secrets.

## 1. What you need

| Item | Notes |
|---|---|
| Lab stack | [README.md](README.md) (trusted HTTPS, T005) and [RTC_CONNECTIVITY.md](RTC_CONNECTIVITY.md) (LiveKit reachable; TURN optional) |
| Phone A | Android 14 or 15 (full-screen intent permission and FGS type rules apply). Google Play services. A SIM is not needed |
| Phone B | Android 10–13, ideally another vendor (Samsung/Xiaomi battery policies differ from Pixel) |
| Phone C (optional) | Android 8.0–9 (Telecom via Core-Telecom backport) or a device without `android.software.telecom` (some tablets): proves the fallback |
| Caller | Web browser on a second machine (person Alice) |
| Accessories | Bluetooth headset (HFP), wired headset or USB-C headset |
| Accounts | Alice and Bob in the same company; Bob signed in on Phone A, Phone B and a web browser |

## 2. Firebase and the server (once)

1. Create (or reuse) a Firebase project for the lab app id (`app.config.ts` `android.package`). Download `google-services.json` to a folder **outside the repository** (it is not in `.gitignore`; never commit it) and set `GOOGLE_SERVICES_JSON=<absolute path>` for the build (`app.config.ts` reads it), or use an EAS file secret named `GOOGLE_SERVICES_JSON`.
2. Create a service account allowed to send with the Firebase Cloud Messaging v1 API. Put its JSON on the server host only and point `FCM_SERVICE_ACCOUNT_FILE` at it (T026 provider, set in the ignored `lab.env`). Check the server log for the FCM provider being enabled at start.
3. Server must run a build that contains migration 84 (`communication_devices.call_delivery`, `communication_call_push_cancels`). Check: `SELECT column_name FROM information_schema.columns WHERE table_name='communication_devices' AND column_name='call_delivery';` returns one row.

## 3. Release build

1. `cd mobile && npx expo prebuild --platform android --clean` (generates `android/` with the T030 config plugin `plugins/withNativeCalls.js`).
2. Check the generated project before building, and record the output:
   - `android/app/src/main/java/<package path>/` contains `NativeCallEngine.kt`, `NativeCallStore.kt`, `SchachCallMessagingService.kt`, `SchachCallTaskService.kt`, `SchachIncomingCallActivity.kt`, `SchachNativeCallsModule.kt`, `SchachTelecomCallService.kt`.
   - `AndroidManifest.xml` has `MANAGE_OWN_CALLS`, `FOREGROUND_SERVICE_PHONE_CALL`, `FOREGROUND_SERVICE_MICROPHONE`, `USE_FULL_SCREEN_INTENT`, `POST_NOTIFICATIONS`; `SchachTelecomCallService` with `foregroundServiceType="phoneCall|microphone"`; `SchachCallMessagingService` with the `MESSAGING_EVENT` filter at priority 1; `tools:overrideLibrary="androidx.core.telecom"`.
   - `android/app/build.gradle` has `androidx.core:core-telecom:1.0.0`.
   - `MainApplication.kt` adds `SchachNativeCallsPackage()`.
3. `cd android && ./gradlew :app:dependencies --configuration releaseRuntimeClasspath | grep -E "core-telecom|firebase-messaging|kotlinx-coroutines-android"` and record the resolved versions. If Gradle resolves a different `core-telecom`, record it; if the build fails on a Core-Telecom API name, record the compiler error verbatim (the templates were written without a compiler; see the evidence file).
4. Build a signed release: `./gradlew :app:assembleRelease` (or `eas build -p android --profile production`). Debug builds do not count for T030.04 (Metro, dev menu and debuggable flags change background behaviour).
5. Install on each phone, sign in as Bob, allow notifications when asked, open the workspace once. Server check:
   `SELECT id, platform, provider, call_delivery, active FROM communication_devices WHERE user_id=<bob>;` shows `android_telecom_v1` on the phones (Phone C without Telecom: empty), `''` on the web device.
6. On Android 14+: Settings > Apps > Workspace > "Full screen notifications" (or "Display over other apps / full-screen intent") must be allowed; record its default after install from the store build vs sideload.

## 4. Runs

Run each row on Phone A and Phone B. **Cold** = phone rebooted and app not opened since boot, or app swiped from recents and the process killed with `adb shell am kill <package>` (not force-stop, which stops FCM delivery; that is QA-030-02 row 4). **Background** = app opened then Home pressed. **Locked** = screen off for at least 1 minute with a PIN/biometric lock.

Record for each run: time Alice pressed call, time the phone rang (lock screen / heads-up / full-screen), what the ringing UI showed before and after validation (provisional "Incoming Workspace voice call" then caller name), time to audio both ways, the OS call state (system call chip / status bar, `adb shell dumpsys telecom | grep -A3 "Call id"`), audio route shown by the app vs the OS, and the server rows below.

Server rows after each run:

```sql
SELECT user_id, state, reason, device_id, reservation_id FROM communication_call_participants WHERE call_id=<id>;  -- Bob: one device
SELECT device_id, reason, outcome, attempts FROM communication_call_push_cancels WHERE call_id=<id>;
```

### QA-030-01: answer from a locked phone

| # | State | Steps | Expect |
|---|---|---|---|
| 1 | Locked, background | Alice calls Bob (voice) | Full-screen ring on the lock screen within 3 s of the push; caller name appears after validation; the ringtone goes on after the name appears, until answer, decline, the end or the power key (Android 16 stops the sound of a notification that is posted again, so `SchachRinger` rings); it follows ringer mode |
| 2 | Locked, cold | Same | Same; the headless task validates without the app UI |
| 3 | Locked | Press Answer | Keyguard asks for the PIN first (by design: the call screen holds company data); after unlock the app opens, joins; Alice hears Bob and Bob hears Alice; the system shows an ongoing call; `communication_call_participants` names exactly one device for Bob |
| 4 | Locked | Cancel the PIN prompt | No answer, no reservation; ringing continues until Alice cancels or the ring window ends; then missed |
| 5 | Video, locked | Alice video-calls | Same as 1–3; camera starts only after unlock and join |
| 6 | Active call | Press the OS / notification hang-up | Call ends for both; Telecom call gone; FGS notification gone; mic indicator off |
| 7 | Active call | Alice hangs up | Bob's OS call state ends within 3 s; mic indicator off |
| 8 | Locked | Answer with the Bluetooth headset button (no unlock) | Ring stops; "Unlock your phone to join the call"; no media and no mic indicator until unlock; unlock within 30 s joins; without unlock the call is dismissed after 30 s (fix round 1, I4/I3) |
| 9 | Locked | Look at the full-screen call screen | Fixed copy "Unlock to see who is calling", no caller name above the keyguard |
| 10 | Answered from the notification, then app sent to background before the join | Ongoing notification: "Tap to open Workspace to enable the microphone" if Android refused the microphone service type; opening the app enables it (I5). Record the Android version |
| 11 | Unlocked, app not running: answer with the headset button, ignore the "connecting" notification for 35 s, then open Workspace | The call is dismissed at 30 s; opening the app takes no reservation ("The call was not answered in time."); Alice's web tab, if it rings, can still answer (fix round 2, N1) |

### QA-030-02: denial and force-stop (run each separately)

| # | Condition | Steps | Expect |
|---|---|---|---|
| 1 | Notifications denied (Settings > Apps > Workspace > Notifications off), then reopen the app once | Alice calls | Registration shows `call_delivery=''`; no native ring; the in-app ring (T028) shows when the app is in the foreground; the call becomes missed in history; no Telecom call is created |
| 2 | Notifications denied while already registered (deny without reopening) | Alice calls | Nothing rings natively (the ring notification is refused by the OS and caught); in-app ring when foreground; missed in history. Record whether the FGS start was refused |
| 3 | Microphone denied | Alice calls, Bob answers from the native UI | Prejoin blocks before `/answer`: the native call is dismissed with "unavailable", no reservation is taken (Bob's other devices keep ringing), no audio captured (mic indicator never on); Bob sees the permission message when the app opens |
| 4 | Force-stop (Settings > Apps > Force stop) | Alice calls | FCM is not delivered to a force-stopped app (Android rule): no ring; missed in history; the next launch shows the missed call. No ring stop push errors other than `skipped`/`accepted` |
| 5 | Full-screen intent denied (Android 14+) | Locked phone, Alice calls | Heads-up notification instead of full-screen; answer still possible after unlock |
| 6 | Battery saver / restricted background (vendor) | Alice calls, cold | Record whether the high-priority push woke the app; if not, record the vendor setting |
| 7 | App in foreground, notifications denied | Alice calls | The in-app ring shows (never hidden behind an invisible native ring) (I9) |

### E012 / E013: one reservation, answer elsewhere

| # | Steps | Expect |
|---|---|---|
| 1 | Phone A and Phone B both locked, web open: Alice calls | All three ring |
| 2 | Answer on the web | Both phones stop ringing within 3 s (push `call_cancel` reason `answered_elsewhere`, and realtime when the app is alive); Telecom disconnect cause "answered elsewhere"; `communication_call_push_cancels` rows `accepted` for A and B |
| 3 | Answer on Phone A, then within 1 s press Answer on Phone B | B's answer is refused by `/answer` (T028 reservation); B dismisses with "answered elsewhere"; media only on A |
| 4 | Answer on Phone B while offline (airplane mode), then reconnect | No media; B dismisses after the server says the call is answered/ended; no late reservation |
| 5 | Alice cancels before anyone answers | All stop ringing; missed in history; cancel rows `cancelled` |
| 6 | Bob declines on Phone A | Phone A stops; T028 decides whether the others keep ringing (direct call: call declined, all stop) |
| 7 | Ring window ends | All stop; missed; cancel rows `missed` |
| 8 | Bob signs out on Phone A, Alice calls | Phone A does not ring; its device row has `active=false`, `push_token=''`, `call_delivery=''`; no cancel row for Phone A |
| 9 | Bob switches company on Phone A during a ring from company 1 | Ring continues; answering switches back to company 1 first |
| 10 | Announcement channel where Bob is not a moderator / Bob left the group | Bob cannot start a call there; Bob receives no ring for a call in a group he left (T002 policy) |

### T030.03: audio focus and routing (during an active call on each phone)

| # | Steps | Expect |
|---|---|---|
| 1 | Start: earpiece | The app's route row shows Earpiece selected; audio from earpiece |
| 2 | Tap Speaker in the app | Audio moves to speaker; the OS call UI (status bar chip / volume panel) agrees |
| 3 | Connect a Bluetooth headset | Telecom moves to Bluetooth; the app shows Bluetooth selected without a tap |
| 4 | Answer the call from the headset button (ringing phase) | Same as Answer in the app: prejoin, `/answer`, join |
| 5 | Plug a wired headset | Route becomes Wired headset; unplug returns to earpiece/speaker as the OS decides |
| 6 | Mute from the OS (headset button / system UI) | The app's mic shows muted; Alice stops hearing Bob |
| 6b | Mute in the app, then switch speaker / connect Bluetooth | Stays muted (an OS route event never un-mutes) (I6) |
| 6c | Bluetooth headset connected while it rings, then answer in the app | The route row shows Bluetooth and the other endpoints at once, without a route change (fix round 2, N2); a second call afterwards starts unmuted |
| 7 | Another app plays music during the call | Music ducks or pauses (call audio focus); resumes after hang-up |
| 8 | A cellular call arrives during the Workspace call | OS offers hold/answer; record what happens to the Workspace call (expected: set inactive, media continues or mutes per OS) |
| 9 | DND on, Workspace not allowed | Call does not ring audibly; notification is silent; missed in history |
| 10 | Phone C (no Telecom): full call | Legacy path: SchachCallService FGS, LiveKit AudioSession, speaker/earpiece toggle; in-app ring only when foreground |

## 5. Teardown

Sign Bob out on each phone (confirm the device rows in run E013-8), remove the lab app, delete the service account key if it was created for the run, and remove the downloaded `google-services.json` and the generated `mobile/android/` folder from the build machine if they are not needed.
