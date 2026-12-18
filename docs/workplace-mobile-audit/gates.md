# Physical device, accessibility and approval checks

[Plan and scope](../workplace-mobile-feature-parity-uiux-revamp-plan.md) · Snapshot b027dac · 15 December 2026 IST

### Accessibility risks and acceptance probes

These are review findings requiring verification, not confirmed failures. References relative to mobile/src.

| ID | Concern | Evidence and action | Required outcome | Case |
| --- | --- | --- | --- | --- |
| A01 | Tab scaling | Inspect one-line capped labels at 320 and 200% in app/(tabs)/_layout.tsx:59 | All five names are discoverable with no ambiguous truncation | TC-M07-T01-003 |
| A02 | Company identity | Switch two similarly named companies with large text in WorkspaceFrame.tsx:125–143 | Company and role can be distinguished visually and by speech | TC-M07-T01-004 |
| A03 | Badge scope | Compare 0, 1 and 101 unread updates at WorkspaceFrame.tsx:293 | Badge caps visually, full spoken count and category stay correct | TC-M07-T01-005 |
| A04 | Contrast | Measure light boundaries in mobileTheme.ts:8–14 against white and canvas in every state | Normal text 4.5 to 1, large text and essential control distinctions 3 to 1 | TC-M07-T01-006 |
| A05 | Notice duration | Read an error after FeedbackBanner.tsx:155 timeout with reduced motion | Error remains recoverable, announces once and has a non-swipe dismissal | TC-M07-T01-007 |
| A06 | Modal focus | Open and close compact and full sheets at ConnectUI.tsx:155–175 via keyboard or escape | Focus is contained, ordered and restored with background inaccessible | TC-M07-T01-008 |
| A07 | Validation and keyboard | Submit a long form with a bottom field invalid using KeyboardFrame.tsx:28–45 | First invalid label, corrective message and submit action stay above keyboard | TC-M07-T01-009 |
| A08 | Media semantics | Seek and pause without dragging using ChatVoiceNote.tsx:123–145 | Elapsed time is spoken on demand and controls have equivalent non-gesture actions | TC-M07-T01-010 |
| A09 | Dense metrics | Read KPI and goal trends at OverviewScreen.tsx:281–298 with high text scaling | Units, periods and trend are available without color or visual chart inference | TC-M07-T01-011 |
| A10 | Reach and targeting | Measure hit regions in Calls.tsx:433 and chat controls one-handed at system insets | Controls have 48 shared units, distinct states, safe edges and no overlap | TC-M07-T01-012 |

### Notification operating states

Use signed physical builds, both platforms where applicable. Each row maps to the case listed. Any unsupported background delivery is measured separately from foreground reconciliation.

| Case | State | Action | Required behavior |
| --- | --- | --- | --- |
| TC-M06-T04-003 | Foreground | Open active view and send one alert | Updates refresh without duplicate presentation. Incoming uses in-app controls |
| TC-M06-T04-004 | Background | Go Home and send a due alert | If shown, tapping reauthorizes the correct source |
| TC-M06-T04-005 | Normal termination | Let OS reclaim process then tap an alert | Restore session then route once or explain denial |
| TC-M06-T04-006 | Android force stop | Stop isolated app from Settings then send | Reopen manually and reconcile Inbox. No guaranteed delivery |
| TC-M06-T04-007 | iOS force quit | Swipe away then trigger background work and an alert | Measure displayed alerts separately from suspended background handlers. Reconcile after launch |
| TC-M06-T04-008 | Locked | Lock then send a sensitive review | Only fixed copy is visible. Require unlock and current authority |
| TC-M06-T04-009 | Restart | Reboot and reconnect then launch | Token and authorized state converge without replaying stale actions |
| TC-M06-T04-010 | Offline and reconnect | Disable network beyond TTL then reconnect | No expired ring. Inbox and unread state recover |
| TC-M06-T04-011 | Disabled | Disable OS alerts after opting in | No prompt loop. App still shows unread state |
| TC-M06-T04-012 | Permission denied | Decline first prompt then open preferences | Clear settings path and no false registration success |
| TC-M06-T04-013 | Granted later | Grant in Settings and return | Recheck consent and bind one current token |
| TC-M06-T04-014 | Battery saver | Enable low-power mode and wait for a due event | Record deferral separately and reconcile on open |
| TC-M06-T04-015 | Android restricted | Restrict background work and retry | Respect OS limits and recover without duplicate work |
| TC-M06-T04-016 | iOS Focus | Schedule Focus during a due task | Respect suppression and compare history after Focus |
| TC-M06-T04-017 | Expired token | Use a provider stub returning terminal invalidation | Retire only matching token and allow registration of replacement |
| TC-M06-T04-018 | Signed out | Sign out before queued delivery and tap an old alert | No private view or new valid send |
| TC-M06-T04-019 | Two devices | Register same identity twice and acknowledge on one | Each eligible device at most one logical intent and converged read state |
| TC-M06-T04-020 | Two companies | Switch from A to B then tap an A hint | Verify membership, handle active call explicitly and restore only authorized A |
| TC-M06-T04-021 | Temporary failure | Stub provider retry response then success | Backoff is bounded and healthy recipients progress |
| TC-M06-T04-022 | Stale or repeated hint | Open stale ID twice while authorization changes | One safe fallback without private data. A failed network lookup can be retried |

