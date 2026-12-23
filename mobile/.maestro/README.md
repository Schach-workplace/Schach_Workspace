# Workspace native smoke flows

Run these flows against a **disposable Android emulator or iOS simulator** with a development build or an isolated staging build. Start your isolated application backend with fictional data and point the build's `EXPO_PUBLIC_SERVER_URL` at it. Use `http://10.0.2.2:8080` for a host service on the standard Android emulator, or an address reachable from your selected device. The login screen must display that exact host and port. [Maestro local execution guide](https://docs.maestro.dev/maestro-cli/run-your-first-test-with-the-maestro-cli)

Pass `QA_APP_ID=com.schachengineers.workspace.staging` for a staging fixture served over HTTPS on the private host and port. Use `QA_APP_ID=com.schachengineers.workspace` only on a disposable emulator with a development fixture build. Never aim these flows at a personal device or a live account.

Every entry flow clears app state, starts with device permissions denied and checks the displayed fixture host before typing credentials. Keep a separate simulator for this suite. A retained Keychain session can prevent the sign-in screen from appearing. Resolve it by signing out of the fixture account before testing or by using a fresh dedicated simulator.

**New since December 2026:** start flows with `scripts/mobile-e2e/run.ps1` on an Android phone over USB, against the local test server of `docs/mobile-redesign/TEST_DATA.md`. Only the test apps `com.schachengineers.workspace.qa` (made with `scripts/mobile-e2e/build-android.ps1`) and `com.schachengineers.workspace.staging` are accepted. Flows clear the app data, so the real app `com.schachengineers.workspace` is always refused.

| Flow | What it checks |
| --- | --- |
| `connect-policy.yaml` | Requires an isolated founder with retention and export rights. Open the editor, cancel and verify an empty export request cannot be submitted. |
| `auth-invalid.yaml` | Password visibility, a rejected sign-in and the email the user entered |
| `auth-reset-validation.yaml` | Reset entry and client rejection of a malformed pasted link |
| `navigation-search.yaml` | Sign-in, conversation search recovery, Inbox views and module discovery |
| `finance-draft-validation.yaml` | A finance-enabled account can open a draft and see that incomplete details block saving |
| `welcome.yaml` | Restored sign-in goes directly to Today |
| `task-draft.yaml` | A member can reach required fields, expand optional details and close without submitting |
| `account.yaml` | Account settings and canceling sign-out |
| `ai-chat.yaml` | Project-scoped AI Chat, opening an authorized task source and resetting the conversation |
| `ask-about-tasks.yaml` | A natural-language report proposal followed by a separate report run |

The reset flow requires password-reset availability on the fixture server. Use the development email logger with `EMAIL_LOG_ONLY=true` and no SMTP credentials. The flow stops at client validation. The finance flow leaves a required field empty and closes the form after checking the disabled save action. The authenticated flows share a sign-in subflow that can accept a fresh six-digit authenticator code. Prefer an isolated smoke account without MFA for the complete suite, and pass `QA_MFA_CODE` for a dedicated MFA run.

Use a fixture address under `example.invalid`, its disposable password and a private network host with port. Maestro can save screenshots and command logs locally. Keep those artifacts private and use fixture credentials for every run. [Maestro parameter reference](https://docs.maestro.dev/maestro-flows/flow-control-and-logic/parameters-and-constants)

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

The AI flows use the isolated Workspace demo dataset and a server started with `REPORT_QUESTIONS_ENABLED=true`. The chat flow expects the October financial close project and task SCH-1005.
