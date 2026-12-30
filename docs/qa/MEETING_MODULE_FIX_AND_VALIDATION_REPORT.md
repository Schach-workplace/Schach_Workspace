# Meeting module fix and validation report

**30 December 2026 · Local branch `fix/meeting-admission` · Base `d8c25813`**

## Executive summary

The website and mobile app now accept independent lobby decisions while another guest’s decision is pending. Host screens keep the latest saved state when an older response arrives. The website shows the link allowance before creation, and the mobile host can choose a 500-use link. Existing company policy still determines what the server issues.

The 15-person Chrome test passed with the server receiving all 15 requests. While the first approval was held in the browser, a second approval and a rejection completed independently. The server’s occurrence lock and expected version still determine the winning decision and the available seat count.

Admission capacity, lobby membership and LiveKit participation are different measurements. A 500-seat room reserves one seat for the host. A guest request consumes a link use, and approval reserves a seat. The live participant view uses fresh signaling presence. The change labels a successful lobby decision **Approved** before a media connection exists. Historical attendance durations and real media load need provider-backed validation.

## Issue resolution matrix

Codes M01–M14 refer to the earlier `MEETING_MODULE_AUDIT_2026-12-30.md`. All client references below start under `frontend/src` or `mobile/src`. Backend references start under `backend/platform`.