## M01 device status

15 December 2026 IST, Windows amd64. Evidence for M01-T02 at b027dac.

| Probe | Observation | Remaining gate |
| --- | --- | --- |
| Android host | ADB 37.0.4, Temurin 21, SDK platform 37.0, build tools 36 and 37. Emulator acceleration reports WHPX usable. No listed AVD or installed system image | Disposable emulation remains optional. Require physical signed checks |
| Moto | User authorized and enabled wireless debugging. Repeated adb devices -l and adb mdns services checks on default and fresh server yielded no target. Mobile MCP returned no devices. Maestro exposed no native target | Obtain current wireless connection address and port, pair if necessary, verify authorized device and test package. No phone session, installation, data reset or UI run took place |
| iOS | No Mac/Xcode runner, signing profile or iPhone established here | Supply dedicated signing and physical test access |
| Maestro 2.13.0 | Syntax checked all 11 YAML files, eight entries and three subflows | No flow executed. Avoid state-clearing flows on the personal phone |
| Metro | Mobile lint and typecheck exited 0. Both development exports succeeded. Each contained the pinned local URL once and zero occurrences of the production hostname | No installable signed build, app launch or runtime result |

From mobile, used `node node_modules/expo/bin/cli export --dev --no-bytecode --max-workers 1 --platform android --platform ios --output-dir <isolated-directory>`. JavaScript evidence fingerprints for this local run

| OS | Bytes | SHA-256 |
| --- | ---: | --- |
| Android | 6,537,148 | `37cc6c7586ea43392bb7ecce66d06c8d300e28b9c7ba0c2f956099150a129c17` |
| iOS | 6,538,084 | `6f01e7f958cb4bf314e6d18dc3d25a0281b21dc474b5df89e10a5b1eb7ed3ec1` |

Prepared using Expo SDK 58 with dotenv loading off, development server URL pinned to http://127.0.0.1:18091 and no supplied Google services file. Use a dedicated QA identity to avoid overwriting a real installation. On connection verify the endpoint and reverse only necessary loopback ports. Check first frame, login, switch, project list before assignment, return navigation, offline recovery, reader order and large text. Restore device settings and remove test reverses. Record redacted Android and iOS runs separately. Provider tests stay blocked by [delivery restrictions](events.md#m01-provider-boundary).

## Moto wireless follow-up

15 December 2026 IST. ADB and Mobile MCP identified Moto Edge 70 Fusion on Android 17 using Wi-Fi debugging. The test uses the existing Expo Go 58.0.6 installation and a loopback server with a synthetic Go fixture. Android test bundle hash `908383e649c36c9256720b4dd559656dd4b67d6f151a1abe9bf502a5d2316f13`. Inspection confirmed the pinned local endpoint and absence of the production hostname. No APK installation or app-data reset occurred. The first Expo Go launch stopped with a duplicate update-row error. A fresh local manifest scope loaded the same hash. The device was unlocked, signed in as the synthetic Founder and opened Overview. Search for “podium” in Schach Engineers opened “Release revised podium drawings”. After switching in the header to Meridian Works, the same search returned zero tasks. Input, role display, result selection and cross-company search isolation were observed in the native UI. Calendar Month view moved from December 2026 to January 2027 and Today returned to 15 December in Asia/Kolkata. Finance history opened the submitted synthetic expense “Site logistics planning support”. The run used the earlier bundle and covers Android foreground smoke for M04-T02, M05-T08 and M05-T14. iOS, signed build, screen-reader and provider acceptance remain open.

The third Android bundle, SHA-256 `7119a416018179555ba1259732fd010ec17a1b52570a486bae7f82b57d683b97`, launched from a fresh local scope. Get Started led to sign-in. The synthetic Founder reached Overview and opened Inbox from the Home action card. This supports foreground navigation for M04-T01. The UI copy was tightened afterwards. Android and iOS bundle export passed. The iOS export still requires a native runtime.


## Scoped Inbox follow-up

15 December 2026 IST. Moto Edge 70 Fusion on Android 17 used Expo Go over wireless ADB. The Android bundle was pinned to a separate local SQLite fixture. Browser QA used the same fixture on the website. No staging or production provider was involved.

- Android displayed the expanded Inbox count and opened the second page from record 501 to record 451. With the second page still open, a later synthetic update was inserted. Mark all read cleared the original 501 test rows. Row 502 stayed unread in the UI and database.
- The website opened the same page sequence and returned to the newer page using the keyboard. At the 390 px browser viewport, document and scroll widths were both 375 px. After the Moto action and browser refresh, the sole unread synthetic update was row 502.
- Three future-dated seed rows appeared in the original count and were outside the history window. The server was adjusted to count the same window. The updated website showed 507 current updates with one unread row, which matched its badge and the service response. The Moto observations above were captured before that server adjustment.

