# Meeting module manual QA

Use a disposable HTTPS Workspace with two test companies, installed staging builds, synthetic participants and the same LiveKit and TURN layout planned for the release. Seed an organizer, co-host, ordinary member and outside-tenant member. Keep invite URLs, session cookies, recovery proofs and personal data out of captures. Record UTC time, API and web revisions, mobile version and build, device and OS, browser, network path, expected and actual result, and evidence location for each case.

## Web and native test cases

For guest cases, open the invite in a regular browser on the target device. Run host cases in the web app and in installed Android and iOS builds. Compare both host surfaces against the same authoritative lobby state.

| ID | Procedure | Expected result |
| --- | --- | --- |
| QA01 | Schedule a meeting, then search for it and open it from a second results page. Repeat for a recurring occurrence in another time zone. | The correct conversation, occurrence, join window and invitees are shown. |
| QA02 | Issue a 15-use link, open Share on Android and iOS, and open the link in an independent browser. Repeat for larger approved allowances. | Guest entry works without a member login. Expiry, usage and copy/share state reflect the issued link. |
| QA03 | Open 15 guest entries simultaneously from one NAT. Give two guests the same display name. | Fifteen distinct requests arrive. The host can distinguish same-name guests and see every waiting request. |
| QA04 | Delay the first decision response in the lab. Approve and refuse different guests quickly. Close and reopen the waiting panel and move between normal and full-screen views. | Independent decisions proceed. One guest cannot be queued twice. Reopening shows pending or authoritative state. |
| QA05 | Have the organizer and co-host decide on the same request. Change host and remove co-host authority during a queued decision. | One version wins. The conflicting UI reloads the latest row. A demoted host loses decision authority at the server. |
| QA06 | Revoke an invite in a second tab or device while the original share sheet is open. Refresh a waiting and an admitted browser. | The link can no longer be shared or redeemed. Affected guests see their ended access. |
| QA07 | In the lab, drop the successful redemption response after commit, clear the cookie and recover from the same browser tab. Try again through another replica. | One guest identity and one consumed use. Recovery verifies current link policy and session state. |
| QA08 | Change tenant using a signed-in test host. Attempt to open the earlier host panel and use its stale decision state. | The new company cannot read or decide the earlier company's requests. |
| QA09 | Fill every available seat including the reserved host seat. Try approving one extra request. Release a seat, then race two approvals for it. | A full-room explanation appears. One approval claims the released capacity. |
| QA10 | Import 1,000 historical invite rows with tied creation times in a scratch database. Page through history and revoke a still-relevant exhausted link. | Relevant links stay available. Each older entry appears once and revoked entries lose the share control. |
| QA11 | Clear the initial host notification, then locate the request from the meeting and from People or Who waits. | The current waiting list is discoverable and consistent on both surfaces. |
| QA12 | Move Android and iOS to background during a decision. Resume, force-stop and relaunch. Repeat with airplane mode, Wi-Fi recovery and Wi-Fi to cellular. | The lobby reconciles with the server. Interrupted decisions show recoverable state. |
| QA13 | Deny microphone and camera, change permission in system settings, select speaker or Bluetooth, and test screen share where supported. | Permission and routing states match the OS. An authorized participant can exchange actual audio and video. |
| QA14 | Capture People, Who waits and Guest link at 390 points with the approved reference data. Repeat at 360 points and 200% text. | At 390 points the reference spacing is within one point. All controls remain visible and reachable at smaller width and larger text. |
| QA15 | Approve one guest without connecting. For another, join, reconnect twice, move to a breakout, and end the room. Compare provider events with current app state. | Approval and live presence are distinct. Historical duration is evaluated only after the attendance policy and ledger are implemented. |
| QA16 | Test invalid and expired links, a lost host network connection, and a canceled guest request during a rolling API restart. | The browser and app present recoverable errors. Healthy replicas remain usable. Retries keep the original identity and use count when eligible. |

## Attendance release tests

Once retention and visibility are approved, repeat QA15 with duplicate deliveries, leave arriving before join, missing leave and room termination. Restart an API replica between events. Reconcile against the provider's current room state and check the difference between verified, bounded approximate and unknown duration. Check overlapping sessions, changed identities and reconnects using separate provider participant SIDs. Verify historical access for each approved role, deny outside-tenant and other-occurrence access, and exercise deletion and retention expiry. Match recorded UTC first join and last leave to actual provider events.

## Evidence currently available

The local Phase 3 candidate passed five Chromium cases. They included 15 waiting guests, a dropped join response, independent decisions, cross-tab revocation, both guest entry routes and both calendar-return outcomes. Android and iOS Hermes exports completed. The debug-signed Android staging APK also installed and rendered its sign-in screen on Android 16. That packaging smoke used a deliberately non-resolving endpoint. The signed-in meeting, physical-device and accessibility runs above require a staging binary configured for a disposable HTTPS endpoint and the appropriate devices. See the [Phase 2 validation](MEETING_MODULE_PHASE_2_PRODUCTION_READINESS_REPORT.md) and the [capacity test matrix](MEETING_MODULE_CAPACITY_AND_INFRASTRUCTURE_REPORT.md).
