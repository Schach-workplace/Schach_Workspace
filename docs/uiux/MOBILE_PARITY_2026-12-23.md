# Android and iOS parity verification · 23 December 2026

**Hold store submission.** The changes are local. No signed build, store upload, production configuration change, external message, cloud reservation or remote device test was made.

The [earlier parity matrix](WEB_MOBILE_PARITY_VERIFICATION_2026-12-22.md) covers the account, People, tasks, meetings, finance, and other workflow changes. This pass addresses the remaining web handoffs and release configuration.

## How to check each change

| Area | Entry and behavior | Check before release |
| --- | --- | --- |
| Room workflows · C2 | In a channel open Conversation menu → Details. Create a workflow, choose an assigned service account and permitted actions, publish a version, pause or resume, and inspect run history. The tenant flag and server rights govern availability. | Repeat as a member and after revoking access. Service account provisioning stays with company administrators. |
| Room retention · C3 | Details → Retention. Overrides inherit defaults when blank. The server supplies limits, impact and confirmation before a versioned save. | Check an outdated preview, a policy conflict, expired access and a held conversation on a disposable fixture. |
| Company policy · C3 | People → Manage people → Connect policy. Choose retention, meeting guests, hold management or editor roles. Hidden private rooms remain unnamed. | Verify each role, changing access, confirmation dismissal and per-area read-only views. |
| Audit exports · C3 | In Connect policy select Audit exports. A purpose and UTC dates are required. A second authorized user decides. Only the requester can share an approved, counted download. | Verify a second administrator, expiry and the OS share sheet on each platform. Use only fictional data. |
| Voice rooms and webinars · C4 | Open channel details or Calls. Set up a voice room, switch to a stage, set capacity, plan a webinar, inspect registrations and control questions. An active session blocks stage conversion. | Exercise a second participant, archive and restore, connection loss and permissions during a live call. |
| Report print · X03 | Reports → Ask about tasks → Run report → Print report page. A second authorized read must match the reviewed page. | Check the native Expo Print dialog, cancellation and a changed or revoked report on Android and iOS. |
| Access links · A4 | The Go server publishes only the configured signing associations. Both endpoints return 404 when disabled. The app and website opt in separately. | Follow the [association setup](../../mobile/README.md#isolated-testing-and-optional-account-links). Verify both signed identities on the deployed HTTPS host, including expired and wrong-host cases. |
| Artwork | The shared Workspace client now has a charcoal, warm white and orange W/check icon, themed Android glyph and splash. The original Schach Engineers logo is unchanged. | Obtain brand approval and preview real launcher masks, light/dark launch, screenshots and store listings. |

## Issues found during integration

- The guest list returns 404 when external sharing is disabled. The mobile client had cleared the access generation and closed channel details. Only a missing guest-list read is now handled locally. A forbidden read and missing writes still invalidate access.
- A voice room update could echo stage or capacity changes without persisting them. The server now compares both values before skipping an unchanged update. A new integration test reads the room back after each patch and checks version increments, repeated settings and archived-room protection.
- Review identified stale confirmation risks for replacement rooms and webinars. The API now checks both ID and version inside the transaction. The mobile client also filters actions by channel membership and webinar registration, keeps keywords when the same trigger is selected again, checks the redacted CSV record count and prints unchanged live results across a timestamp rollover.

## What the evidence covers

| Area | Result and scope |
| --- | --- |
| Mobile regressions | 1,869 tests passed across 202 files with retries disabled. Three worker startup timeouts in the first run cleared when the full suite ran separately. The browser and full-suite runs preceded the last policy reload and explanatory text cleanup. Afterward all 75 targeted policy, People and client tests passed. |
| Checks | TypeScript passed. The project lint command passed with zero errors and 119 warnings, matching the previous warning count. Expo Doctor 1.21.9 passed all 20 checks on retry after a temporary schema connection failure. |
| Production configuration | TypeScript, `expo install --check`, and `npm run check:store` passed. The check inspected Android target 36, the Firebase client package, iOS permissions and ReplayKit configuration. |
| Production exports | Android and iOS Hermes bundles exported under the production profile. Both contained the production origin, expected identity checks and mobile feature labels. Searches found no fictional API origin, demo login or loopback fixture markers. These exports do not contain signed installers. |
| Browser | The [Playwright journey](../../scripts/qa-mobile-redesign.cjs) drove the Expo web export with a real mobile client and disposable Go demo API on Windows. Chromium 140 at 360 × 780 in light mode and WebKit 26 at 390 × 844 in dark mode both used touch input. |
| Journeys | Bad password and successful sign-in, checklist and time persistence, company isolation, chat persistence, notifications, finance draft, policy preview cancellation, request and cancellation of an audit export, workflow edit and pause, stage conversion, webinar registration list and question control, close, print cancellation and reauthorization, sign-out and a cold reload. |
| Governance | The [governance test](../../scripts/qa-mobile-governance.cjs) used separate founder and CEO demo sessions. Retrying a request returned one identity. A second account approved it, the requester downloaded a counted redacted file, and separate message and file holds were released after zero-impact reviews. A new room override persisted on reread. |
| Server | Targeted Linux Go integration tests for stage, huddle, voice room, webinar, automation, policy, retention and audit passed. Association tests also ran on Windows. After adding resource identity checks the stale replacement and stage readback regressions were run again. |
| Native automation | Maestro parsed ten entry flows and three shared flows, including the new policy check. Mobile MCP returned no local device. The Maestro Cloud catalog lists both platforms. Availability was the limit of the remote check. |
| Artwork | The 1024 × 1024 iOS PNG has no alpha channel. Both adaptive foreground layers fit within a 302-pixel radius on the same canvas. |

The browser test uses local session and confirmation adapters and a print spy. It exercises polling. It cannot verify SecureStore, push delivery, the native WebRTC runtime, Android or iOS rendering, VoiceOver, TalkBack, physical printing or sharing. The mobile test never publishes to a store.

## Reproduction and release order

Use the [isolated setup](STORE_READINESS_2026-12-22.md#browser-end-to-end-checks), rebuilding the API from this revision. Enable report questions on the disposable fixture. Run `node scripts/qa-mobile-redesign.cjs` with each installed browser and `node scripts/qa-mobile-governance.cjs` with the same test fixture. The scripts use fictional demo users and create records. They must not run against a production database. The optional second isolated port uses `QA_SECOND_FIXTURE=1`. The recorded end-to-end runs used this second fixture. Both local servers were stopped after verification.

Run from `mobile/` for local release checks. For the exports, use the production environment and origin from the [store guide](STORE_READINESS_2026-12-22.md).

```powershell
npm run typecheck
npm run lint -- --no-cache
npm test -- --pool=threads --maxWorkers=2 --retry=0 --testTimeout=60000 --hookTimeout=60000
npx expo install --check
npx expo-doctor
npm run check:store
```

Update the API before distributing the new mobile build. Existing clients can continue sending a version. The new mobile client also sends `expectedRoomId` or `expectedWebinarId`, which older servers with strict JSON decoding reject. A stale target must fail with a conflict on the updated server.

Keep the [store gates](STORE_READINESS_2026-12-22.md) open until signed AAB and IPA inspection, verified public associations, final artwork approval, distribution records and physical acceptance. Run the [native matrix](WEB_MOBILE_PARITY_VERIFICATION_2026-12-22.md) on isolated targets and record OS and build identifiers, account roles, permission decisions and observed outcomes.

## Device handoff

Use a fresh native build containing Expo Print, a disposable organization and separate founder, member and viewer accounts. Do not clear personal device data. Run the Maestro suite only on the disposable targets described in its README. For each manual run record the device, OS, app build, user role and observed result.

1. Check the launcher, themed Android icon, splash, safe areas and keyboard with larger type. Repeat navigation with TalkBack or VoiceOver. Check Android Back and iOS sheet dismissal.
2. Sign in, switch companies, background the app and sign out. Confirm unauthorized controls and data stay hidden. Verify invitation and recovery handoff only after signed HTTPS verification is enabled.
3. Use a channel with a scoped workflow account. Check keyword retention after reselecting the trigger, run history, a private room and a viewer with limited history.
4. Check company and room previews, cancel a change, and confirm the right hold is named. Approve a fictional export from the second account, then test cancellation and sharing on the requester's device.
5. Create a voice room and a stage. Confirm capacity survives a reload. Register another participant and ask a question. Verify the host can close questions, review notes and end the event.
6. Run a task report. Cancel printing once, then confirm and inspect the system preview for a single page. Check that an edited report requires another review.
7. Exercise camera, microphone, notification denial and delivery, screen sharing, incoming calls while locked or backgrounded, Bluetooth, interruptions, offline retry and recovery. Repeat relevant iOS flows on iPad.