This run covers an Android–website foreground handoff and keyboard paging. A signed old-client replay, native iOS, OS notification delivery and assistive-technology acceptance remain open.

## Company settings website follow-up

15 December 2026 IST. Playwright used the same isolated server with separate synthetic Founder and Member browser sessions. The Founder created a fixture company, edited its industry and confirmed that the edit survived reload. Company details were available in Workspace settings and separate from the profile, password, MFA and devices in My account. PNG upload returned HTTP 200 and rendered in the company settings. Removing the logo restored the default mark. The member had no Edit details or Add company controls and did not see the fixture company. The Founder session remained active. The comparison did not attempt expired-session recovery, locked finance changes or automation execution. Native peers remain open.

## Message export and mentor review follow-up

15 December 2026 IST. A separate Go and SQLite fixture on loopback used fictional company accounts. The browser owner exported two messages through the existing website download flow. The response was HTTP 200, contained an audit ID and saved as `Schach-selected-messages.json`. An isolated HTTP replay of the current client request returned only the reviewed message and the same audit ID twice. An ordinary member received HTTP 403, a revoked bearer received HTTP 401, and a mismatched source revision received HTTP 409. SQLite confirmed one audit for each successful export intent. The mobile integration test selected one of two messages, required the purpose and confirmation, and reused the same attempt after a failed share.

The native app passed lint, type checking and 664 automated tests across 94 files. Android and iOS bundles exported against the loopback fixture. The Moto Edge 70 Fusion on Android 17 ran the Android Expo Go development JavaScript bundle, SHA-256 `846eeee6d6933520b2524918cf90dfa8061218cc5b8897979024e2ddc29fafb5`. The Founder selected one of two synthetic messages, supplied a purpose and acknowledged the independent copy. Android displayed `Schach-selected-messages.json` in its system share sheet. The sheet was dismissed before selecting a recipient. SQLite recorded exactly one native audit, and its selection digest matched only the reviewed message. The iOS runtime and full signed-device tests remain open.

In three separate browser sessions, the assigned mentor published a review on a synthetic employee plan. The employee reopened the plan and saw the saved review. An unassigned CEO did not see that plan. Test accounts and authored notes were synthetic. Native authoring, mentor access removal and expired-session cases remain open.

The full Linux Go run failed four top-level cases because the runner omitted sibling migration and verification files and FFmpeg could not load its shared libraries. The corrected isolated runner mounted those files, validated FFmpeg at runtime and passed all four affected cases plus both selected export regression tests. This was a targeted rerun of the affected cases. A full run in the corrected runner remains open.

## Finance file sharing and platform offboarding

15 December 2026 IST. The Moto Edge 70 Fusion on Android 17 ran the isolated Expo Go development bundle with SHA-256 `2cfdbb29d74520d9ef3cfb75504507179fcd901d205c9b0688070ac1139a885e`. The operator filtered the ledger to one synthetic expense. The share control required confirmation before Android displayed `workspace-expense-ledger.csv`. After selecting the two-row imported statement and confirming its audience, Android displayed `statement.csv`. Both share sheets were dismissed at the chooser. The website downloaded the same ledger selection with the approved payment reference and note, and the statement service returned the exact signed minor units, escaped the synthetic formula, and denied a member outside finance authority. The paged on-screen ledger preview was added after the Moto run.

The isolated platform operator acted on a disposable account with two memberships. Its session could open both companies before suspension and received HTTP 401 at both afterwards. The ordinary CEO and the operator's self-offboarding request each received HTTP 403. The operation reported that handover was not performed. The mobile confirmation is covered by component tests.

Expo Android configuration introspection verified `FOREGROUND_SERVICE_MEDIA_PROJECTION` and LiveKit's enabled projection-service metadata. Component tests cover a connected Android video call, starting and stopping capture, background shutdown and the temporary transition to Android's consent activity. Expo Go has no native LiveKit capture runtime. Signed Android publication with a second peer and a signed iOS ReplayKit broadcast extension remain open.

Mobile lint, type checking and all 671 automated tests across 96 files passed after the paged preview was added. The ledger regression checks that payment references and approval notes are available for review, 101 filtered expenses are exported across two service pages, records outside the filters are excluded, and an access-scope change prevents sharing. The full corrected Linux Go run (`go test ./... -count=1 -timeout 25m`) exited 0 with the missing fixture directories mounted and FFmpeg available in the isolated test image.

### Moto ledger preview follow-up

15 December 2026 IST. The Moto Edge 70 Fusion on Android 17 opened Android Expo Go bundle `3bf4f7562d5ec132ac27ad9566f11ca9d3505a73c8bedc626ecf8155cb2ff669` over wireless ADB. The bundle was pinned to the same loopback fixture. The first preview page showed the synthetic approval note and payment reference next to the exact amount ₹1,300.50. Next expenses moved the readout from 1–5 of 18 to 6–10 of 18. The share action was disabled until the acknowledgement was selected. Android showed `workspace-expense-ledger.csv` in its system chooser, which was dismissed without a recipient. Expo Go verified the foreground finance workflow. Signed peer testing, assistive technology and provider delivery remain open.
