# Workspace store release checks

**Release status on 22 December 2026 — hold for signed device acceptance.** The requested target remains a private Workspace app for the organizations described in the [distribution guide](../../mobile/README.md#private-distribution). No store record, production server, signing credentials or distribution choice was changed.

## Browser end-to-end checks

For the expanded 23 December suite build the current API and set `REPORT_QUESTIONS_ENABLED=true` on the isolated container. Run from the repository root with a **fresh fictional demo database**. Use the [isolated Docker setup](WEB_MOBILE_PARITY_VERIFICATION_2026-12-22.md#reproduce) on loopback port 19364. Do not forward the port to an existing service. The tests create records, including a direct message to a fictional account, and sign out. The expanded suite creates a room, enables workflow automation, creates a scoped service account, edits a workflow, changes stage settings, creates and closes a webinar and requests and cancels an audit export. It leaves expense drafts unsubmitted. The optional `QA_SECOND_FIXTURE=1` selects a second dedicated demo database at loopback port 19365.

Use a fresh shell for this test export. Keep its origin separate from all native exports. Playwright must be available locally. Set `QA_PLAYWRIGHT` to the module directory if needed and `QA_CHROMIUM` or `QA_WEBKIT` to a matching browser executable. With `QA_WEBKIT` unset the runner uses Chromium.

```powershell
Push-Location mobile
$env:EXPO_NO_DOTENV='1'
$env:EXPO_PUBLIC_SERVER_URL='https://mobile.example.invalid'
$env:EXPO_PUBLIC_EXPO_GO_SERVER_PIN='1'
.\node_modules\.bin\expo.cmd export --platform web --no-minify --max-workers 2 --output-dir ../data/mobile-store-qa/web
Pop-Location
node scripts/qa-mobile-redesign.cjs
```

The runner serves Metro's exported Expo Router app in memory. It accepts requests only at the fictional origin, forwards API calls to the demo server and supplies session storage and a confirm dialog for two empty browser implementations. It disables WebSockets to exercise polling. A browser print spy inspects the isolated print frame without sending a job to a printer. No adapters are written to the app or native build. Changes to Metro output may require updating the test adapters. Stop the disposable container after testing.

| Test | Observed result |
| --- | --- |
| Chromium 140 at 360 × 780, light | Passed the Expo journey with touch input. |
| WebKit 26 at 390 × 844, dark | Passed the same journey with touch input. |
| Authentication | Rejected password, successful sign-in, session restoration, no browser registration as a phone, canceled sign-out, confirmed sign-out and cold signed-out reload. |
| Tasks | Incomplete form disabled, date shortcut, creation, search, checklist save, status change and 1.5 hours logged. Reload verified checklist, status and the saved time note. |
| Company switch | Cancel preserved the original company. Confirm opened a second company. Searching there for the new task returned no matches. Switched back before finance. |
| Navigation | Chat filter and recovery, one direct message verified after reload, Inbox views, module search, account security and devices. |
| Finance | Incomplete draft disabled, successful draft creation and exact 1,300.50 amount after reload. |
| Requests | Checked successful POST counts and unexpected API errors. |
| Separate web application | Narrow Chrome passed the existing parity runner for tasks, People search, calendar, meeting scheduling and guest links with and without an account cookie. |

The browser tests cover app screens, the client, server requests, authorization responses and database persistence. They do not exercise Keychain, Android Keystore, notifications, native dialogs, installed deep links, media devices or live call delivery. See the [redesign acceptance matrix](NATIVE_REDESIGN_2026-12-22.md#open-acceptance-and-rollout).

## Store preparation

The final dependency check passed with Expo 58.1.4 and React Native 0.88.2. Expo Doctor passed all 20 checks. No direct app libraries were added. The resolved production configuration passed the local checks below.

From `mobile/`, run `npm run check:store` with the production Android Firebase **file path** in `GOOGLE_SERVICES_JSON` or the ignored developer file. This reads the Android package identifier without logging file contents. It also checks versioning, distribution, Expo plugin results, the app icon, permissions, transport policy and the ReplayKit extension group. The command cannot verify a remote secret or signing credential.

For release bytecode use a separate clean shell, with no staging or Expo Go overrides.

```powershell
$env:EXPO_NO_DOTENV='1'
$env:EAS_BUILD_PROFILE='production'
$env:EXPO_PUBLIC_SERVER_URL=(Get-Content eas.json -Raw | ConvertFrom-Json).build.production.env.EXPO_PUBLIC_SERVER_URL
npm run export -- --max-workers 2 --output-dir ../data/mobile-store-qa/native
```

| Gate | Local evidence | Required before submission |
| --- | --- | --- |
| Android | The React Native default target is API 36. Isolated Expo prebuild generated the app package, incoming call activity and services and removed the overlay permission. The Firebase client package matched locally. | Inspect the final merged manifest and signed AAB, confirm the remote Firebase file, signing key, target SDK, native library page-size support, call notifications and foreground service declarations. Verify the applicable [Play target policy](https://developer.android.com/google/play/requirements/target-sdk). |
| iOS | Expo introspection found microphone, camera and photo descriptions, push entitlement, VoIP, audio, remote notifications and matching ReplayKit app groups. | Build the signed app and broadcast extension with a compatible Xcode and SDK. Verify matching build numbers, distribution profiles, production APNs, final privacy manifests and release removal of Expo development discovery keys. Check [Apple upload requirements](https://developer.apple.com/support/upcoming-requirements/). |
| Store listings | The Workspace artwork was updated on 23 December. The store check verifies an opaque 1024 × 1024 RGB icon, adaptive layers and splash dimensions. | Approve final artwork, screenshots from real builds, privacy disclosures, reviewer access, release notes and target organization IDs. Verify account and distribution setup in both consoles. |
| Device acceptance | Mobile MCP listed no device. Maestro offered only a browser. | Test signed builds from internal distribution on Android and iOS, including an iPad. Run [native flows](../../mobile/.maestro/README.md) on a disposable fixture. Record build, device, OS, role and results. Include camera, denied permissions, offline retry, call interruption, screen sharing, notification navigation, accessibility and recovery. |
