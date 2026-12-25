# Test builds of the app

Calls, push messages and the new font need a real app build. Expo Go is not enough.

**Never use the EAS profile `preview` for tests. It talks to the real server.** The same is true for `production`. Tests use the build below (`development`) or `staging` with an own test server.

## Android, on this computer

| Step | Command |
|---|---|
| 1. Start the test server | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\start-server.ps1 -OnePassword` |
| 2. Make the build | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\build-android.ps1` |
| 3. Connect the phone by USB, allow USB debugging, unlock it | |
| 4. Install | `adb install -r D:\wm\mobile\android\app\build\outputs\apk\debug\app-debug.apk` |
| 5. Give the phone a way to this computer | `adb reverse tcp:8081 tcp:8081` and `adb reverse tcp:18090 tcp:18090` |
| 6. Start the code server | in `mobile\`: `$env:EXPO_PUBLIC_SERVER_URL='http://127.0.0.1:18090'; npx expo start --dev-client --port 8081` |
| 7. Open the app on the phone | choose the server `http://127.0.0.1:8081` |

`adb` is in `D:\SchachMobileQA\android-sdk\platform-tools`. The script `scripts\mobile-e2e\tools.ps1` finds it.

- **The real app stays.** The test build has its own app id `com.schachengineers.workspace.qa`, so both can be on one phone. The tests delete the data of the app they start, so they refuse the id of the real app.
- **Both apps can look alike.** The new app is called Workplace. The test build shows the version `1.0.0-qa` in the app info.
- **No real server.** The build only knows `127.0.0.1:18090`. On the phone that is this computer over USB.
- **Short folder.** The build runs in `D:\wm`, because long paths break the C++ parts on Windows. It is a copy. Change nothing there. It needs about 8 GB, and 15 GB must stay free.
- **For the last tests:** `build-android.ps1 -Release` makes the app like the one for the store, with its code inside. Add `-Emulator` for the Android emulator of the computer. It comes out as `apk\release\app-release.apk`.
- **For the phones of the team:** `build-android.ps1 -Staging https://test.work.schachengineers.com` makes the app "Workplace Staging" for the test server. It has its own app id `com.schachengineers.workspace.staging`, so the real app stays. It runs only on real phones: the emulator looks for x86_64 code and closes it at once. Without `STAGING_GOOGLE_SERVICES_JSON` (the path of the Firebase file) it gets no alerts while it is closed.
- A new build is only needed when packages, `app.config.ts`, `plugins/` or `modules/` change. All other changes come from the code server.

## iPhone

Waits for the owner: iPhone builds and accounts come later (decision 15).