| ID and severity | Reproduction and root cause | Implementation and evidence | Status |
| --- | --- | --- | --- |
| M01 · High | On main, 15 arrivals on the web quick link produced ten requests and five unavailable responses. Native offered 1–50 uses with one selected by default. The limits came from different UI defaults. | `MeetingGuestLink.tsx` requires explicit creation with a count. `useGuestLinks.ts` uses the shared default and provides 15, 100 and 500 among the presets. Chrome verified an exact 15-use link. Mobile coverage is by components. | Confirmed defect — fixed but partially verified |
| M02 · High | With 15 waiting and the first POST held, the native sheet accepted a second tap visually but sent one request. Its guard covered the entire sheet. | `meetingDecisions.ts`, `useGuestLinks.ts`, `useLobby.ts` and the website host surfaces queue decisions per guest ID. Both controls stay busy for the same guest until their pending decision ends. The existing request version protects decisions across devices. `GuestListSheet.test.tsx` exercises 10, 15, 25, 50 and 100 rows. The Chrome test mixed approvals and rejection. | Confirmed defect — fixed but partially verified |
| M03 · High | A delayed web poll restored the Approve button after a successful write. Earlier data could replace a newer snapshot. | `MeetingGuestsPanel.tsx`, `MeetingLobbyPanel.tsx`, `MeetingAdmissionPrompt.tsx`, `useMeetingPoll.ts` and `GuestSession.ts` invalidate older observations and reconcile saved versions. The web regression releases an old 15-row snapshot after approval and checks that only 14 approval buttons remain. | Confirmed defect — fixed and verified |
| M04 · High | Opening the quick dialog created a link without confirmation. Revoking in another session left the quick Copy button available. The advanced panel revoked immediately. | `MeetingGuestLink.tsx` issues on submit and polls link metadata while open. The buttons disappear when the link is unavailable. `MeetingGuestsPanel.tsx` explains that revocation removes waiting and approved guests, then requires confirmation. Tests cover explicit creation and confirmation. Cross-tab expiry and revoked-state display still need a browser repeat on the final build. | Confirmed defect — fixed but partially verified |
| M05 · High | A one-hour link created two days before a meeting would expire before the join window. Issuance checked the end of the occurrence only. | `meeting_guests.go` checks effective expiry against the join window, including company policy. `TestMeetingGuestLinkLifecycleRegression` covers an unusable link. | Confirmed defect — fixed and verified |
| M06 · High | With 500 inactive historical guest rows before the co-host in principal order, the moderation view lost the current co-host row. | `meeting_moderation.go` loads the current viewer, active principals and role holders independently of the bounded historical member query. `TestMeetingModerationKeepsCohostWithLongHistory` recreates the boundary. | Confirmed defect — fixed and verified |
| M07 · Medium | At a two-seat limit, a second guest could spend a use and wait, while approval correctly returned `meeting_full`. Queue capacity and reserved seats are separate. | Preview adds `seatsFull`, and `GuestJoin.tsx` explains the wait for a seat. Keeping a waiting place while the room is full remains supported. | Confirmed defect — fixed but partially verified |
| M08 · Medium | Twenty links showed expired under company policy but blocked a new link because issuance counted stored expiry alone. | `activeGuestLinks` includes the effective company time cutoff. Lifecycle regression ages 20 links and then issues a new one. | Confirmed defect — fixed and verified |
| M09 · Medium | Two hundred newer exhausted links hid an older active link in the host list. | `listGuestLinks` includes every active link for the named occurrence before the latest 200 other links. Lifecycle regression verifies the older usable link appears. Older historical links still need a paginated history view. | Confirmed defect — fixed but partially verified |
| M10 · Medium | A co-host could approve guests, but the mobile Share action reached a link endpoint that returned 403. Lobby rights had been used for both buttons. | `meeting_lobby.go` exposes `canShareGuestLinks`. `MeetingLayer.tsx` uses it independently of admission rights. Role-specific tests exercise the API. A device-level host transfer still needs verification. | Confirmed defect — fixed but partially verified |
| M11 · Medium | Two similarly named guests were hard to distinguish on web. The mobile guest list described approval as “In the meeting” before connection. | Web shows company and request time when available. Rows use stable IDs. `guestWords.ts` now says **Approved**. The existing live People view uses presence for “In the meeting”. | Confirmed defect — fixed but partially verified |
| M12 · Medium | A 61- or 80-character label passed client validation and failed API validation because the API ran the guest-name rule. | `meeting_guests.go` validates against the 80-character label limit. The lifecycle test issues with an 80-character label. | Confirmed defect — fixed and verified |
| M13 · Medium | In a paged API reproduction, a matching chat on page two was overlooked, so scheduling requested a duplicate group. | `meetingPeople.ts` follows the cursor and fails on incomplete pagination. Both scheduling forms use the same reader. The mobile regression reuses a matching group from page two, and the web schedule suite passed. | Confirmed defect — fixed and verified |
| M14 · Medium | Web search lacked chat metadata and reloaded all earlier date windows when extending the list. A failed extended refresh could silently leave stale rows on mobile. | `views/Meetings.tsx` reads chat names, loads one new window when extending, and shows partial results. Mobile reports failures to refresh extra windows. | Confirmed defect — fixed but partially verified |

## Architecture and operational behaviour

