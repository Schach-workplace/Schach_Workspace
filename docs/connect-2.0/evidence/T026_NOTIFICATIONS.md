# T026 evidence: unified notification center

Scope: T026.01 (per-room mute, mentions, thread following, DND), T026.02 (Web Push registration and service worker where supported), T026.03 (native badge, scoped deep link, token rotation), T026.04 (provider accepted kept apart from device displayed/opened). Also QA-026-01, QA-026-02 and E010 (automated parts only). Base: `2ad06a8`, branch `c2/t026`. Acceptance criterion: "correct policy, badge and scoped deep link".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory, web tests under happy-dom and mobile tests under vitest. Real FCM, APNs and browser push services were **not** contacted, no real device or browser displayed a notification, and no lab item below is marked as passed.

## Design

One server-side policy decides three things for every recipient and event: whether a **push** hint is sent, whether the event counts toward the **badge**, and whether it appears in the **center**. Clients never decide; they show what the authorized endpoints return.

### Policy table (T026.01)

The recipient's level comes from `communication_notification_rules` (per company, user and room). Without a rule the default is `all` for a room member and `mentions` for a public channel the person has not joined. A device with the legacy "mentions only" preference uses the stricter of the two levels. An unknown stored level is treated as `mute`; an unknown reason or level notifies nothing (fail closed).

| Reason | `all` | `mentions` | `mute` |
| --- | --- | --- | --- |
| `mention` (personal) | push, badge, center | push, badge, center | push, badge, center |
| `mention_all` (@all/@here) | push, badge, center | push, badge, center | nothing |
| `thread_reply` (followed thread) | push, badge, center | push, badge, center | nothing |
| `direct` (DM message) | push, badge, center | nothing | nothing |
| `message` (other room message) | push, badge | nothing | nothing |
| `call` | push, center | push, center | nothing |
| `activity` (other room activity) | push | nothing | nothing |

Reason classification (`classifyMessage`): personal mention first, then `@all`, then a reply in a followed thread, then DM, then message. **Thread following** is one server predicate, `followedThreads`: a person follows a thread when they authored the root, replied in it, or were personally mentioned in the root or a reply. T022 can extend this single function (for example with an explicit follow table) without touching the policy.

**DND** is durable (`communication_notification_settings`: `dnd`, optional `dnd_until`, per company and user). While active it suppresses every push (outcome `suppressed_dnd`); the center and badge keep collecting. It is the same DND that T025 presence shows: the client projects the server value into its presence report (`RealtimeConnection.setDnd`), so there is no second DND state. An unreadable `dnd_until` counts as active (fail closed). Quiet hours and the device mute keep their existing behaviour (defer, not drop).

### Authority (T013, T002)

Every notification surface uses the same predicate as the inbox: a current inbox row for the event with the caller's **current membership epoch and access epoch**, and an event at or after the caller's **history floor**. It is applied:

- at **send time** in the push worker (`authorizeCommunicationPush`, unchanged authority plus the policy step);
- at **display time** in `GET .../notifications` (center), `.../summary` (badge) and `.../{event}/delivery`;
- at **open time** in `GET .../notifications/{event}/target` (deep link).

A removed, offboarded, suspended, logged-out or epoch-rotated person gets a uniform 404 from the target, an empty center and a zero badge. A person never gets a notification target for their own event. Notification items and push payloads carry ids, a reason and fixed copy only, never message text, file names or room titles.

### Endpoints

All under `/api/companies/{company}/communication/notifications` unless noted, all authenticated and tenant-scoped:

| Method and path | Purpose |
| --- | --- |
| `GET /` | Center: up to 100 items (`eventId`, `conversationId`, `kind`, `reason`, `messageId`, `threadRootId`, `createdAt`, `read`), plus `summary` and `dnd` |
| `GET /summary` | Badge: `{badge, mentions, capped}` (scan capped at 2000 messages) |
| `POST /read` | `{eventIds:[…≤100]}` or `{all:true}`; own rows of the current membership only |
| `GET /settings`, `PUT /dnd` | DND state; `PUT {enabled, until?}` (`until` in the future, at most 366 days) |
| `GET /{event}/target` | Re-authorized deep link: `{companyId, conversationId, eventId, kind, messageId?, threadRootId?}` or 404 |
| `POST /{event}/receipt` | `{deviceId, state: displayed\|opened}` from the caller's own active device of the same session |
| `GET /{event}/delivery` | Per-device delivery states of the caller's own devices |
| `GET/PUT /api/companies/{c}/conversations/{id}/notifications` | Room level `{level, default, explicit}`; `PUT {level: all\|mentions\|mute\|default}` |
| `GET /api/communication/web-push` | `{enabled:false, reason:"not_configured"}` or `{enabled:true, publicKey}` |

Room-level writes run in the existing room transaction (`SHARE` lock on the room), so they serialize with membership changes. No new realtime frame was added.

### Delivery states (T026.04)

`communication_pushes` gains `outcome`, `accepted_at`, `displayed_at` and `opened_at`. The provider result and the device result are separate columns and are never inferred from each other:

