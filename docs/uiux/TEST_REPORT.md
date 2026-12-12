# Test report

Test environment is Windows 11 with Expo SDK 58. Use the [Maestro flows](../../mobile/.maestro) against an isolated backend and the corresponding native app ID when a target becomes available.

| Check | Baseline | Redesigned branch |
| --- | --- | --- |
| Mobile type checking and ESLint | Passed | Passed |
| Full Vitest suite | 537 tests across 86 files passed | 559 tests across 88 files passed |
| Android and iOS Hermes export | Both passed | Both passed with all five final navigation icon assets |
| Android prebuild | Existing generated projects absent | Clean isolated prebuild passed. Gradle APK build in progress. |
| iOS binary and native tests | No Xcode or device | Blocked |
| React Native Web layout | 56 cases | Initial 56 cases, two exact wordmark measurements, two interactive tab runs and 109 follow-up layout checks |
| Expo Router route sweep | Follow-up check | All 34 paths visited. Four early redirects corrected and retested, three synthetic detail records rendered and ten Back controls navigated. |
| Maestro flow parser | New flows | All 8 YAML files validated |
| Android and iOS Maestro execution | No native target | Blocked. Device discovery found Chromium only. |
| Expo Go local API smoke | The launcher previously defaulted to production | Local `192.168.1.9:8080` reached through LAN. A real `NativeClient` call signed in with a fictional Member and loaded scoped bootstrap. Account data and credentials were omitted from evidence. |

The simulated components exercised authentication and MFA, staged reset, task and independent review, report pagination and export permission, finance workflow and retries, team request scoping, chat and alerts, onboarding and access changes, and goal and calendar controls. They use local mocks for platform behavior. The local API smoke uses a real backend fixture and an in-memory secure-storage adapter. [Regression scopes](REGRESSION_REPORT.md)

To reproduce the automated native source checks from `mobile/`:

```bash
npm run typecheck
npm run lint
npm test -- --maxWorkers=2
npm run export -- --output-dir /path/to/local/export
```

Fixture screenshot details and bounds are in the [visual comparison](BEFORE_AFTER_COMPARISON.md) and follow-up [page alignment review](PAGE_ALIGNMENT_REVIEW.md).