- **Admission.** Preview reads a usable link without a write. Redemption locks the occurrence and link before consuming a use. Guest creation, the waiting notice and construction of the initial session response happen in the same transaction. Failure before commit rolls back the use and guest together. An interruption after commit can still leave an uncertain client outcome. There is no durable browser-provided redemption idempotency key.
- **Seat allocation and conflicts.** Guest and member decisions use the existing occurrence transaction. Duplicate or opposing decisions for a stale version get a conflict without another seat allocation. A rejected guest can still make an eligible new version of their request. Clients refresh after a failure before asking a host to retry. Closing a panel cancels decisions that are still queued locally. The reopening panel reads the outcome of any write that already reached the server. The server checks host rights inside the write transaction, including membership changes.
- **Waiting room.** The web admission prompt and native People sheet keep unresolved rows available to the host. The People sheet remains accessible after the native knock folds. Large lists use the existing scroll surfaces. Web displays the pending count and contextual details for each guest. Approval continues to be explicit per person. This change adds no group-approval command.
- **Shared addresses.** Preview has a 600-request one-minute budget for all previews and a separate 600 unsuccessful-attempt budget per 15 minutes. The existing 30-attempt redemption budget reserves an attempt after entering a bounded queue, then refunds a successful commit or a server-side failure. A refund can apply only once to its original window. Invalid links retain the uniform unavailable response. Preview and redemption share four in-flight slots per address, ten per process and a total queue of 510 requests. Requests can wait up to 30 seconds before receiving `503 guest_entry_busy` and `Retry-After`. This is per process. Confirm the proxy supplies the actual client address, and retain gateway rate limits. Each preview rechecks the current link, occurrence and policy.
- **Guest reconciliation.** The browser shares concurrent session reads, uses staggered scheduling and backs off after errors. Waiting still uses the server’s interval. Connected sessions use at least eight seconds and hidden pages at least 15 seconds. Reconnecting or focusing the tab triggers reconciliation. Early preview can wait up to five minutes and gets a shorter interval near opening. Rate-limit responses carry `Retry-After`. Redemption can return safely to the form after preview succeeds. A definitive queue refusal can trigger one short retry. A timed-out or interrupted write requires reconciliation.
- **Events and attendance.** The code uses the member notification channel and LiveKit signaling authorization. The public guest lobby uses polling. The member socket serves member credentials, while the guest LiveKit socket starts after admission and exposes no waiting-room events. A new authenticated guest event stream and provider duration ledger require separate end-to-end verification. The current live roster uses the provider transport and the existing presence heartbeat.
- **Compatibility.** Migration 129 already supports capacities and uses up to 500. The patch runs on the existing schema. `seatsFull` and `canShareGuestLinks` are additive fields. Existing links keep their counts. A previously valid issuance request can now receive 422 when its effective lifetime gives guests no chance to join.

## Before and after performance

These are single local observations. Both loopback fixtures used disposable SQLite data, 100 independent HTTP clients behind one address and the same client harness. The baseline fixture ran `bb7eb489`, whose only source-tree difference from `d8c25813` was a routing test. The patched fixture used the queue implementation from before the final wait and polling adjustments.

| Operation | Before | With the patch |
| --- | --- | --- |
| Preview burst, 100 requests | 100 successful, 1.10 s elapsed, 1.05 s success p95 | 100 successful, 1.14 s elapsed, 1.11 s success p95 |
| Redemption burst, 100 requests | 34 successful, 66 rate-limited, 1.56 s elapsed, 1.49 s success p95 | 100 successful, 2.28 s elapsed, 2.10 s success p95 |
| Session snapshot burst, 30 requests | 30 successful, 0.45 s elapsed, 0.39 s success p95 | 30 successful, 0.30 s elapsed, 0.30 s success p95 |

The redemption change trades some latency for successful admission: about 22 successful requests per second in the baseline burst and 44 in the patched burst. Success percentiles compare different numbers of successful requests. The session snapshot comparison is one sample with different concurrent background load and does not establish a storage or CPU improvement.

A separate PostgreSQL iteration accepted all preview and redemption requests at 10, 15, 25, 50, 100 and 250. At 499, all previews succeeded in 3.79 s. The first 15-second queue limit accepted 271 redemptions and returned 503 to 228. This prompted the 30-second limit and safe Retry-After handling. A blended local database CPU sample during testing was about one core and 223 MiB of memory. It covers the entire database container and cannot be attributed to an individual request or treated as a before-and-after comparison.

The fast-session poll at a three-second interval would generate about 166 reads per second for 499 clients. The connected eight-second floor implies at most about 62 reads per second from that timer for 499 connected foreground pages before jitter and request latency. Both numbers are estimates. Foreground changes, manual controls, media authorization and unrelated queries add traffic.

### PostgreSQL burst measurements

Each reported phase sent one request from every simulated guest in a batch. All requests in the table succeeded. Elapsed time covers the full burst, and the displayed throughput is requests divided by that time. SQL counts are from the server's request metrics. The session rows measure simultaneous snapshots of waiting guests. Sustained polling was outside this run.

