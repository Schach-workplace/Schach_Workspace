# Workspace native smoke flows

Run these flows against a **disposable Android emulator or iOS simulator** with a development build or an isolated staging build. Start your isolated application backend with fictional data and point the build's `EXPO_PUBLIC_SERVER_URL` at it. `subflows/open-fixture-login.yaml` accepts only `127.0.0.1` or `localhost` with port. On Android, `adb reverse` lets the device reach that port of this computer, and `scripts/mobile-e2e/run.ps1` sets it. The login screen must display that exact host and port. [Maestro local execution guide](https://docs.maestro.dev/maestro-cli/run-your-first-test-with-the-maestro-cli)

Pass `QA_APP_ID=com.schachengineers.workspace.qa` for the development build or `QA_APP_ID=com.schachengineers.workspace.staging` for the staging build. Every other app is refused. Never aim these flows at a personal device or a live account.

A flow signs in through `subflows/sign-in.yaml`: it clears the app state and checks the displayed fixture host before typing credentials. With `QA_SIGNED_IN=yes` the app only starts again with the person of the flow before. Every start of the app denies all device permissions, so a permission given before the run is lost. `subflows/allow-devices.yaml` answers the questions of the phone for microphone and camera, and `subflows/allow-alerts.yaml` the one for alerts. Keep a separate simulator for this suite. A retained Keychain session can prevent the sign-in screen from appearing. Resolve it by signing out of the fixture account before testing or by using a fresh dedicated simulator.

**New since December 2026:** start flows with `scripts/mobile-e2e/run.ps1` on an Android phone over USB, against the local test server of `docs/mobile-redesign/TEST_DATA.md`. Only the test apps `com.schachengineers.workspace.qa` (made with `scripts/mobile-e2e/build-android.ps1`) and `com.schachengineers.workspace.staging` are accepted. Flows clear the app data, so the real app `com.schachengineers.workspace` is always refused.

The flows of the redesign are in the folders, one for each part of the app. [full-run.md](full-run.md) has the order of one complete run and what each flow needs. The values and the missing test data are in `docs/mobile-redesign/evidence/flows-missing-data.md`. The files in this folder itself are short smoke tests:

| Flow | What it checks |
| --- | --- |
| `connect-policy.yaml` | A founder opens Chat and recording rules from People, leaves a rule without a change, and cannot ask for the activity record without a purpose |
| `auth-invalid.yaml` | Password visibility, a rejected sign-in and the email the user entered |
| `auth-reset-validation.yaml` | Reset entry and client rejection of a malformed pasted link |
| `navigation-search.yaml` | The five tabs, Projects from Home, and a search without a result in Chat and in More |
| `finance-draft-validation.yaml` | A new expense names what is missing, and leaving the form saves nothing |
| `welcome.yaml` | Restored sign-in goes directly to Home |
| `task-draft.yaml` | A member can reach required fields, expand optional details and close without submitting |
| `account.yaml` | Account settings and canceling sign-out |
| `ai-chat.yaml` | Ask AI about one project, open the task behind the answer, and New chat |
| `ask-about-tasks.yaml` | Reports, Ask about tasks: own words find one of the ready questions, and only Show answer asks the server |

The reset flow requires password-reset availability on the fixture server. Use the development email logger with `EMAIL_LOG_ONLY=true` and no SMTP credentials. The flow stops at client validation. The finance flow leaves the amount empty, reads the red text, and leaves the form without saving. The authenticated flows share a sign-in subflow that can accept a fresh six-digit authenticator code. Prefer an isolated smoke account without MFA for the complete suite, and pass `QA_MFA_CODE` for a dedicated MFA run.

Use a test user of `docs/mobile-redesign/TEST_DATA.md` and its disposable password. `subflows/sign-in.yaml` accepts only addresses of `schach.demo`, `meridian.demo` and `example.test`. The server must be on this computer: `127.0.0.1` or `localhost`, with port. Maestro can save screenshots and command logs locally. Keep those artifacts private and use fixture credentials for every run. [Maestro parameter reference](https://docs.maestro.dev/maestro-flows/flow-control-and-logic/parameters-and-constants)

Run from `mobile/` on a host with Maestro 2.13.0 and an available device. The shell variables below refer to the isolated fixture and the device selected for this test.

```bash
maestro list-devices
maestro check-syntax .maestro/*.yaml .maestro/subflows/*.yaml

maestro --platform android --device "$ANDROID_DEVICE_ID" test \
  -e QA_APP_ID="$QA_APP_ID" -e QA_SERVER_HOST="$QA_SERVER_HOST" \
  -e QA_EMAIL="$QA_EMAIL" -e QA_PASSWORD="$QA_PASSWORD" .maestro

maestro --platform ios --device "$IOS_SIMULATOR_ID" test \
  -e QA_APP_ID="$QA_APP_ID" -e QA_SERVER_HOST="$QA_SERVER_HOST" \
  -e QA_EMAIL="$QA_EMAIL" -e QA_PASSWORD="$QA_PASSWORD" .maestro
```

For a single flow, pass its YAML file in place of `.maestro`. The files under `subflows/` are invoked by the entry flows. [Maestro test discovery](https://docs.maestro.dev/maestro-flows/workspace-management/test-discovery-and-tags)

The Windows development workspace had no attached Android emulator or iOS simulator. The YAML check exercises Maestro's parser. Native selector matching, permission prompts, VoiceOver, TalkBack and physical call or push behavior still require a device run.

The AI flows use the isolated Workspace demo dataset and a server started with `REPORT_QUESTIONS_ENABLED=true`. `ai-chat.yaml` expects the October financial close project and task SCH-1005.

## A timeout counts from the last tap

Maestro counts the `timeout` of `extendedWaitUntil` from the last tap or other action, not from the start of the wait.
A second wait after a long one without a tap between them must have the time of both. Otherwise it stops at once,
although the app is right.