| Column | Set by | Meaning |
| --- | --- | --- |
| `outcome = accepted`, `accepted_at` | push worker | the provider (FCM, APNs, Web Push service) accepted the hint |
| `outcome = suppressed_dnd / suppressed_policy / superseded / read / self / denied / gone / unavailable / dead_letter` | push worker | why no hint was sent |
| `displayed_at` | device receipt `displayed` | the device reported showing it |
| `opened_at` | device receipt `opened` | the person opened it (also marks the inbox row read) |

The delivery view reports `opened > displayed > accepted > failed > not_sent > queued` per device. Receipts are idempotent (`COALESCE`), require the caller's own active device bound to the same session, and 404 when there is no push row. A dead-lettered job keeps `outcome = dead_letter` and no content.

Collapse (`collapseClaimedPushes`) now keys on room, thread root and mention rank (personal > @all > none), so a personal mention is never collapsed into a plain message. Staleness ignores pushes that were themselves suppressed, and thread replies are not superseded by newer room messages.

### Web Push (T026.02)

- RFC 8030 delivery, RFC 8291 `aes128gcm` payload encryption and RFC 8292 VAPID (ES256), using only the Go standard library (`crypto/ecdh`, `crypto/hkdf`, `crypto/ecdsa`).
- **Keys come from configuration only**: `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_SUBJECT`. None set: Web Push is disabled and readiness reports the `webpush` component missing with those three names (it is not part of `ready`). A partial or invalid set fails startup. No key was generated into the repository or committed; tests create throwaway keys in memory.
- Subscriptions are registered as a `webpush` device (`platform: web` only); the server canonicalizes the subscription JSON. **SSRF guard:** the endpoint must be `https`, port 443, no user info, and a host of a known push service (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.notify.windows.com`, `web.push.apple.com`, `*.push.apple.com`); the HTTP client follows no redirects. 404/410 from the push service retires the subscription.
- Payload: fixed title and body, `deviceId`, `badge` and opaque ids. `TTL` 60 s (a call: its remaining ring time, `Urgency: high`), `Topic` from the collapse key.
- Service worker (`frontend/public/sw.js`): `push` shows fixed copy only (ids validated against `^[A-Za-z0-9_-]{1,100}$`), sets the app badge and posts `displayed`; `notificationclick` posts `opened` and opens `#connect?company=…&notification=…`, which Connect re-authorizes through `/target` before selecting anything. The worker is registered only in production builds (existing rule), so in development the UI explains that notifications need the installed app.
- Sign-out unsubscribes the browser (scope store `web_push`), so the next person on a shared browser gets no hints.

### Native badge, deep link and token rotation (T026.03)

- FCM gets `android.notification.notification_count`, APNs gets `aps.badge`, both from the server badge at send time.
- Mobile opens a chat hint only after `GET .../{event}/target` resolves for the current session and matches the hint's company and room; then it navigates to the message (the thread root for a reply). A 404 opens nothing. The mobile center does the same for in-app items.
- The mobile center sets the icon badge (`setBadgeCountAsync`) from the server summary; the `app_badge` scope store clears it on every scope reset.
- Token rotation: registering a push token retires the same provider and token on any other device row (`push_token = ''`), and the existing `addPushTokenListener` re-registers a rotated token for the opted-in user. The old token is therefore never targeted again.

### Scope reset (T018)

New client stores are registered and covered by the shared scope-reset cases: `notifications` (shared badge cache, all reasons), `web_push` (web, cleared on logout, kept on company switch and denial because the subscription belongs to the browser and user and every hint is authorized per company), `app_badge` (mobile, all reasons).

### Migration 77

`77_communication_notifications` (byte-identical in `backend/migrations` and `encore/api/migrations`, checked with `cmp`): two new tables, four nullable or defaulted columns on `communication_pushes`, and the `communication_devices` provider check widened to include `webpush` (`NOT VALID` then `VALIDATE`, so the long scan takes no exclusive lock). Down clears `webpush` device tokens, restores the old check and drops the columns and tables.

## Files

- Backend: `communication_notification_policy.go`, `communication_notification_center.go`, `web_push.go` (new); `communication_notifications.go`, `attention_push.go`, `communication_devices.go`, `push_providers.go`, `server.go`, `communication_runtime.go`, `communication_readiness.go` (changed). Tests: `communication_notification_policy_test.go`, `web_push_test.go` (new), `revocation_matrix_test.go`, `communication_readiness_test.go` (changed).
- Shared: `shared/communication/notifications.ts`, `notifications.cases.ts` (new); `realtime.ts`, `presence.cases.ts`, `scopeStores.ts`, `scopeReset.cases.ts` (changed).
- Web: `frontend/src/communication/notifications.ts`, `NotificationCenter.tsx`, `RoomNotificationSettings.tsx` (new); `Connect.tsx`, `Connect.css`, `realtime.ts`, `webDevice.ts`, `scope.ts`, `frontend/public/sw.js` (changed). Tests: `notifications.test.ts`, `NotificationCenter.test.tsx`, `ConnectNotifications.test.tsx`, `src/sw.test.ts` (new), `scope.test.ts` (changed).
- Mobile: `mobile/src/notifications.ts`, `appBadge.ts`, `NotificationCenterPanel.tsx`, `RoomNotificationSettings.tsx` (new); `Workspace.tsx`, `notificationTarget.ts`, `AccountScreen.tsx`, `NativeConversation.tsx`, `realtime.ts`, `scope.ts` (changed). Tests: `notifications.test.tsx` (new), `notificationTarget.test.ts`, `WorkspacePush.test.tsx`, `scope.test.ts`, `AccountScreen.test.tsx` (changed).

## Test evidence

| Requirement | Automated test |
| --- | --- |
| Policy table, fail closed | `TestNotificationPolicyTable` |
| Mute, mentions, @all, followed thread, DM, DND (open and timed), device mentions-only drive push | `TestNotificationPolicyDrivesPush` |
| Room level: default, mute, per-user isolation, invalid level refused, outsider 404, rule of a left room no longer listed | `TestRoomNotificationLevelAccess` |
| Badge and center agree with policy, carry no content fields; mute keeps only personal mentions; own messages never count; reading the room clears the badge and marks items read for every device; mark-all and empty requests | `TestNotificationBadgeCenterAndReadSync` |
| Deep link re-authorizes (removal, re-add with new epoch, own event) | `TestNotificationTargetReauthorizes` |
| QA-026-02 offboarding: target, center, delivery and receipts all deny | `TestNotificationOffboardingDeniesEverything` |
| T026.04 accepted vs displayed vs opened | `TestNotificationDeliveryStatesAreSeparate` |
| QA-026-02 / E010 token rotation retires the old token | `TestPushTokenRotationRetiresOldToken` |
| RFC 8291 test vector, configuration validation, readiness and config endpoint, opaque encrypted delivery, VAPID verification, foreign endpoint refused, 410 retires subscription | `TestWebPushEncryptionMatchesRFC8291`, `TestWebPushConfigurationIsValidated`, `TestWebPushReadinessAndConfigEndpoint`, `TestWebPushDeliversOpaqueEncryptedHints` |
| T018 revocation matrix row `notify_open` (allowed for archive, unarchive, announcement and DM blocks; denied for role change, removal, room and access epochs, logout, departure, suspension) | `TestRevocationMatrix` (0 unexpected cells) |
| Shared parsing, labels, hash, badge store (web and mobile) | `notifications.cases.ts` via `frontend/src/communication/notifications.test.ts` and `mobile/src/notifications.test.tsx` |
| DND rides presence and survives reconnects | `presence.cases.ts` (web and mobile) |
| Web Push enable/disable, permission refusal, unconfigured server, sign-out unsubscribe | `frontend/src/communication/notifications.test.ts` |
| Service worker fixed copy, displayed/opened receipts, link | `frontend/src/sw.test.ts` |
| Web center, DND, room level; deep link opens only when re-authorized; foreign company refused | `NotificationCenter.test.tsx`, `ConnectNotifications.test.tsx` |
| Mobile center, badge, DND projection, room level, 404 hides setting | `mobile/src/notifications.test.tsx` |
| Mobile hint re-authorization, thread root target, opened receipt, 404 opens nothing | `notificationTarget.test.ts`, `WorkspacePush.test.tsx` |
| Scope reset of `notifications`, `web_push`, `app_badge` | `scope.test.ts` (web and mobile) |

E010 mapping: presence and typing expiry are covered by the T025 tests (unchanged); "set DND, send mention and normal" by `TestNotificationPolicyDrivesPush`; "read on one device, unread sync" by `TestNotificationBadgeCenterAndReadSync`; "rotate push token, old token retired" by `TestPushTokenRotationRetiresOldToken`.

### Results

| Suite | Result |
| --- | --- |
| Go `vet ./...` and `test -short ./...` (Docker `golang:1.26`, SQLite) | vet clean; all T026 tests pass; the only failure is the known `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg in the image) |
| `TestRevocationMatrix` (non-short) | pass, 0 unexpected cells |
| T026 Go tests on PostgreSQL 18 | 16 tests pass |
| Migration 77 on PostgreSQL 18 | all migrations up in order, 77 down, 77 up again: clean; the provider check validates |
| `TestNativeVersionedUpgradeRunner` on PostgreSQL 18 | fails with `noncontiguous migration version 77` until 75 and 76 land (or 77 is renumbered at merge) |
| Web `tsc` and `vitest` | clean, 905 tests pass (plus the 4 deep-link tests in `ConnectNotifications.test.tsx`, run on their own) |
| Mobile `tsc` and `vitest` | clean, 994 tests pass |

## Lab pending (not run, not claimed)

- Real FCM and APNs delivery with production credentials, including the badge on the icon and Android notification count.
- Real browser Web Push with configured VAPID keys on Chrome, Firefox, Edge and Safari (iOS home-screen app), including display, click and the `displayed`/`opened` receipts.
- OS display while the device is locked or the app is killed; on iOS a `displayed` receipt for a background notification needs a notification service extension, which this build does not have (only foreground display and opens are reported).
- QA-026-01 across three real platforms (web, Android, iOS) with muted and unmuted users.
- E010 end to end with two real devices and quiet hours.