| Guests | Preview | Redemption | Session snapshots |
| ---: | --- | --- | --- |
| 10 | 0.105 s · p95 0.104 s · 95 req/s · 170 SQL | 0.622 s · p95 0.620 s · 16 req/s · 380 SQL | 0.110 s · p95 0.109 s · 91 req/s · 180 SQL |
| 15 | 0.063 s · p95 0.062 s · 239 req/s · 255 SQL | 0.509 s · p95 0.508 s · 29 req/s · 570 SQL | 0.105 s · p95 0.105 s · 143 req/s · 270 SQL |
| 25 | 0.194 s · p95 0.191 s · 129 req/s · 425 SQL | 1.650 s · p95 1.591 s · 15 req/s · 950 SQL | 0.201 s · p95 0.178 s · 124 req/s · 450 SQL |
| 50 | 0.123 s · p95 0.121 s · 405 req/s · 850 SQL | 1.015 s · p95 0.973 s · 49 req/s · 1900 SQL | 0.105 s · p95 0.101 s · 476 req/s · 900 SQL |
| 100 | 0.395 s · p95 0.377 s · 253 req/s · 1700 SQL | 2.255 s · p95 2.142 s · 44 req/s · 3800 SQL | 0.321 s · p95 0.311 s · 312 req/s · 1800 SQL |
| 250 | 0.891 s · p95 0.841 s · 281 req/s · 4250 SQL | 5.567 s · p95 5.346 s · 45 req/s · 9500 SQL | 0.764 s · p95 0.723 s · 327 req/s · 4500 SQL |
| 499 | 2.485 s · p95 2.338 s · 201 req/s · 8483 SQL | 14.231 s · p95 13.605 s · 35 req/s · 18962 SQL | 2.834 s · p95 2.754 s · 176 req/s · 8982 SQL |

A separate HTTP integration run on the disposable SQLite fixture processed 499 previews in 2.05 s, 499 redemptions in 5.00 s, and 499 approvals in 7.25 s with four host decisions at a time. The lobby reported 499 seats taken plus the reserved host seat. A 500th guest received `409 lobby_full`. These tests exercised admission state and capacity. They ran without media streams.

## Testing environments

- **Go** uses Linux Go 1.26.1, SQLite and disposable PostgreSQL 16 with numbered migrations. Windows Go cannot compile existing Linux-only process and filesystem code in `intelligence_whisper.go` and `report_artifacts.go`. One parallel Linux compilation also ran out of memory. The final Linux commands use `GOMAXPROCS=2` and `-p=1`.
- **Browser** uses Chrome on Windows against a loopback-only production Next.js build and a disposable Go and SQLite demo fixture. The Playwright test creates fictional guest identities and cancels its meeting.
- **Mobile** uses Expo 58 code and React Native Web component tests. The repository’s mobile design checker and typecheck cover source changes. An Android 16 Pixel 8 emulator became available with the installed QA development client. The command runner rejected the Metro start command as blocked by policy, so the emulator could not load the patched JavaScript. No iOS target was attached. Native device runs and native production builds require separate validation.
- **Metrics** record route templates, status, stable application error code, elapsed time, SQL query count, SQL duration and rows. Query metrics are gathered by the existing request instrumentation. The test output uses only synthetic data and aggregate timing.

## Executed checks and commands

The Go commands below ran inside `golang:1.26.1-bookworm` mounted at `/src/backend`. The PostgreSQL job used a temporary PostgreSQL 16 container and its isolated `TEST_DATABASE_URL`.

```bash
GOMAXPROCS=2 go test -p=1 ./platform -count=1 -v -timeout=18m -run '^Test(MeetingEntrySharedAddressBurst|MeetingGuestLinkLifecycleRegression|MeetingModerationKeepsCohostWithLongHistory|MeetingGuestPreviewLimit|MeetingGuestPreviewUniformRefusals|MeetingGuestLobbyLimitAcrossLinks|CallCapacityLastSeatRace|LargeMeetingFiveHundredAndNotOneMore|MeetingVersionsSequencesAndRaces)$'
GOMAXPROCS=2 go test -p=1 ./platform -count=1 -v -timeout=18m -run '^Test(MeetingGuest|MeetingLobby|CallCapacity|LargeMeeting|Migration129|GuestLinksFollowCompanyPolicy|MeetingVersionsSequencesAndRaces|GuestIsolation)'
go build -o /audit/meeting-fixed-server ./cmd/server
```

