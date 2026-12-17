# Support matrix (Connect 2.0 T056)

**Status:** draft for review. **Nothing here is a device test result.** Versions are read from the repository at the T056 commit; feature rows updated at the T056 integration (2026-12-17: T033–T052 merged; T035 physical tests and T053's real-size load run still open; T054 and T057 need people). Every "verified" cell stays _Pending lab_ until a real run is recorded in the [device matrix](../baseline/DEVICE_MATRIX.md).

**Related:** [provider and SDK versions](../baseline/COMPATIBILITY_MATRIX.md), [platform parity targets](../08_PLATFORM_PARITY.md), [canary runbook](CANARY_ROLLOUT.md).

## 1. Application versions

| Component | Version | Source |
|---|---|---|
| Web app | 1.1.0 (React 19.3.0) | `frontend/package.json` |
| Mobile app | 1.0.0 (Expo SDK 58, React Native 0.88.1); build numbers are managed by EAS | `mobile/app.config.ts`, `mobile/package.json`, `mobile/eas.json` |
| LiveKit clients | `livekit-client` ^2.22.4, `@livekit/react-native` 3.0.0 | both `package.json` files |
| Database | PostgreSQL 18 | `compose.yaml` |

**Set the release version numbers before shipping.** The mobile version is still 1.0.0. The server tells clients apart by the capability number they send (currently 1; builds that send nothing count as 0), not by version.

## 2. Browsers and operating systems

| Platform | Support target | Basis | Verified |
|---|---|---|---|
| Chrome, Edge (desktop) | Latest stable | [Test matrix](../05_TEST_STRATEGY.md#test-matrix) | _Pending lab_ |
| Firefox (desktop) | Latest | Test matrix | _Pending lab_ |
| Safari (macOS) | Latest; the T032 lab plan uses 18 or later | Test matrix, [lab plan](../lab/DEVICE_CONTROLS.md) | _Pending lab_ |
| Android Chrome, iOS Safari | Latest; capture limits to be confirmed | Test matrix | _Pending lab_ |
| Android app | Build minimum API 24 (Android 7.0); the lab plan covers 10 to 15 | Expo/React Native default, not overridden | _Pending lab_ |
| iOS and iPadOS app | Build minimum 16.4 | Expo default and `withScreenShare.js` | _Pending lab_ |
| Native desktop app | Not offered | [T057](../decisions/T057_PHASE2_ROADMAP_MEMO.md) | n/a |

The web build targets ES2022, so browsers without it do not load the app. A build minimum means the app can install, not that calls were proven there. Emulators and Expo Go do not count as verification.

## 3. Old and new clients together

| Client | Server | Behaviour |
|---|---|---|
| Previous mobile build | New | Uses v1 routes and optional fields only. Expected to work; signed-build proof is E028, _Pending lab_ |
| New client, tenant in the cohort | New | v2 realtime with presence and typing |
| New client, tenant outside the cohort, or kill switch on | New | v2 answers 404; the client uses the v1 stream. No presence or typing |
| New client | Previous | Missing capabilities count as "not offered"; v1 stream |

**What a person on v1 notices.** Messages and calls work. These are missing or late:

| Feature | On v1 |
|---|---|
| Presence, typing | Not shown |
| "Seen by" (web and mobile) | Refreshes late: not while the room stays open; correct after reopening it |
| Reading on another device | Read state and unread counts wait for the 15-second poll. An open thread is not refreshed |
| A huddle starting in an open, empty room (mobile; T034 is merged) | Does not appear until the room is reopened |

None of these shows an error or a notice: the person only sees stale state. Support should ask whether the workspace is in the cohort (platform operator) before treating them as defects.

## 4. Known limitations

| Area | What to tell the user |
|---|---|
| Live updates | The app moves to the older connection by itself. Reload the page or restart the app to return to the new one |
| Presence | Can be up to 60 s out of date after a server fault. Without Redis, several replicas each show only their own people |
| Scheduled messages | Text only, no attachments. A change of role or room access fails the schedule and it must be created again |
| Offline queue | Depends on the workspace's device storage policy; a browser in private mode may keep nothing |
| File size | 25 MiB per file |
| File scanning | A file opens only after the scanner clears it |
| Choosing a speaker | Only in browsers that allow it; otherwise the system output is used |
| Phone screen sharing | Needs system consent each time. Native code is not yet compiled or device tested |
| Ringing on a locked phone | Not promised. A force-stopped app, battery saving or denied notifications prevent it |
| Calls on strict networks | Need a TURN relay the operator configures |
| Encryption | Encrypted in transit. **Not** end-to-end encrypted |
| Huddles, meetings, guests, lobby, breakouts, stage, recording, captions, recaps | Merged (T034, T036–T046). They are not behind the release cohort; device and lab results are _Pending lab_ (T035 physical tests). Real-size load results are pending (T053) |

Details per task: [evidence](../evidence/).

## 5. Support and escalation

| Level | Handles | Passes on when |
|---|---|---|
| 1. Workspace admin | Access, membership, notifications, how-to | Not solved with this page |
| 2. Product support | Reproduction, versions, readiness report | Several users, data or access concern |
| 3. Engineering on call | Defects, backlog, providers | Sev 1 or 2: [incident runbook](INCIDENT_KILL_SWITCH.md) at once |
| Security and privacy lead | Suspected leak, data requests, legal holds | n/a |

Names, hours and response times: _Pending_ (release owner).

**Ask for:** time and time zone, workspace, platform, OS and app or browser version, what was expected, the error text, and whether others are affected. **Never ask for** passwords, sign-in codes, session cookies, or message content that is not needed.

## 6. Data requests

Verify the requester's identity and authority first. Log each request with its date, scope, handler and outcome, without copying personal data into the ticket. The legal deadlines and the policy itself are _Pending_ (security and privacy lead).

| Request | What exists today | Gap |
|---|---|---|
| Copy of messages | A member exports 1 to 100 selected messages they can read, with a stated purpose; the export is audited | No full export of a person's data. Handle manually through the privacy lead |
| Correction | Edit own message; a workspace admin corrects the profile | Edits keep revisions until retention |
| Deletion | Delete own message. Retention defaults: messages 365 days, chat files 90 days | No on-demand erasure of a person. Backups keep data until they expire |
| Leaving a company | Departure workflow: closes memberships, delivery and calls | Business records are kept by design |
| Closing an account | Platform operator: global offboarding with a reason; suspends the account and revokes sessions and devices | Suspends, does not erase |
| Legal hold, eDiscovery | Retention holds and audit exports (T051, merged): company admins place holds; exports need approval | No full eDiscovery search; procedures with the privacy lead are _Pending_ |
| Audit history | Company activity log; release changes in the cohort audit | Give only the requester's own entries |

Never run ad hoc SQL to answer a request without a reviewed script and a second person.
