# Expo SDK 58 upgrade verification

Date: 2 November 2026. Local source upgrade for the existing iPhone Expo Go testing flow. Changes are in the working tree; historical native-build evidence is not requalified by this upgrade.

## Changes

- Expo 58.0.22, SDK/runtime 58.0.0, React Native 0.88.1 and React/React DOM 19.3.0.
- Expo-managed modules, router, worklets, Reanimated, screen/safe-area libraries and React types aligned with Expo's SDK 58 recommendations; `package-lock.json` regenerated.
- LiveKit React Native pinned to the existing 3.0.0 integration, matching the existing WebRTC 144.2.0 dependency. Unrestricted resolution selected LiveKit 3.1.0, which requires WebRTC 150.1.0; that separate native-call upgrade is outside this change.
- Keyboard view ref uses React Native's public `ViewInstance` type. Optional list components use `undefined` when absent, satisfying the strict TypeScript API without opting out of it.
- The historical-report retry test edits a date within its generated completed period. A fixed September 2026 date became earlier than the default period start in November and disabled the test's retry button; the fixture now remains valid across months while checking frozen retry identity/body.
- Current mobile and deployment guides reference SDK 58 and document approved Expo tunnel testing. Historical reports remain historical.

## Executed checks

| Check | Result |
| --- | --- |
| `npx expo install --check` | Dependencies up to date |
| `npm ls --depth=0` | No invalid or missing direct dependencies |
| Manifest/lock dependency and devDependency comparison | Exact match |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass |
| `npm test -- --reporter=json --outputFile=/tmp/schach-sdk58-tests-final.json` | 89 files, 515 tests passed |
| `npx --yes expo-doctor` | 20/20 checks passed |
| `npx expo export --platform ios --platform android --output-dir /tmp/schach-sdk58-export` | Both Hermes exports completed; 33 assets |
| Public approved tunnel manifest | HTTP 200; `runtimeVersion=exposdk:58.0.0`, `sdkVersion=58.0.0` |
| iPhone development bundle fetched through public tunnel | HTTP 200; 6,981,267 bytes |
| Tunnel status and `/_expo/open?platform=ios&runtime=expo` | HTTP 200; launch discovery returns the direct Expo Go URI |

The first full suite reported 514/515 tests passing; the date-dependent retry fixture was corrected and the full suite then passed. Type and lint checks were rerun after the final source edits.

Dependency installation initially failed while combining the prior lock/tree with the new SDK. A fresh staged resolution through Expo's installer succeeded after preserving the existing LiveKit version. No `--force` or `--legacy-peer-deps` was used.

## Runtime and remaining acceptance

The owner authorized an internet-accessible Expo testing tunnel. A new SDK 58 Metro server was started with `npm run start:go -- --tunnel --port 8081 --clear`. The launch URI is session-specific; use the current CLI QR code rather than retaining a historical hostname.

The tunnel's legacy `/_expo/link` redirect returned HTTP 504 even though local redirect, public manifest, status and launch discovery worked. Use the direct Expo Go URI from launch discovery/CLI in the QR code; do not treat the browser redirect as a verified entry point.

Follow-up: the user also reported a gateway timeout after scanning the direct SDK 58 QR. A separate ngrok launch was prepared but automatic approval review rejected it because the provider required explicit consent. When asked, the user chose local Wi-Fi. The ngrok session was not started; its added dependency and script were removed. Current testing runs `npm run start:go -- --port 8081` on the local network, with public tunnel testing stopped. The local `/status` and Expo Go launch-discovery endpoints respond successfully; iPhone IP/local-network-permission diagnostics are pending.

Later follow-up: after another default Expo tunnel showed the same gateway timeout on the phone, a dedicated `npm run start:iphone` script was added (`--go --lan --port 8081`). The verified old project tunnel was gracefully stopped. The current LAN manifest and iPhone development bundle returned HTTP 200, with runtime `exposdk:58.0.0` and a 6,981,191-byte bundle. TypeScript and lint passed again. The computer can ping the supplied iPhone IP, but an iPhone-originated Safari `/status` result and successful native launch still need confirmation.

The previous phone logs demonstrated successful tunnel access followed by an SDK 58-versus-57 rejection. Actual SDK 58 iPhone launch, layout, authentication, permissions and workflow acceptance still require the user's device. Expo Go continues to exclude native calls and remote push. No signed iOS/Android binary, generated native-project upgrade, physical call/push test or production deployment was performed here.

References: [Expo SDK upgrade procedure](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/), [SDK 58 release notes](https://expo.dev/changelog/sdk-58), [React Native strict TypeScript API](https://reactnative.dev/docs/strict-typescript-api).