The website and mobile commands ran from their respective package folders.

```text
node node_modules/vitest/vitest.mjs run meeting guest callCapacity --maxWorkers=3
node node_modules/vitest/vitest.mjs run GuestMeeting.test.tsx MeetingGuestsPanel.test.tsx MeetingScheduler.test.tsx MeetingLobbyPanel.test.tsx --maxWorkers=2
node node_modules/vitest/vitest.mjs run GuestListSheet.test.tsx useGuestLinks.test.tsx HostLinkSheet.test.tsx useLobby.test.tsx MeetingPeopleSheet.test.tsx meetingChat.test.ts --maxWorkers=2
node node_modules/typescript/bin/tsc --noEmit
bun run build:next
npm run lint
npm run export -- --output-dir 'C:/Users/Nisha/AppData/Local/Temp/meeting-review-9d0478d0/mobile-export' --max-workers 2
node node_modules/eslint/bin/eslint.js src/features/guests src/features/meetings src/useMeetingPoll.ts
node node_modules/@playwright/test/cli.js test e2e/meeting-admission.spec.ts e2e/guest-oauth.spec.ts --reporter=list
node node_modules/@playwright/test/cli.js test e2e/meeting-admission.spec.ts e2e/guest-oauth.spec.ts --grep 'fifteen guests|E08 meet opens' --reporter=list
```

Playwright used `QA_BASE_URL=http://127.0.0.1:18186`, `QA_CHANNEL=chrome` and `QA_CANONICAL_PATHS=1`. The mobile UI checker ran at repository root with `node .claude/skills/workplace-mobile-ui/scripts/check-ui.mjs mobile --changed`.

| Check | Recorded result |
| --- | --- |
| Website meeting-related Vitest sweep | 259 passed in 23 files at the earlier implementation checkpoint. Component tests logged refused connections to an unused development socket on port 3000. |
| Website focused Vitest | 72 passed in four files, including stale lobby reads, guest retries and the scheduling changes. |
| Mobile focused Vitest | 52 passed in six files, including mixed decisions with five queue sizes and a matching chat on the second page. Earlier component-harness failures involved stale transforms during edits, a test timeout and ambiguous test names. The focused rerun used the final selector and timeout assertions. |
| TypeScript | Website and mobile type checking passed. |
| Build | Linux Go binary, final Next.js production build and Expo exports of both Android and iOS Hermes bundles passed. Signed native packages and device installation still require native build validation. |
| Mobile lint and UI check | Expo lint completed with 0 errors and 80 warnings across the app. Targeted ESLint had 0 errors and one warning in the untouched live meeting hook. Changed-file mobile UI check reported zero findings. Visual comparison still requires the patched build on device. |
| Chrome Playwright | The first admission-only run passed 1/1. The five-case run had four passes and one guest preview timeout while the earlier server was serving rebuilt assets. A fresh standalone Next.js instance passed both focused cases. The admission test included a 390 px guest page and saved a second approval and a rejection while the first approval was deliberately delayed. |
| SQLite integration | 61 top-level passes, zero failures and one skip for the migration 91 test requiring PostgreSQL. Includes guest transport authorization, link lifecycle, member and guest admission and the synthetic 500-seat boundary. |
| PostgreSQL integration | Nine top-level tests passed with zero failures and zero skips. The seven arrival subtests covered 10, 15, 25, 50, 100, 250 and 499 guests. Other tests covered invalid previews, legacy link limits, co-host history, final-seat contention and participant 501. |
| Shared-address and capacity probes | 100-person loopback before-and-after comparison, 499 waiting guests approved by the host in the separate loopback HTTP run, and a 409 for participant 501. See the measured timings above. |

## Manual QA guide

Use an HTTPS staging company with fictional data, an organizer, an invited employee, a co-host and guests with separate browsers or profiles. Reset or create a new dated meeting for each run. Keep the device clock, time zone, room policy and client versions in the test record.

| ID | Scenario and prerequisites | Steps | Expected result | Actual result | Pass/fail |
| --- | --- | --- | --- | --- | --- |
| QA-01 | Simultaneous joins. Desktop host, 15 guest sessions, at least 16 seats | Schedule a meeting. Open the guest link form, choose 15 and copy the link. Ask 15 guests to open it before pressing **Ask to join** on a countdown. Review the lobby, approve all 15 and check each guest screen. | Exactly 15 unique waiting rows, 15 saved approvals, zero waiting. The 16th redemption receives recovery guidance. | ____ | ____ |
| QA-02 | Link-policy limit. Admin, host, 15 guests | Set company maximum to 10 uses. Request a 25-use link and read the returned allowance. Send one link to the first 10 and a second to the remaining 5. Approve both batches. | Both links respect the policy. All 15 requests remain accessible. No extra seat is reserved by the link itself. | ____ | ____ |
| QA-03 | Rapid decisions. Web, Android and iOS host, 15 waiting, slow network | Throttle the connection or delay the first response on staging. Approve guest A, approve B and reject C before A finishes. Tap A again while saving. Repeat with 100 guests and scroll. | Each of the three guests receives one decision. Only A’s row is busy for A’s request. Any error identifies its row and can be retried after refresh. | ____ | ____ |
| QA-04 | Competing hosts. Desktop web plus Android or iOS, then two native hosts | Promote an employee already present to co-host. Approve the same person from both devices. Repeat with competing Approve and Reject, then with different people. Transfer the host during a pending approval. Demote the co-host and retry from their previous view. | One outcome per request version and at most one new seat. Both lists converge. Permission is enforced according to which transaction committed first. | ____ | ____ |
| QA-05 | Recover the lobby. Native devices and mobile web at 390 px, guest and host | Let a native knock disappear, switch to full screen, open **People** and read the count. Put the app in the background. Add a guest and reopen. Repeat offline, then reconnect with 200% text and a keyboard-only browser. | Pending people can be found again. No controls escape the screen. Reconnection refreshes the count. Failures leave an actionable state. | ____ | ____ |
| QA-06 | Shared address. Same office egress for 50, 100, 250 and 499 isolated sessions | Use staging automation to open previews and then send one redemption per session. Repeat for early and locked meetings. Record requested, accepted, 429 and 503 counts by route. Respect any retry timer. | Previews consume zero uses. Valid queued requests settle or receive explicit backpressure. No link exceeds its allowance. Repeated invalid attempts remain limited. | ____ | ____ |
| QA-07 | Link lifecycle. Two host tabs and a guest browser | Create a usable link. Keep the quick dialog open and revoke from the advanced panel in the other tab. Check the warning and confirm. Test an expired, future-unusable, cancelled and rescheduled link. Ask again after an eligible rejection. | Copy disappears after metadata refresh. A revoked link and its guest sessions lose access. A future-unusable link is refused. Asking again creates no fresh link use. | ____ | ____ |
| QA-08 | Final seat. Host, invited employee, co-host and guest sessions | Set a small capacity and enable **Everyone waits**. Fill all but one seat. Race an employee approval and a guest approval. Leave a seat, retry a waiting request and reconnect an existing participant. Repeat up to 500 admitted participants on staging. | One winner for the final seat. Other requests stay waiting. A release makes the seat available. Reconnection does not double-count the participant. | ____ | ____ |
| QA-09 | Participation. Real desktop, Android and iOS callers, then media load | Approve a guest who has not opened media. Check the roster, let them join with microphone and camera, disconnect and reconnect. Compare timestamps and identities against the LiveKit roster. Run the lab at 15, 50, 100, 250 and 500 total. | Approval appears before presence. One stable identity per attendee across reconnects. Capture real audio, camera and screen share on every client class. Record duration discrepancies. | ____ | ____ |
| QA-10 | Scheduling at scale. Host with over 100 conversations and recurring meetings | Put the matching group beyond the first page, schedule with its roster on both clients, and verify group reuse. Search by its chat name. Extend the date list, interrupt a refresh, recover and verify recurrence and RSVPs. | The existing group is reused. Search and extra date windows stay consistent with the server. An incomplete refresh is visible. | ____ | ____ |

## Deployment and rollback guide

1. Build from the reviewed revision. Run the required CI checks and use a disposable staging workspace first. The Go entry point is `backend/cmd/server`. In the frontend directory use the pinned Bun version with `bun install --frozen-lockfile` and `bun run build:next`. The production image packages the standalone Next.js output.
2. Use the repository’s Compose and installed deployment service. Check production HTTPS, `PUBLIC_BASE_URL`, `ALLOWED_ORIGINS`, `SECURE_COOKIES`, trusted proxy CIDRs and the current Next startup route. Leave `CALL_MAX_PARTICIPANTS` and `MEETING_FREE_SPEAKERS` set to the operational limits approved for the host. Company guest policies remain in Workspace. No new environment values or database migrations are required by this patch.
3. For Android and iOS, build from the repository’s Mobile CI or configured Expo/EAS profiles on the same revision. Validate signaling, app links and native media against staging. An Expo development build is needed for the native LiveKit modules. The production build needs the project's signing credentials and current mobile endpoint configuration.
4. Verify the revision and health on the HTTPS domain. Run `bash scripts/smoke-next-web.sh "$site" "$revision"` from the deployed checkout, then exercise guest issue, preview, waiting, approval and leave with staging accounts. Inspect the Android and iOS profiles before release. Check that legacy clients still understand the additive API.
5. Monitor the existing endpoint metric sink or Go diagnostic logs. Filter templates for `POST /api/meeting-guest/preview`, `POST /api/meeting-guest/redeem`, `GET /api/meeting-guest/session` and the `/lobby/{eid}/admit` and `/guests/{gid}/admit` templates. Compare 429, 503, `meeting_full` and `version_conflict` against response latency, database pool wait and LiveKit signaling failures. Keep guest addresses, tokens and meeting titles out of metric labels.
6. Roll back by redeploying the prior approved Go and Next artifacts through the existing release process. Verify the running revision and both health endpoints, then check guest admission again. Existing guest link and meeting records are compatible with the prior schema. Review any outstanding lobby decisions from the restored app before retrying them.

## Production readiness

| Area | Assessment |
| --- | --- |
| Backend and concurrency | Local integration coverage includes exclusivity and final-seat contention. Use staging to validate same-address bursts, proxy configuration and performance under company traffic. |
| Website | Chrome exercises real server admission and a held write. Verify mobile browser, keyboard, throttled recovery and full-screen layouts in staging. |
| Android and iOS | Component tests, source verification and production JavaScript bundle exports passed. Native device navigation, permission prompts, background recovery and media need separate sign-off. |
| Guest admission and waiting lobby | The 15-person workflow and latest-version handling were reproduced locally. Host transfer and notification discovery need a cross-device repeat. |
| Security and quota | Existing business authorization, guest credential boundaries and atomic quota enforcement stay server-side. Rate-limit defence is checked locally. A production proxy and replica configuration check is pending. |
| Attendance and event delivery | The UI distinguishes approved from present. Provider-record reconciliation, historical durations and a dedicated guest event stream require further work and validation. |
| LiveKit audio and video | Real signaling, audio and media at the 500-person limit require the infrastructure and device run described in the [meeting capacity lab](../connect-2.0/lab/MEETING_CAPACITY.md). |
