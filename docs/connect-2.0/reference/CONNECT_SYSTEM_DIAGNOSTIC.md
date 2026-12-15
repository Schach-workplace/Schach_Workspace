# Connect system diagnostic

Schach Workspace · Website, Android and iOS · 15 December 2026

## Contents

1. [Executive summary](#s1)
2. [Document metadata and Git version](#s2)
3. [Scope and investigation methodology](#s3)
4. [Current system overview](#s4)
5. [Technology stack](#s5)
6. [Repository and file map](#s6)
7. [Functional documentation](#s7)
8. [Direct messaging](#s8)
9. [Group messaging](#s9)
10. [Channels](#s10)
11. [Voice calling](#s11)
12. [Video conferencing](#s12)
13. [LiveKit integration](#s13)
14. [Frontend architecture](#s14)
15. [Backend architecture](#s15)
16. [API reference](#s16)
17. [Database architecture](#s17)
18. [Real-time event registry](#s18)
19. [Authentication and permissions](#s19)
20. [Security assessment](#s20)
21. [Notification architecture](#s21)
22. [File and media management](#s22)
23. [Cross-module integrations](#s23)
24. [Platform compatibility](#s24)
25. [Infrastructure and deployment](#s25)
26. [End-to-end workflows](#s26)
27. [Architecture and sequence diagrams](#s27)
28. [Performance and scalability](#s28)
29. [Error handling](#s29)
30. [UI and UX assessment](#s30)
31. [Test coverage](#s31)
32. [Feature status matrix](#s32)
33. [Issues and technical debt register](#s33)
34. [Existing limitations](#s34)
35. [Recommendations](#s35)
36. [Investigation coverage and unverified areas](#s36)
37. [Final technical assessment](#s37)
38. [Source-code reference index](#s38)
39. [Technical glossary](#s39)

<a id="s1"></a>

## 1. Executive summary

**Connect is a shared, company-scoped conversation system.** A direct chat, group and channel share the same ordered messages, media, access checks and event log. LiveKit carries calls. The Go application owns invitations, eligibility and call outcomes. A database entry marked active proves that someone started a call. It cannot establish that anyone heard or saw another participant.

**Immediate finding for the supplied demo.** Chromium loaded the sign-in page on the LAN address. There, microphone, camera, display capture and the digest API used by browser attachments were unavailable. The same browser exposed them on loopback. The running demo container also lacks LiveKit, ClamAV and push provider configuration keys. Its successful database health check therefore gives no evidence of successful calling, uploading or external alerts. [Runtime observations](#s28) · [Configuration](#s25)

**Website and phones differ.** Android and iOS source contains a foreground invitation overlay and a call timeline. The website offers an active-room list in a collapsible panel. Android can start screen sharing, iOS can view a remote share. A disconnected client can leave an answered room marked active. The most important non-media findings concern revision invalidation, web exports, recipient fan-out and bounded lists. [Client comparison](#s24) · [Issue register](#s33)

This is a read-only diagnosis. Passing component tests support specific behaviors. Two-party native calling, provider delivery, production readiness and full feature parity remain unverified.

<a id="s2"></a>

## 2. Document metadata and Git version

| Property | Observation |
|---|---|
| Repository | Schach_Workspace |
| Branch | `mobile-uiux-transformation` |
| HEAD | `813e1f19fa111ee273ca4804cc9814237e4b243b` |
| Inspection date | 15 December 2026, India time |
| Starting tree | Clean, no tracked or untracked changes reported by Git |
| Running target | [Shared demo](http://192.168.1.9:8080/#connect), `schach-local-demo`, compared with loopback on port 8080 |
| Scope of change | This root Markdown report only. No commit, deployment or configuration update. |
| Version boundary | Source links are relative to this checkout. Static assets served by the demo were not byte-for-byte attested to HEAD. No production host was queried. |

<a id="s3"></a>

## 3. Scope and investigation methodology

The baseline is tracked source and configuration. I traced entry points through component imports, literal and constructed paths, Go registrations, handlers, helpers, model projections, SQL declarations, worker steps and client consumers. A graph query for Connect importers reported a build at `009d608`, so current-file inspection took precedence. A second search included alternate route names, SDK calls, provider classes, shared imports, schema changes, test fixtures and event literals. See [file index](#s38) for scope and counting rules.

| Evidence class | How to read this document |
|---|---|
| Source verified | Default for implementation descriptions, API rows, file links and diagrams. A nearby section citation or API ID applies to the whole workflow. |
| Configuration verified | Checked-in manifests and templates, or explicitly identified local container metadata. No private configuration contents reproduced. |
| Runtime verified | Direct observations in §28. No inference of user-visible success from a route existing. |
| Test verified | Only executed tests identified in §31, within their fixture boundaries. |
| Inferred | Consequences derived from a mechanism, including scaling and failure hypotheses. |
| Unverified | Requires an unavailable environment, safely isolated identity, provider or additional measurement. |

I used fresh anonymous browser contexts restricted to local GETs. I avoided login, mutation, read acknowledgements, device registration, database migrations, service changes, raw message inspection and external providers. The Go test uses a fake transport. No credentials, captures of employee content or production data are included.

<a id="s4"></a>

## 4. Current system overview

The website resolves the hash view inside an authenticated company workspace. Expo Router resolves a chat list, a company-bound conversation and a separate calls screen. Both clients get an access-filtered directory and then request conversations. Only a selected conversation needs its own hint stream. Business attention, chat inbox events, push hints and LiveKit signalling have distinct routes and lifetimes.

The standalone binary serves the SPA and routes `/api/` into the same Go platform used by the Encore raw adapter. Go handlers call GORM directly. SQL transactions bind writes to event creation. A sequential worker leases durable work. Media bytes live separately from metadata. The deployed topology in source needs no Redis broker for messaging. No native desktop shell was identified. [System diagrams](#s27) · [backend/cmd/server/main.go:172](backend/cmd/server/main.go#L172) · [encore/api/api.go:108](encore/api/api.go#L108).

<a id="s5"></a>

## 5. Technology stack

| Layer | Runtime and relevant libraries | Evidence |
|---|---|---|
| Browser | TypeScript, React 19, Vite 8, Tailwind, Radix wrappers, Lucide, custom hooks. TanStack Query is installed, but the selected history runs its own engine. | [manifest](frontend/package.json), [store](frontend/src/communication/store.tsx#L12) |
| Native | Expo 58, React Native 0.88, Expo Router, Gluestack adapters, SecureStore, notifications, file system, sharing, crypto, audio and video modules | [manifest](mobile/package.json), [configuration](mobile/app.config.ts#L60) |
| Calling | livekit-client ^2.22.4, web components ^2.9.24, React Native LiveKit 3.0.0, native WebRTC ^144.2.0. Go implements signing and provider HTTP calls directly. | [web](frontend/package.json), [native](mobile/package.json), [provider](backend/platform/call_provider.go#L27) |
| Shared | Workspace-local TypeScript source imported by both clients. History, drafts, identity, mentions, media, waveform and publication contracts | [shared tree](shared/communication/) |
| Server | Go net/http, method/path patterns, coder/websocket, GORM, SQLite development driver, PostgreSQL production driver, OAuth2 for FCM | [module](backend/go.mod), [server](backend/platform/server.go#L224) |
| Operations | Compose, PostgreSQL 18, ClamAV, optional LiveKit container, APNs or FCM HTTP, external TLS boundary | [base](compose.yaml), [media overlay](deploy/compose.livekit.yaml), [providers](backend/platform/push_providers.go#L38) |

<a id="s6"></a>

## 6. Repository and file map

Use [the exact file and symbol register](#s38) alongside the [per-route handler index](#s16), [migration ledger](#s17) and [test inventory](#s31). These separate runtime sources from generated, historical and testing material.

| Directory or entry | Responsibilities |
|---|---|
| frontend/src/{main.tsx,App.tsx,store.tsx,data/} | Browser mount, session restore, workspace boundary, hash navigation, authenticated fetch and scope invalidation |
| frontend/src/communication/ | Connect shell, history hook, text/media composers, gallery, dialogs, device registration, Calls and work tools |
| frontend/src/components/, pages/, styles/, public/ | Mentions, device management, Inbox, shared UI, work conversion, intelligence, responsive rules and service worker |
| mobile/src/app/, mobile/src/Workspace.tsx | Native stack, tabs, signed-in provider, notification listeners and call hosts |
| mobile/src/ | ConnectList, NativeConversation, NativeComposer, ChatControls, Structured, Media and viewers, Calls, Intake, LinkedWork and PublicationSheet |
| mobile/plugins/, app.config.ts | Generated Android service bridge, Expo capabilities, permissions and native plugins |
| shared/{communication,business,intelligence,attention}/ | Shared state algorithms, protected retries, selected source and work contracts |
| backend/cmd/, backend/platform/ | Process adapters, HTTP handlers, access scopes, SQL, worker, provider clients and background reconciliation |
| backend/migrations/, encore/api/migrations/ | Forward and rollback migration trees. Same forward definitions in both adapters. |
| deploy/, root Compose files, scripts/, .github/ | Container network and storage intent, deployment and CI controls |
| verification/runtime/, docs/ | Historical service probes, screen tests, operator assumptions and launch gates |

<a id="s7"></a>

## 7. Functional documentation

Three layers of authorization matter. Company membership makes a person eligible for the workspace. A conversation gives that person a history window and a role. A published task, request or expense has an independent audience. Choosing a coworker from a directory does not grant blanket access to their tasks. The label **forwarding** controls selected work publication, not a message relay between chats. [A40–A61](#s16), [access](backend/platform/communication_access.go#L26), [conversion](backend/platform/communication_conversion.go#L60).

| Action surface | Web | Android and iOS |
|---|---|---|
| Find or open | Rail, filters, new conversation picker, older list pages, selected chat | Chats tab, preview summaries, new picker and pushed chat route |
| Respond | Reply strip, thread dialog, 👍, private save, reminder, edit/remove, pin and search | Sheet with reply, thread, private save, edit/reaction/reminder, controls and loaded mentions |
| Work | Published work, selected sources, task, split actions, intake, expense, structured items, export and assistance | Action sheets, declaration, linked work, selected publication, structured responses and share |
| Manage | Participants, role assignment, transfer, archive/reopen, block and publication choices | Details and ChatControls with equivalent server checks |
| Call | Expand Audio & video calls, start or join, leave or end | Chat icons, Calls route, incoming modal, history and redial |

Control evidence comes from [Connect.tsx:521–1459](frontend/src/communication/Connect.tsx#L521), [NativeConversation.tsx:660–1308](mobile/src/NativeConversation.tsx#L660), [ChatControls.tsx:50](mobile/src/ChatControls.tsx#L50) and [the matrix](#s32).

<a id="s8"></a>

## 8. Direct messaging

### From a name to a private conversation

The web picker and native list filter the signed-in user's directory. A selected person drives POST A57 with kind `dm`. The backend supplies a neutral title, adds the caller, deduplicates identities, requires two and rejects a public DM. It checks blocks, serializes creation on PostgreSQL by company and pair, and reuses the existing ID. New rows get an owner, member and initial intervals. A58/A59 project the current peer separately, including when that person is outside the ordinary People listing. The restoration path for a departed participant starts a fresh window. [conversations.go:12–233,404](backend/platform/conversations.go#L12) · [peer fixture](backend/platform/communication_dm_ux_test.go#L5).

### Write, deliver and read are separate

1. Composer or NativeComposer selects a draft by session context, room and reply scope. It freezes the send payload with a client ID, tracks busy/error and retries the same payload. The web key has a getRandomValues fallback on HTTP. See [web composer](frontend/src/communication/Composer.tsx#L91), [native composer](mobile/src/NativeComposer.tsx#L117), [businessKey](frontend/src/data/businessAttempts.ts#L20).
2. A64 checks 1–10,000 Unicode characters, a client ID up to 100 characters, a visible reply source, mentions and at most ten unique clean media IDs. The account, room, sender, ID and payload hash distinguish a retry from a conflicting reuse. A locked sequence, message, first revision, media bindings, event, audience and outbox commit together. See [messages.go:58–198](backend/platform/messages.go#L58).
3. A63 hints at changes. A67 replays metadata. The shared engine requests actual source rows or reconciles the loaded window. A65 loads the latest 100 first, ascending within each page. Older pages use a separate cursor. See [history.ts:113–315](shared/communication/history.ts#L113).
4. Web checks visibility, scroll position and the latest sequence. Native checks viewable rows and proximity to bottom. A24 raises the stored member read sequence. A16 counts nonremoved messages by other people above that position. A30 acknowledges a separate event. No per-device delivered ticks or per-message seen-by UI was found. [Web](frontend/src/communication/Connect.tsx#L386) · [native](mobile/src/NativeConversation.tsx#L496) · [SQL](backend/platform/communication_controls.go#L190).
5. A66 requires the exact current revision and post rights. The author edits, the author or a manager removes. Removal blanks the head, records a tombstone and preserves previous revisions until retention. A19 returns a root, direct replies and root reactions. Search and saved results recheck visibility. [Message edit](backend/platform/messages.go#L200), [thread](backend/platform/communication_controls.go#L115), [daily tools](backend/platform/communication_daily.go#L27).

No durable offline-send queue, presence service, typing transport, arbitrary cross-chat forwarding, rich editor or server preview crawler was found. Plain Unicode and pasted URLs fit in the body. Drafts and read-position caches use process memory. A reload can lose pending input. [Draft state](shared/communication/drafts.ts#L33).

<a id="s9"></a>

## 9. Group messaging

A group is a private conversation with a title. Creation accepts up to 100 submitted participant IDs plus the creator. That is an input bound, not a demonstrated lifetime cap. A nonviewer can create one. NewConversation and ConnectList submit the selection in one command. The creator is owner. Other initially selected people are members. No profile image or description is stored on the conversation. [A57](#s16), [model](backend/platform/communication_models.go#L5).

The owner or moderator can add, remove or change roles through A61 with the current version. Ownership transfer is reserved to the owner. Removing the owner requires prior transfer. Adding or rejoining after creation sets the private floor to next sequence + 1. Removal closes the active interval and changes authorization. Old history remains stored. Existing exports and independently published evidence cannot be recalled. A60 archives/reopens and changes policy. No general delete group or regular-member self-leave command was found. [Roster](backend/platform/conversations.go#L282) · [departure](backend/platform/communication_access.go#L166).

Group messages use A64, including participant IDs and manager-only mention-all limited to one per conversation per five minutes. Structured acknowledgements provide a fixed-audience alternative to announcements. Calls use A10. A group decline persists only for that user. Eligibility and history are distinct from a live participant roster. [Mentions](backend/platform/communication_controls.go#L141) · [decline](backend/platform/incoming_calls.go#L95).

<a id="s10"></a>

## 10. Channels

| Property | DM | Group | Channel |
|---|---|---|---|
| Identity | One pair per company | New named row | New named row |
| Discovery | Active participant | Active participant | Private member or any active company member for public |
| First visible sequence | Initial 1, restricted after departure | Initial 1, later join from next | Private follows group, public always 1 |
| Posting | Subject to both sides’ blocks | Role and archive | Same, implicit public role defaults to member |
| Roster | Fixed | Managed | Managed explicit roles plus public access |
| Ring audience | Eligible other person | Eligible explicit members | Eligible explicit members even when publicly readable |
| Storage and actions | All three use conversations, messages and communication_* | Same | Same |

Public channels are discovered through A58. No follow/join endpoint exists. Reading advances a marker and may materialize a missing membership. Removing an explicit row does not make a public channel invisible. In particular, an inactive public row falls through to the implicit role. A company viewer stays a viewer. There is no separate department filter, announcement-only switch, invitation acceptance, topic field or moderation queue in this model. Use of a department for a published request is independent. Thread, pin, search, upload and call commands are shared. [Scope](backend/platform/communication_access.go#L26) · [public read](backend/platform/communication_daily.go#L165) · [invitation scope](backend/platform/incoming_calls.go#L28).

<a id="s11"></a>

## 11. Voice calling

### Start and join

Web loads Calls for the selected chat, lists calls, and retains an attempt across creation and join failures. On native the chat header calls startChatCall or routes to the picker if the native runtime/device is unavailable. Microphone permission is checked before the direct native start. A10 creates a versioned active call with a retry key. Web registers/reuses its browser device. A11 issues fresh room access per session-bound device. Both call LiveKitRoom with audio enabled. [Calls.tsx:84–209](frontend/src/communication/Calls.tsx#L84) · [NativeConversation:629](mobile/src/NativeConversation.tsx#L629) · [native Calls:118–192](mobile/src/Calls.tsx#L118).

### Ring, answer and decline

A08 considers the newest 20 candidate calls from other users in the company during a one-minute window. It checks current eligibility, original audience epochs, a positive explicit membership epoch, no previous decline and no joined grant for that user. IncomingCall polls every three seconds in the registered foreground with no active call, displays the first eligible result, vibrates, and handles Answer or Decline. Android and iOS can receive provider alerts when configured. No browser caller for A08/A13 was found. Web discovers active calls through A09. [Incoming overlay](mobile/src/IncomingCall.tsx#L30) · [incoming_calls.go:11–133](backend/platform/incoming_calls.go#L11).

A provider signalling upgrade stamps joined_at. It establishes the application's answer criterion, without measuring RTP or audio. A13 records a decline. A DM ends and queues room deletion. A group or channel remains open. RunMissedCalls considers up to 100 active rows older than the window lacking a joined noncreator. It rechecks, records missed, deactivates grants and queues cleanup. SQL outcomes are active, ended and missed. Declined and answered are derived. [Jobs](backend/platform/call_jobs.go#L126) · [history](backend/platform/communication_calls.go#L348).

### Leave versus end

Disconnecting clears local connection state. A12 is a separate versioned creator/manager operation that invalidates grants, emits call_ended and queues DeleteRoom. Browser refresh, a crashed app or all parties leaving do not inherently invoke it. No durable busy arbitration, authoritative last-participant callback or talk-time ledger was identified. The native picker refreshes active calls every ten seconds. Its chat merges history with messages and offers redial. Device grants are distinct, with older same-device grants retired on reissue. [End](backend/platform/communication_calls.go#L295) · [native controls](mobile/src/Calls.tsx#L417) · [timeline](mobile/src/ChatCallHistory.tsx#L19).

<a id="s12"></a>

## 12. Video conferencing

A video call uses the same room, history, grants and cleanup with kind video. Web renders subscribed camera placeholders and screen tracks in GridLayout, an off-camera message for a muted remote camera, RoomAudioRenderer and the LiveKit minimal ControlBar. Local controls request microphone, camera and supported browser sharing. The installed ControlBar includes media input menus. No custom web output router was identified. The browser decides what capture surfaces it offers. [Web stage](frontend/src/communication/Calls.tsx#L29) · [controls](frontend/src/communication/Calls.tsx#L172) · installed `frontend/node_modules/@livekit/components-react/src/prefabs/ControlBar.tsx:155–195`.

Native requests camera permission, prefers a remote screen share over other remote video, shows remaining tracks as previews and distinguishes waiting from camera-off. It exposes microphone, camera, facing switch via restartTrack, speaker and earpiece. Android enables foreground screen publication with audio false. iOS has no equivalent publish action here. PrivacyCallState disables camera and active screen publishing on background transitions. Android's generated service covers microphone use. iOS declares audio background mode. Neither declaration proves locked-device continuity. [Native stage](mobile/src/Calls.tsx#L199), [controls](mobile/src/Calls.tsx#L240), [privacy](mobile/src/Calls.tsx#L401), [plugin](mobile/plugins/withCallService.js#L33).

There is no identified dedicated scheduler, meeting link issuer, waiting room, hand raising, meeting chat, reaction data channel, recording pipeline, virtual backgrounds, active-speaker layout toggle, enforced application participant cap or integrated network quality dashboard. A structured event is an RSVP item. A video file sent in chat is a separate upload. Multiple tracks can be rendered, while simultaneous share and device combinations remain untested.

<a id="s13"></a>

## 13. LiveKit integration

| Boundary | Actual behavior | Evidence |
|---|---|---|
| Application | Creates an opaque room identifier with newID("room") and an active SQL row. No explicit provider CreateRoom, ingress, egress or webhook handler found. Provider room materialization on join is inferred. | [createCall](backend/platform/communication_calls.go#L45) |
| Grant | Active device, current session, company and post permission. New identity is user.device.grant. Retires older same-device grant and queues removal. HS256, two-minute join window, grant ID in metadata. | [callToken](backend/platform/communication_calls.go#L97), [signer](backend/platform/call_provider.go#L27) |
| Tracks | Room join, subscribe and publish allowed. Microphone for audio. Camera, screen and screen audio added for video. Data publish and self-metadata updates disabled. | [claims](backend/platform/communication_calls.go#L150) |
| Gateway | Returns ws or wss URL from request host and TLS/secure-cookie mode. Accepts rtc and rtc/validate. Checks origin, signed claims, identity, current account, session, device, membership, room and grant. Strips app headers upstream. On 101 it rechecks and records joined_at. | [gateway](backend/platform/communication_calls.go#L169) |
| Established connection | Rechecks live authorization once per second. Expiry checks are for joining. Provider renewal is still subject to application metadata/identity checks. No custom automatic client token renewal flow identified. | [checks](backend/platform/communication_calls.go#L172), [ticker](backend/platform/communication_calls.go#L278) |
| Media plane | LiveKit SDK and server handle signalling protocol, ICE candidates, NAT connectivity and subscribed WebRTC tracks. Go proxies signalling, never forwards RTP in the chat event stream. No app-provided STUN list or operational TURN credentials established. | [topology](deploy/livekit.example.yaml#L1), [overlay](deploy/compose.livekit.yaml#L1) |
| Cleanup | Leased RemoveParticipant or DeleteRoom via Twirp RoomService. Short admin token, ten-second client timeout, selected already-gone responses accepted, failed work retried with capped delay. Revocations scan up to 1,000 active grants. | [provider](backend/platform/call_provider.go#L69), [jobs](backend/platform/call_jobs.go#L23) |

The installed web client defaults show autoSubscribe true, adaptiveStream and dynacast false, and DefaultReconnectPolicy (`frontend/node_modules/livekit-client/src/room/defaults.ts:39–49`). No app-specific bitrate ladder or proof of negotiated codecs was found. SDK reconnect can restore a connection while authorization holds. There is no demonstrated two-way reconciliation between the provider roster and SQL after every participant disconnects. Call state is therefore only partially synchronized.

<a id="s14"></a>

## 14. Frontend architecture

### Website

[App.tsx:17,96,1141](frontend/src/App.tsx#L1141) lazy-loads Connect in the workspace. [Connect:80–160](frontend/src/communication/Connect.tsx#L80) handles route context and a mode boundary. The standalone fictional browser dataset disables shared communication. A Go-backed demo running on SQLite can still serve real shared APIs. The [workspace store](frontend/src/store.tsx#L94) owns sign-in and company context. [communication/api.ts](frontend/src/communication/api.ts) prefixes company paths via the common fetch wrapper and builds ws/wss URLs.

[useCommunication](frontend/src/communication/store.tsx#L12) holds selection, roster, list cursor, message engine, errors, network status and call revision. Effects use aborts and scope guards. On hide, sensitive state is invalidated. Socket close schedules reconnect after two seconds. Timer fallback runs every 15 seconds. Abort, socket, visibility and interval cleanup are present. Draft subscriptions live in shared Maps. A browser device ID can persist in localStorage ([webDevice.ts:13](frontend/src/communication/webDevice.ts#L13)). A production non-demo [service worker](frontend/src/registerServiceWorker.ts#L7) caches the shell and assets, excluding API data ([sw.js:25](frontend/public/sw.js#L25)).

[ConnectView](frontend/src/communication/Connect.tsx#L123) owns search filters, reply target, scroll anchor, thread, sheets, active picture/recording and command dialogs. Older results prepend against a captured anchor. Near-bottom follows new messages. Source invalidation closes stale dependent actions. The rail filters the loaded set. Populated rows map directly to DOM nodes. Selection opens details, participant controls, published work, DailyTools, Structured, media, conversion and export. Modal and field controls are shared with the rest of Workspace. Read, attention and thread refresh have separate timers. Error panels, progress status and disabled states coexist with the global workspace error channel.

### Android and iOS

[WorkspaceProvider](mobile/src/Workspace.tsx#L234) owns session, company, device, selected conversation, authorized work, notification listeners and active call. AppState gates private views. It reloads requested conversation pages and chat inbox on refresh. [Root stack](mobile/src/app/_layout.tsx#L92) mounts call hosts independently of chat. The [chat route](mobile/src/app/chat/%5Bid%5D.tsx#L45) rejects company mismatch. [NativeConversation](mobile/src/NativeConversation.tsx#L290) owns socket, reload, source guards and call history, uses an inverted FlatList, tracks visible sequence, fetches on intentional upward movement and opens contextual sheets. [NativeComposer](mobile/src/NativeComposer.tsx#L117) shares the draft contract. [Client](mobile/src/client.ts#L73) stores endpoint/token via SecureStore, attaches bearer headers, tracks pending work and cancels private requests.

The history and draft exports are thin adapters to shared code. Call UI, permissions, export UX, voice decoding, playback and platform pickers are separate implementations. Parallel timers and duplicate UI policies create divergence risk. No retained-listener leak was proved.

<a id="s15"></a>

## 15. Backend architecture

1. The binary selects SQLite or PostgreSQL, configures adapters and mounts the platform. Encore wraps the same server. [main.go:84–194](backend/cmd/server/main.go#L84), [Encore:108–148](encore/api/api.go#L108).
2. ServeHTTP sets response headers, validates origin and dispatches. Server.route uses a measured response, records time, query counts, bytes and rows, and converts errors before headers are committed. The method pattern selects a Go function. There is no independent message microservice or repository tier. [server.go:224,365](backend/platform/server.go#L224).
3. withCommunicationTransaction authenticates again inside a transaction, loads memberships and current users, validates the actor and extra participants, and locks the selected conversation for update on PostgreSQL. conversationAccess computes effective role, epochs and history. Company-level operations have no selected room. Business conversions additionally use work access and expected policy. [communication_access.go:76–162](backend/platform/communication_access.go#L76), [conversion](backend/platform/communication_conversion.go#L60).
4. Message mutations append event, audience and outbox in the same transaction. The worker processes independent deliveries later. A stream also queries committed events independently of outbox delivery. A write rollback prevents publication of the transaction. No exactly-once external delivery guarantee follows. [outbox](backend/platform/communication_outbox.go#L51).
5. StartBackgroundWorkers starts RunCommunicationWorker independently of the automation scheduler. Every one-second tick runs sequential steps with separate 30-second budgets. These include communication outbox, email, grant revocation, missed calls, provider cleanup, communication push and attention push. Every 60 completed ticks it also runs attention, message retention and media cleanup. Slow steps can extend wall-clock latency. [report_runtime.go](backend/platform/report_runtime.go), [worker](backend/platform/communication_runtime.go#L65).

<a id="s16"></a>

## 16. API reference

**Counting boundary.** 84 method/path registrations including two chat WebSocket routes, one provider gateway and shared auth, device, directory, attention, notification, health and assistance paths. The gateway's two allowed suffixes are one registration. Downstream general task, finance and HR operations are traced as integration boundaries rather than recounted as chat APIs. No Connect webhook route was found.

**Reading the table.** W is frontend/src, normally communication, N is mobile/src, S is shared. W/store without a link in the authentication rows means frontend/src/store.tsx. N/Workspace includes native session management. Each linked route maps to a separate handler reference, even when registered in another file. A field list denotes JSON keys, ? denotes query arguments. Path placeholders are required path parameters. Braces denote response keys. Success is 200 unless indicated. + marks writes, including associated reads. — means no body or no direct Connect event. Every durable event also writes the event, audience and outbox and advances next_event. Related attention, audit or provider effects may occur without a Connect event.

**Common controls.** Except health, login and gateway-specific signing, use a session cookie or native bearer. Company requires active membership. Room adds conversation and history checks. Post excludes viewers, archived conversations and blocked DMs. Manage means owner/moderator. Publish requires applicable source, selected publication and destination rules. Errors shown per handler are directly visible branches. Shared helpers additionally return 400 malformed or unknown JSON fields, 401 authentication, 403 denied/origin, 404 unavailable scope, 409 stale version or changed retry, 422 invalid input, 429 throttle, 500 internal or 503 service unavailable as applicable. JSON decoding is capped at 2 MiB. The upload route has a separate binary cap. See [server.go:103,365–444](backend/platform/server.go#L365). Wired and Shared mean source registration, never a live pass.

| ID | Method and complete path | Purpose and caller | Registration → Go handler | Access and validation | Input → output | Tables and Connect event | Source status and local errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A01 | GET `/api/companies/{cid}/communication/requests/{request}` | Read published intake<br>[W/WorkflowTools:88](frontend/src/communication/WorkflowTools.tsx#L88) · [N/Intake:97](mobile/src/Intake.tsx#L97) | [route:11](backend/platform/attention.go#L11) → [getPublishedIntake:262](backend/platform/attention_access.go#L262) | Reader via canReadIntake, selected department scope | — → {request} | communication_requests<br>— | Wired · 404 |
| A02 | GET `/api/companies/{cid}/conversations/{id}/records/{record}` | Open exact record<br>[S/resultLifecycle:16](shared/intelligence/resultLifecycle.ts#L16) | [route:12](backend/platform/attention.go#L12) → [getAttentionRecord:287](backend/platform/attention_access.go#L287) | Room, current anchor revision and record audience | — → {record, responses} | communication_records, communication_recipients, messages<br>— | Wired · 404 |
| A03 | GET `/api/companies/{cid}/attention` | Page actionable work<br>[W/attention:40](frontend/src/data/attention.ts#L40) · [N/AttentionInbox:144](mobile/src/AttentionInbox.tsx#L144) | [route:13](backend/platform/attention.go#L13) → [listAttention:23](backend/platform/attention.go#L23) | Company, state, decision and source filters, scoped cursor | ?state,decisionsOnly,sourceKind,sourceId,kind,cursor → {items, cursor, hasMore, readBasis} | attention_items<br>— | Shared · 422 |
| A04 | GET `/api/companies/{cid}/attention/preferences` | Read attention schedule<br>[W/AttentionPreferences:36](frontend/src/components/AttentionPreferences.tsx#L36) · [N/AttentionPreferences:37](mobile/src/AttentionPreferences.tsx#L37) | [route:14](backend/platform/attention.go#L14) → [getAttentionPreferences:18](backend/platform/attention_preferences.go#L18) | Self in company | — → {preferences} | attention_preferences<br>— | Shared |
| A05 | PATCH `/api/companies/{cid}/attention/preferences` | Change attention schedule<br>[W/AttentionPreferences:58](frontend/src/components/AttentionPreferences.tsx#L58) · [N/AttentionPreferences:37](mobile/src/AttentionPreferences.tsx#L37) | [route:15](backend/platform/attention.go#L15) → [patchAttentionPreferences:34](backend/platform/attention_preferences.go#L34) | Self, versioned allowed fields, clock validation | version,workingHoursEnabled,workingDays,workingStart,workingEnd,quietStart,quietEnd,escalationEnabled,escalationAfterMinutes,escalationUserId → {preferences} | +attention_preferences<br>— | Shared · 422/409 |
| A06 | GET `/api/companies/{cid}/attention/{item}` | Resolve inbox source<br>[W/attention:70](frontend/src/data/attention.ts#L70) · [N/AttentionInbox:732](mobile/src/AttentionInbox.tsx#L732) | [route:16](backend/platform/attention.go#L16) → [getAttention:130](backend/platform/attention.go#L130) | Company and current source access | — → {item, readBasis} | attention_items<br>— | Shared · 404 |
| A07 | POST `/api/companies/{cid}/attention/{item}/transition` | Update attention state<br>[W/AttentionInbox:435](frontend/src/components/AttentionInbox.tsx#L435) · [N/AttentionInbox:810](mobile/src/AttentionInbox.tsx#L810) | [route:17](backend/platform/attention.go#L17) → [transitionAttention:94](backend/platform/attention_transitions.go#L94) | Current item version, action, retry and access | expectedVersion,retryKey,action,reason,snoozedUntil,recipientId → {item, resultItemId, resultVersion} | +attention_items, attention_retries<br>— | Shared · 404/409/422 |
| A08 | GET `/api/companies/{cid}/calls/incoming` | Poll invitations<br>[N/IncomingCall:53](mobile/src/IncomingCall.tsx#L53) | [route:339](backend/platform/communication_calls.go#L339) → [incomingCalls:44](backend/platform/incoming_calls.go#L44) | Post, current noncaller audience, 60s, max 20, excludes declines and answered user | — → {calls} | communication_calls, communication_audiences, communication_call_grants, communication_call_declines<br>— | Wired |
| A09 | GET `/api/companies/{cid}/conversations/{id}/calls` | List call history<br>[W/Calls:87](frontend/src/communication/Calls.tsx#L87) · [N/NativeConversation:371](mobile/src/NativeConversation.tsx#L371) · [N/Calls:753](mobile/src/Calls.tsx#L753) | [route:340](backend/platform/communication_calls.go#L340) → [listCalls:348](backend/platform/communication_calls.go#L348) | Room, current private interval, default also active, max 100 | ?history=1 → {calls} | communication_calls, conversation_intervals, communication_call_grants, communication_call_declines<br>— | Wired |
| A10 | POST `/api/companies/{cid}/conversations/{id}/calls` | Start call<br>[W/Calls:130](frontend/src/communication/Calls.tsx#L130) · [N/Calls:85](mobile/src/Calls.tsx#L85) | [route:341](backend/platform/communication_calls.go#L341) → [createCall:45](backend/platform/communication_calls.go#L45) | Post, audio/video, retry key up to 100, provider or 503 | kind, retryKey → {ok,id} | +communication_calls<br>call_started | Wired · 503/422/403/409 |
| A11 | POST `/api/companies/{cid}/calls/{call}/token` | Authorize call<br>[W/Calls:115](frontend/src/communication/Calls.tsx#L115) · [N/Calls:161](mobile/src/Calls.tsx#L161) | [route:342](backend/platform/communication_calls.go#L342) → [callToken:97](backend/platform/communication_calls.go#L97) | Post, active call, own active device bound to session, provider or 503 | deviceId → {token, url, expiresAt, call, canEnd} | +communication_call_grants, communication_call_jobs<br>— | Wired · 503/403/404 |
| A12 | POST `/api/companies/{cid}/calls/{call}/end` | End for all<br>[W/Calls:149](frontend/src/communication/Calls.tsx#L149) · [N/Calls:441](mobile/src/Calls.tsx#L441) | [route:343](backend/platform/communication_calls.go#L343) → [endCall:295](backend/platform/communication_calls.go#L295) | Creator or Manage, expected version | expectedVersion → {ok,id} | +communication_calls, communication_call_grants, communication_call_jobs<br>call_ended | Wired · 403/404/409 |
| A13 | POST `/api/companies/{cid}/calls/{call}/decline` | Decline ringing call<br>[N/IncomingCall:90](mobile/src/IncomingCall.tsx#L90) | [route:344](backend/platform/communication_calls.go#L344) → [declineCall:95](backend/platform/incoming_calls.go#L95) | Eligible invitee, DM ends globally, others personally | — → {ok,id} | +communication_call_declines, communication_calls, communication_call_grants, communication_call_jobs<br>call_ended (DM) | Wired |
| A14 | GET `/api/companies/{cid}/calls/{call}/transport/{path...}` | Validate or upgrade provider signalling<br>[W/Calls:172](frontend/src/communication/Calls.tsx#L172) · [N/Calls:452](mobile/src/Calls.tsx#L452) | [route:345](backend/platform/communication_calls.go#L345) → [callGateway:232](backend/platform/communication_calls.go#L232) | Signed grant, session, device and Post rechecked, rtc or rtc/validate | path=rtc or rtc/validate, provider access_token → 101 WS or upstream validation response | +communication_call_grants.joined_at on upgrade<br>— | Gateway · 404/403 |
| A15 | POST `/api/companies/{cid}/communication/blocks` | Block or unblock DM peer<br>[W/ConversationSettings:181](frontend/src/communication/ConversationSettings.tsx#L181) · [N/ChatControls:319](mobile/src/ChatControls.tsx#L319) | [route:236](backend/platform/communication_controls.go#L236) → [blockCommunicationUser:25](backend/platform/communication_controls.go#L25) | Company, other active member | userId, blocked → {ok} | +communication_blocks<br>— | Wired · 422 |
| A16 | GET `/api/companies/{cid}/communication/attention` | Unread and preview summaries<br>[W/Connect:343](frontend/src/communication/Connect.tsx#L343) · [W/DailyTools:72](frontend/src/communication/DailyTools.tsx#L72) · [N/ConnectList:78](mobile/src/ConnectList.tsx#L78) | [route:237](backend/platform/communication_controls.go#L237) → [communicationAttention:170](backend/platform/communication_controls.go#L170) | Company, up to 100 accessible IDs, preview only for explicit IDs | ?conversationIds=csv → {conversations} | messages, communication_media, conversation_members<br>— | Wired · 422 |
| A17 | POST `/api/companies/{cid}/conversations/{id}/messages/{mid}/pin` | Pin or unpin<br>[W/Connect:1270](frontend/src/communication/Connect.tsx#L1270) · [N/ChatControls:138](mobile/src/ChatControls.tsx#L138) | [route:238](backend/platform/communication_controls.go#L238) → [pinCommunicationMessage:61](backend/platform/communication_controls.go#L61) | Post and Manage, expected revision | pinned, expectedRevision → {ok,id} | +communication_pins<br>pins_changed | Wired · 403/404/409 |
| A18 | GET `/api/companies/{cid}/conversations/{id}/pins` | Read pins<br>[W/DailyTools:43](frontend/src/communication/DailyTools.tsx#L43) · [N/ConnectList:621](mobile/src/ConnectList.tsx#L621) | [route:239](backend/platform/communication_controls.go#L239) → [listCommunicationPins:99](backend/platform/communication_controls.go#L99) | Room, visible live messages, max 100 | — → {messages} | communication_pins, messages<br>— | Wired |
| A19 | GET `/api/companies/{cid}/conversations/{id}/messages/{mid}/thread` | Resolve root and direct replies<br>[W/Connect:496](frontend/src/communication/Connect.tsx#L496) · [N/NativeConversation:563](mobile/src/NativeConversation.tsx#L563) · [S/history:241](shared/communication/history.ts#L241) | [route:240](backend/platform/communication_controls.go#L240) → [communicationThread:115](backend/platform/communication_controls.go#L115) | Room, visible nonremoved root, latest 100 replies | — → {root, messages, reactions} | messages, communication_reactions<br>— | Wired · 404 |
| A20 | GET `/api/companies/{cid}/communication/search` | Search text<br>[W/DailyTools:41](frontend/src/communication/DailyTools.tsx#L41) · [N/ConnectList:579](mobile/src/ConnectList.tsx#L579) | [route:200](backend/platform/communication_daily.go#L200) → [searchCommunication:27](backend/platform/communication_daily.go#L27) | Company, visible history, 1–200 chars, max 100 | ?q → {messages} | messages, conversation_members<br>— | Wired · 422 |
| A21 | GET `/api/companies/{cid}/communication/saved` | List private saves<br>[W/DailyTools:44](frontend/src/communication/DailyTools.tsx#L44) · [N/ConnectList:612](mobile/src/ConnectList.tsx#L612) | [route:201](backend/platform/communication_daily.go#L201) → [listSavedCommunication:99](backend/platform/communication_daily.go#L99) | Self, allowed history, max 100 | — → {messages, reminders} | communication_bookmarks, messages<br>— | Wired |
| A22 | POST `/api/companies/{cid}/conversations/{id}/messages/{mid}/save` | Set private save or reminder<br>[W/Connect:1289](frontend/src/communication/Connect.tsx#L1289) · [N/ChatControls:161](mobile/src/ChatControls.tsx#L161) | [route:202](backend/platform/communication_daily.go#L202) → [saveCommunicationMessage:59](backend/platform/communication_daily.go#L59) | Room, visible message, optional future offset timestamp | saved, remindAt → {ok,id} | +communication_bookmarks<br>— | Wired · 422/404 |
| A23 | POST `/api/companies/{cid}/conversations/{id}/messages/{mid}/reactions` | Set reaction<br>[W/Connect:1255](frontend/src/communication/Connect.tsx#L1255) · [N/ChatControls:117](mobile/src/ChatControls.tsx#L117) | [route:203](backend/platform/communication_daily.go#L203) → [reactCommunication:127](backend/platform/communication_daily.go#L127) | Post, supported emoji on visible message | emoji, active → {ok,id} | +communication_reactions<br>reaction_changed | Wired · 422/403/404 |
| A24 | POST `/api/companies/{cid}/conversations/{id}/read` | Advance read position<br>[W/Connect:399](frontend/src/communication/Connect.tsx#L399) · [N/NativeConversation:507](mobile/src/NativeConversation.tsx#L507) | [route:204](backend/platform/communication_daily.go#L204) → [readCommunication:165](backend/platform/communication_daily.go#L165) | Room, history floor to head, monotone | sequence → {ok} | +conversation_members<br>— | Wired · 422/404 |
| A25 | POST `/api/auth/mobile-login` | Native sign-in<br>[N/client:111](mobile/src/client.ts#L111) | [route:214](backend/platform/communication_devices.go#L214) → [mobileLogin:191](backend/platform/communication_devices.go#L191) | Login policies including MFA and throttles | email,password,code?,recoveryCode? → {session, token} | +sessions<br>— | Wired · 422 |
| A26 | POST `/api/devices` | Register or update device<br>[W/webDevice:33](frontend/src/communication/webDevice.ts#L33) · [N/Workspace:582](mobile/src/Workspace.tsx#L582) | [route:215](backend/platform/communication_devices.go#L215) → [registerDevice:44](backend/platform/communication_devices.go#L44) | Session, web/android/ios, name, paired provider and token fields | deviceId, platform, name, pushProvider, pushToken → {ok,id} | +communication_devices<br>— | Wired · 422/401/404 |
| A27 | GET `/api/devices` | List own devices<br>[W/DeviceSessions:30](frontend/src/components/DeviceSessions.tsx#L30) · [N/AccountScreen:226](mobile/src/AccountScreen.tsx#L226) | [route:216](backend/platform/communication_devices.go#L216) → [listDevices:224](backend/platform/communication_devices.go#L224) | Session owner | — → {devices} | communication_devices<br>— | Wired · 401 |
| A28 | POST `/api/devices/{device}/revoke` | Revoke device session<br>[W/DeviceSessions:55](frontend/src/components/DeviceSessions.tsx#L55) · [N/AccountScreen:265](mobile/src/AccountScreen.tsx#L265) | [route:217](backend/platform/communication_devices.go#L217) → [revokeDevice:248](backend/platform/communication_devices.go#L248) | Device owner, current session checked | — → {ok,id} | +communication_devices, sessions<br>— | Wired · 404/401/409 |
| A29 | POST `/api/companies/{cid}/devices/{device}/preferences` | Set device quiet hours<br>[N/AccountScreen:199](mobile/src/AccountScreen.tsx#L199) | [route:218](backend/platform/communication_devices.go#L218) → [devicePreferences:97](backend/platform/communication_devices.go#L97) | Company, own session device, IANA zone and paired HH:MM | deviceId, muted, mentionsOnly, timezone, quietStart, quietEnd → {ok} | +communication_preferences<br>— | Wired · 422/404 |
| A30 | POST `/api/companies/{cid}/communication/inbox/{event}/ack` | Acknowledge inbox event<br>[W/ChatMentions:81](frontend/src/components/ChatMentions.tsx#L81) · [N/AttentionInbox:552](mobile/src/AttentionInbox.tsx#L552) | [route:219](backend/platform/communication_devices.go#L219) → [ackCommunicationInbox:268](backend/platform/communication_notifications.go#L268) | Self, current audience and company | — → {ok} | +communication_inboxes<br>— | Wired · 404 |
| A31 | GET `/api/companies/{cid}/communication/inbox` | Read communication alerts<br>[W/ChatMentions:28](frontend/src/components/ChatMentions.tsx#L28) · [N/Workspace:476](mobile/src/Workspace.tsx#L476) | [route:220](backend/platform/communication_devices.go#L220) → [communicationInbox:134](backend/platform/communication_devices.go#L134) | Self, epochs and history, max 100 | — → {events} | communication_inboxes, communication_events, messages<br>— | Wired |
| A32 | POST `/api/companies/{cid}/conversations/{id}/expense-conversions/preview` | Preview expense audience<br>[W/WorkflowTools:183](frontend/src/communication/WorkflowTools.tsx#L183) · [N/PublicationSheet:207](mobile/src/PublicationSheet.tsx#L207) | [route:252](backend/platform/communication_finance.go#L252) → [previewExpenseConversion:52](backend/platform/communication_finance.go#L52) | Publish, current source and expense permissions | Conversion + expense → {intelligenceReviewHash, audienceUserIds, notice} | messages, memberships, expenses<br>— | Wired |
| A33 | POST `/api/companies/{cid}/conversations/{id}/expense-conversions` | Publish reviewed expense draft<br>[W/WorkflowTools:183](frontend/src/communication/WorkflowTools.tsx#L183) · [N/PublicationSheet:207](mobile/src/PublicationSheet.tsx#L207) | [route:253](backend/platform/communication_finance.go#L253) → [convertMessageToExpense:92](backend/platform/communication_finance.go#L92) | Publish, eligible receipt up to 10 MiB, retry hash | Conversion + expense → {ok,id} | +expenses, expense_receipts, communication_expense_retries, communication_expense_links<br>expense_linked | Wired · 409/404/422 |
| A34 | GET `/api/companies/{cid}/conversations/{id}/expense-links` | View linked expenses<br>[W/WorkflowTools:102](frontend/src/communication/WorkflowTools.tsx#L102) | [route:254](backend/platform/communication_finance.go#L254) → [conversationExpenseLinks:207](backend/platform/communication_finance.go#L207) | Room and independent expense visibility | — → {expenses} | communication_expense_links, expenses<br>— | Wired |
| A35 | POST `/api/companies/{cid}/conversations/{id}/media` | Reserve upload<br>[W/MediaComposer:93](frontend/src/communication/MediaComposer.tsx#L93) · [N/Media:191](mobile/src/Media.tsx#L191) | [route:367](backend/platform/communication_media.go#L367) → [reserveMedia:125](backend/platform/communication_media.go#L125) | Post, SHA-256, name, byte limits, quotas, store or 503 | clientUploadId, fileName, size, sha256 → {ok,id} | +communication_media<br>— | Wired · 503/422/403/409/404 |
| A36 | POST `/api/companies/{cid}/conversations/{id}/media/{mid}/upload` | Store bytes<br>[W/MediaComposer:93](frontend/src/communication/MediaComposer.tsx#L93) · [N/Media:191](mobile/src/Media.tsx#L191) · [N/client:434](mobile/src/client.ts#L434) | [route:368](backend/platform/communication_media.go#L368) → [uploadMedia:193](backend/platform/communication_media.go#L193) | Post, owner, size/hash and MIME, 413 overflow, 503 missing store | raw bytes → {ok,id} | +communication_media and private filesystem<br>— | Wired · 503/413/403/409/404/422 |
| A37 | POST `/api/companies/{cid}/conversations/{id}/media/{mid}/finalize` | Scan upload<br>[W/MediaComposer:93](frontend/src/communication/MediaComposer.tsx#L93) · [N/Media:191](mobile/src/Media.tsx#L191) | [route:369](backend/platform/communication_media.go#L369) → [finalizeMedia:239](backend/platform/communication_media.go#L239) | Post, owner, uploaded/clean, scanner or 503 | — → {ok,id} | +communication_media<br>— | Wired · 503/403/409/422 |
| A38 | GET `/api/companies/{cid}/conversations/{id}/media/{mid}/download` | Download original<br>[W/Connect:462](frontend/src/communication/Connect.tsx#L462) · [N/Media:37](mobile/src/Media.tsx#L37) | [route:370](backend/platform/communication_media.go#L370) → [downloadMedia:308](backend/platform/communication_media.go#L308) | Room, eligible clean file and current parent or uploader | — → file attachment | communication_media, messages and private file<br>— | Wired |
| A39 | GET `/api/companies/{cid}/conversations/{id}/media/{mid}/preview` | Preview inline<br>[W/Connect:455](frontend/src/communication/Connect.tsx#L455) · [S/media:42](shared/communication/media.ts#L42) · [N/NativeConversation:1084](mobile/src/NativeConversation.tsx#L1084) | [route:371](backend/platform/communication_media.go#L371) → [previewCommunicationMedia:312](backend/platform/communication_media.go#L312) | Same plus supported preview type and optional Range | optional Range header → inline bytes / 206 ranges where supported | communication_media, messages and private file<br>— | Wired |
| A40 | POST `/api/companies/{cid}/conversations/{id}/requests` | Publish intake<br>[W/WorkflowTools:208](frontend/src/communication/WorkflowTools.tsx#L208) · [N/PublicationSheet:194](mobile/src/PublicationSheet.tsx#L194) | [route:344](backend/platform/communication_requests.go#L344) → [createCommunicationRequest:102](backend/platform/communication_requests.go#L102) | Publish, department and exact anchor, retry hash | intelligenceBasis, retryKey, anchorMessageId, sourceRevision, expectedPolicyVersion, departmentId, title, summary → {ok,id} | +communication_requests<br>request_published | Wired · 422/403/409/404 |
| A41 | POST `/api/companies/{cid}/conversations/{id}/requests/preview` | Preview intake audience<br>[W/WorkflowTools:194](frontend/src/communication/WorkflowTools.tsx#L194) · [N/PublicationSheet:194](mobile/src/PublicationSheet.tsx#L194) | [route:345](backend/platform/communication_requests.go#L345) → [previewCommunicationRequest:46](backend/platform/communication_requests.go#L46) | Publish, selected summary and department | intelligenceBasis, retryKey, anchorMessageId, sourceRevision, expectedPolicyVersion, departmentId, title, summary → {intelligenceReviewHash, audienceUserIds, notice} | messages, memberships, departments<br>— | Wired · 422/403/409/404 |
| A42 | GET `/api/companies/{cid}/communication/requests` | List published intake<br>[W/WorkflowTools:92](frontend/src/communication/WorkflowTools.tsx#L92) · [N/Intake:97](mobile/src/Intake.tsx#L97) | [route:346](backend/platform/communication_requests.go#L346) → [listCommunicationRequests:170](backend/platform/communication_requests.go#L170) | canReadIntake, max 100 | — → {requests} | communication_requests<br>— | Wired |
| A43 | POST `/api/companies/{cid}/communication/requests/{request}/assign` | Assign intake to work<br>[W/WorkflowTools:229](frontend/src/communication/WorkflowTools.tsx#L229) · [N/Intake:160](mobile/src/Intake.tsx#L160) | [route:347](backend/platform/communication_requests.go#L347) → [assignCommunicationRequest:196](backend/platform/communication_requests.go#L196) | Triage and create-task rights, version, matching department | expectedVersion, task → {ok,id} | +communication_requests, tasks, communication_actions<br>— | Wired · 404/403/409/422 |
| A44 | PATCH `/api/companies/{cid}/communication/requests/{request}` | Resolve or cancel intake<br>[W/WorkflowTools:264](frontend/src/communication/WorkflowTools.tsx#L264) · [N/Intake:216](mobile/src/Intake.tsx#L216) | [route:348](backend/platform/communication_requests.go#L348) → [patchCommunicationRequest:285](backend/platform/communication_requests.go#L285) | Creator or triage, nonviewer, version, reason and accepted assigned work to resolve | expectedVersion, state, reason → {ok,id} | +communication_requests<br>— | Wired · 422/404/403/409 |
| A45 | POST `/api/companies/{cid}/conversations/{id}/records` | Create structured item<br>[W/Structured:76](frontend/src/communication/Structured.tsx#L76) · [N/Structured:78](mobile/src/Structured.tsx#L78) | [route:264](backend/platform/communication_structured.go#L264) → [createCommunicationRecord:38](backend/platform/communication_structured.go#L38) | Post, current anchor, up to 100 eligible recipients subject to kind, decision reviewer | retryKey, kind, anchorMessageId, sourceRevision, title, body, options, recipientIds, reviewerId, dueAt → {ok,id} | +communication_records, communication_record_revisions, communication_recipients<br>record_created | Wired · 422/403/404/409 |
| A46 | PATCH `/api/companies/{cid}/conversations/{id}/records/{record}` | Revise structured item<br>[W/Structured:200](frontend/src/communication/Structured.tsx#L200) · [N/Structured:238](mobile/src/Structured.tsx#L238) | [route:265](backend/platform/communication_structured.go#L265) → [editCommunicationRecord:24](backend/platform/communication_record_revisions.go#L24) | Post, creator, expected revision, reason, revalidate options | expectedRevision, title, body, options, dueAt, reason → {ok,id} | +communication_records, communication_record_revisions, communication_recipients<br>record_revised | Wired · 422/403/409 |
| A47 | GET `/api/companies/{cid}/conversations/{id}/records` | Read structured items<br>[W/Structured:76](frontend/src/communication/Structured.tsx#L76) · [N/Structured:78](mobile/src/Structured.tsx#L78) | [route:266](backend/platform/communication_structured.go#L266) → [listCommunicationRecords:242](backend/platform/communication_structured.go#L242) | Room, history and record/recipient projection | — → {records, responses} | communication_records, communication_recipients<br>— | Wired |
| A48 | POST `/api/companies/{cid}/conversations/{id}/records/{record}/respond` | Respond to item<br>[W/Structured:177](frontend/src/communication/Structured.tsx#L177) · [N/Structured:226](mobile/src/Structured.tsx#L226) | [route:267](backend/platform/communication_structured.go#L267) → [respondCommunicationRecord:173](backend/platform/communication_structured.go#L173) | Post, fixed audience and current revision, response by kind | expectedRevision, response → {ok,id} | +communication_recipients, communication_records<br>record_response | Wired · 403/409/404/422 |
| A49 | POST `/api/companies/{cid}/conversations/{id}/exports` | Export independent copy<br>[W/Connect:1420](frontend/src/communication/Connect.tsx#L1420) · [N/ConversationExport:79](mobile/src/ConversationExport.tsx#L79) | [route:366](backend/platform/conversations.go#L366) → [exportSelectedCommunication:20](backend/platform/communication_exports.go#L20) | Owner and Publish, policy version, purpose, confirmation, 1–100 distinct messages | expectedPolicyVersion, messageIds, messageRevisions, purpose, acknowledgedIndependentCopy, retryKey → {auditId, exportedAt, messages, notice} | +communication_export_audits<br>selected_content_exported | Wired · 422/403/409/404 |
| A50 | GET `/api/companies/{cid}/communication/briefing` | Summarize published work<br>[W/DailyTools:136](frontend/src/communication/DailyTools.tsx#L136) · [N/Intake:243](mobile/src/Intake.tsx#L243) | [route:367](backend/platform/conversations.go#L367) → [publishedWorkBriefing:94](backend/platform/communication_exports.go#L94) | Company and work visibility | — → {visibleTaskCount, taskStates, visibleOpenRequestCount, oldestVisibleOpenRequestAgeSeconds, notice} | tasks, communication_requests<br>— | Wired |
| A51 | GET `/api/companies/{cid}/conversations/{id}/work-actions` | List declared actions<br>[W/MessageTaskConversion:40](frontend/src/components/MessageTaskConversion.tsx#L40) · [N/PublicationSheet:138](mobile/src/PublicationSheet.tsx#L138) | [route:368](backend/platform/conversations.go#L368) → [listCommunicationActions:96](backend/platform/communication_bundles.go#L96) | Room and valid anchor | ?anchorMessageId → {actions} | communication_bundle_actions, communication_bundles<br>— | Wired · 404 |
| A52 | POST `/api/companies/{cid}/conversations/{id}/work-actions` | Declare action set<br>[W/WorkflowTools:489](frontend/src/communication/WorkflowTools.tsx#L489) · [N/WorkActionDeclaration:46](mobile/src/WorkActionDeclaration.tsx#L46) | [route:379](backend/platform/conversations.go#L379) → [createCommunicationBundle:29](backend/platform/communication_bundles.go#L29) | Publish, source and policy version, 2–20 titles up to 240 chars | retryKey, anchorMessageId, sourceRevision, expectedPolicyVersion, titles → {actionIds} | +communication_bundles, communication_bundle_actions<br>work_actions_declared | Wired · 422/403/409/404 |
| A53 | GET `/api/companies/{cid}/conversations/{id}/work-links/{task}/sources` | Resolve task sources<br>[W/WorkflowTools:119](frontend/src/communication/WorkflowTools.tsx#L119) · [N/LinkedWork:36](mobile/src/LinkedWork.tsx#L36) | [route:380](backend/platform/conversations.go#L380) → [conversationTaskSources:35](backend/platform/communication_projection.go#L35) | Room and task scope, source revision comparisons | — → {sources} | communication_work_sources, messages, tasks<br>— | Wired |
| A54 | POST `/api/companies/{cid}/conversations/{id}/task-conversions/preview` | Preview task audience<br>[W/MessageTaskConversion:109](frontend/src/components/MessageTaskConversion.tsx#L109) · [N/PublicationSheet:228](mobile/src/PublicationSheet.tsx#L228) | [route:381](backend/platform/conversations.go#L381) → [previewTaskConversion:175](backend/platform/communication_conversion.go#L175) | Publish, source revisions and canCreate | Conversion → {outcome, existingTaskId, existingTaskTitle, intelligenceReviewHash, audienceUserIds, policyVersion, notice} | messages, communication_actions, memberships<br>— | Wired · 422/403/404 |
| A55 | POST `/api/companies/{cid}/conversations/{id}/task-conversions` | Create or reuse task<br>[W/MessageTaskConversion:109](frontend/src/components/MessageTaskConversion.tsx#L109) · [N/PublicationSheet:228](mobile/src/PublicationSheet.tsx#L228) | [route:382](backend/platform/conversations.go#L382) → [convertMessageToTask:240](backend/platform/communication_conversion.go#L240) | Publish and canCreate, retry key and primary anchor, task field allowlist | Conversion → {id, outcome} | +tasks, attachments, communication_actions, communication_retries, communication_work_sources<br>work_linked | Wired · 409/404/422/403 |
| A56 | GET `/api/companies/{cid}/conversations/{id}/work-links` | List linked work<br>[W/WorkflowTools:95](frontend/src/communication/WorkflowTools.tsx#L95) · [N/LinkedWork:31](mobile/src/LinkedWork.tsx#L31) | [route:383](backend/platform/conversations.go#L383) → [conversationWorkLinks:382](backend/platform/communication_conversion.go#L382) | Room and visible tasks | — → {tasks} | communication_work_sources, tasks<br>— | Wired |
| A57 | POST `/api/companies/{cid}/conversations` | Open or create conversation<br>[W/NewConversation:44](frontend/src/communication/NewConversation.tsx#L44) · [N/ConnectList:367](mobile/src/ConnectList.tsx#L367) | [route:384](backend/platform/conversations.go#L384) → [createConversation:12](backend/platform/conversations.go#L12) | Company nonviewer, kind, active audience, public channel only, pair dedup | title, kind, public, participantIds, forwarding → {ok,id} | +conversations, conversation_members, conversation_intervals<br>membership_changed on DM restoration | Wired · 422/403 |
| A58 | GET `/api/companies/{cid}/conversations` | Page conversation rail<br>[W/store:84](frontend/src/communication/store.tsx#L84) · [N/Workspace:369](mobile/src/Workspace.tsx#L369) | [route:385](backend/platform/conversations.go#L385) → [listConversations:132](backend/platform/conversations.go#L132) | Company, public or active explicit, ordered cursor, max 100 | ?cursor → {conversations, cursor, hasMore} | conversations, conversation_members, users<br>— | Wired · 422/409 |
| A59 | GET `/api/companies/{cid}/conversations/{id}` | Get details and roster<br>[W/store:132](frontend/src/communication/store.tsx#L132) · [N/Workspace:691](mobile/src/Workspace.tsx#L691) | [route:386](backend/platform/conversations.go#L386) → [getConversation:205](backend/platform/conversations.go#L205) | Room and active participant projection | — → {conversation, members} | conversations, conversation_members, users<br>— | Wired |
| A60 | PATCH `/api/companies/{cid}/conversations/{id}` | Change title, archive or publication policy<br>[W/ConversationSettings:155](frontend/src/communication/ConversationSettings.tsx#L155) · [W/Connect:1070](frontend/src/communication/Connect.tsx#L1070) · [N/ChatControls:280](mobile/src/ChatControls.tsx#L280) | [route:387](backend/platform/conversations.go#L387) → [patchConversation:235](backend/platform/conversations.go#L235) | Manage, version, owner for forwarding, title up to 120 | expectedVersion, title, archived, forwarding → {ok,id} | +conversations<br>policy_changed | Wired · 403/409/422 |
| A61 | POST `/api/companies/{cid}/conversations/{id}/members` | Change roster or transfer ownership<br>[W/ConversationSettings:33](frontend/src/communication/ConversationSettings.tsx#L33) · [N/ChatControls:209](mobile/src/ChatControls.tsx#L209) | [route:388](backend/platform/conversations.go#L388) → [changeConversationMember:282](backend/platform/conversations.go#L282) | Manage, version, no DM, owner protected | expectedVersion, userId, role, active → {ok,id} | +conversation_members, conversation_intervals, conversations<br>membership_changed | Wired · 422/403/409 |
| A62 | GET `/api/companies/{cid}/communication/stream` | Stream by query alias<br>none | [route:392](backend/platform/conversations.go#L392) → [streamCommunication:29](backend/platform/communication_stream.go#L29) | Room, origin, no URL token, conversationId required | ?conversationId → 101 WS hints | communication_events<br>Consumes §18 | Alias · 403/422/409 |
| A63 | GET `/api/companies/{cid}/conversations/{id}/stream` | Stream by path<br>[W/api:14](frontend/src/communication/api.ts#L14) · [W/store:264](frontend/src/communication/store.tsx#L264) · [N/NativeConversation:417](mobile/src/NativeConversation.tsx#L417) | [route:393](backend/platform/conversations.go#L393) → [streamCommunication:29](backend/platform/communication_stream.go#L29) | Room, origin and session, no URL token | — → 101 WS hints | communication_events<br>Consumes §18 | Wired · 403/422/409 |
| A64 | POST `/api/companies/{cid}/conversations/{id}/messages` | Send message<br>[W/Connect:938](frontend/src/communication/Connect.tsx#L938) · [N/NativeConversation:970](mobile/src/NativeConversation.tsx#L970) | [route:394](backend/platform/conversations.go#L394) → [sendMessage:109](backend/platform/messages.go#L109) | Post, ID and payload, reply, mentions, clean owned media | mentionIds, mentionAll, mediaIds, clientMessageId, body, replyToId → {message} | +messages, message_revisions, communication_media<br>message_created | Wired · 422/403/409/404 |
| A65 | GET `/api/companies/{cid}/conversations/{id}/messages` | Page history<br>[S/history:113](shared/communication/history.ts#L113) · [S/history:283](shared/communication/history.ts#L283) | [route:395](backend/platform/conversations.go#L395) → [listMessages:41](backend/platform/communication_sync.go#L41) | Room, scoped messages cursor, max 100 | ?cursor → {messages, cursor, eventsCursor, hasMore} | messages, communication_media<br>— | Wired |
| A66 | PATCH `/api/companies/{cid}/conversations/{id}/messages/{mid}` | Edit or tombstone<br>[W/Connect:1369](frontend/src/communication/Connect.tsx#L1369) · [N/ChatControls:82](mobile/src/ChatControls.tsx#L82) | [route:396](backend/platform/conversations.go#L396) → [editMessage:200](backend/platform/messages.go#L200) | Post, author or Manage for removal, exact revision | expectedRevision, body, removed → {message} | +messages, message_revisions<br>message_edited or message_removed | Wired · 403/404/409/422 |
| A67 | GET `/api/companies/{cid}/conversations/{id}/sync` | Replay events<br>[S/history:153](shared/communication/history.ts#L153) | [route:397](backend/platform/conversations.go#L397) → [syncCommunication:79](backend/platform/communication_sync.go#L79) | Room, scoped events cursor, max 100 | ?cursor → {events, cursor, hasMore} | communication_events<br>Consumes §18 | Wired |
| A68 | GET `/api/companies/{cid}/notifications` | Page business notifications<br>[S/notificationHistory:23](shared/notificationHistory.ts#L23) | [route:12](backend/platform/notification_history.go#L12) → [notificationHistory:54](backend/platform/notification_history.go#L54) | Company, self, filtered snapshot cursor | ?filter,snapshot,cursor → {items, nextCursor, snapshot} | notifications<br>— | Shared · 422 |
| A69 | GET `/api/health` | Health probe<br>ops | [route:269](backend/platform/server.go#L269) → [inline health:269](backend/platform/server.go#L269) | Public probe | — → {ok} | SQL ping<br>— | Probe · 503 |
| A70 | POST `/api/auth/login` | Web sign-in<br>W/store:395 | [route:279](backend/platform/server.go#L279) → [login:90](backend/platform/auth.go#L90) | Login policies including MFA and throttles | email, password, code, recoveryCode → Session + cookie | +sessions<br>— | Shared · 401/403 |
| A71 | GET `/api/auth/session` | Restore account<br>W/store:94 N/Workspace:320 | [route:280](backend/platform/server.go#L280) → [session:191](backend/platform/auth.go#L191) | Session, active account | — → Session | sessions, memberships<br>— | Shared |
| A72 | POST `/api/auth/logout` | Sign out<br>W/store:417 N/client:144 | [route:281](backend/platform/server.go#L281) → [logout:216](backend/platform/auth.go#L216) | Current session if available | — → {ok} | +sessions, communication_devices<br>— | Shared |
| A73 | GET `/api/companies` | List companies<br>no direct Connect caller | [route:286](backend/platform/server.go#L286) → [companies:8](backend/platform/workspace.go#L8) | Session memberships | — → {companies} | companies, memberships<br>— | Shared |
| A74 | GET `/api/companies/{cid}/workspace` | Legacy full workspace<br>no direct Connect caller | [route:292](backend/platform/server.go#L292) → [workspace:22](backend/platform/workspace.go#L22) | Company and role projections | — → WorkspaceData (full) | memberships, users, departments, tasks, projects<br>— | Shared |
| A75 | GET `/api/companies/{cid}/bootstrap` | Bootstrap workspace directory<br>W/store:183 N/Workspace:418 | [route:293](backend/platform/server.go#L293) → [bootstrap:19](backend/platform/workspace.go#L19) | Company and role projections | — → WorkspaceData (bootstrap) | memberships, users, departments, projects<br>— | Shared |
| A76 | POST `/api/companies/{cid}/intelligence/selection-preview` | Check selected sources<br>[W/IntelligencePanel:78](frontend/src/components/IntelligencePanel.tsx#L78) · [N/IntelligenceScreen:139](mobile/src/IntelligenceScreen.tsx#L139) | [route:325](backend/platform/server.go#L325) → [intelligenceSelectionPreview:587](backend/platform/intelligence_sources.go#L587) | Company, scoped sources and revisions | operation, sources, language → {selectionHash, sources, expiresAt, policyVersion, notice} | messages, communication_media, communication_records<br>— | Shared |
| A77 | POST `/api/companies/{cid}/intelligence/jobs/{id}/task-preview` | Preview assisted task<br>[S/publication:80](shared/intelligence/publication.ts#L80) | [route:326](backend/platform/server.go#L326) → [intelligenceTaskPreview:195](backend/platform/intelligence_publication.go#L195) | Current job and task creation rights | task, intelligenceBasis → {audienceUserIds, intelligenceReviewHash, notice} | intelligence_jobs, memberships<br>— | Shared · 422/403 |
| A78 | POST `/api/companies/{cid}/intelligence/jobs/{id}/publication-access` | Revalidate assisted publication<br>[W/IntelligenceDraftReview:50](frontend/src/components/IntelligenceDraftReview.tsx#L50) · [N/IntelligenceDraftReview:66](mobile/src/IntelligenceDraftReview.tsx#L66) | [route:327](backend/platform/server.go#L327) → [intelligencePublicationCurrent:306](backend/platform/intelligence_publication.go#L306) | Current basis and operation | intelligenceBasis, retryKey, operation → {current, committed} | intelligence_jobs, intelligence_publications<br>— | Shared · 422/409/404 |
| A79 | GET `/api/companies/{cid}/intelligence/capabilities` | Discover local assistance<br>[W/IntelligencePanel:67](frontend/src/components/IntelligencePanel.tsx#L67) · [N/IntelligenceScreen:121](mobile/src/IntelligenceScreen.tsx#L121) | [route:328](backend/platform/server.go#L328) → [intelligenceCapabilities:11](backend/platform/intelligence_reads.go#L11) | Company, provider capability checks | — → capabilities view | intelligence_jobs domain<br>— | Shared |
| A80 | POST `/api/companies/{cid}/intelligence/jobs` | Enqueue assistance<br>[W/IntelligencePanel:227](frontend/src/components/IntelligencePanel.tsx#L227) · [N/IntelligenceScreen:302](mobile/src/IntelligenceScreen.tsx#L302) | [route:329](backend/platform/server.go#L329) → [intelligenceEnqueue:42](backend/platform/intelligence_jobs.go#L42) | Company, explicit opt-in and current sources, retry key | operation, sources, language, retryKey, selectionHash, optIn → 202 JobView | +intelligence_jobs, intelligence_sources<br>— | Shared · 422/409 |
| A81 | GET `/api/companies/{cid}/intelligence/jobs` | List assistance history<br>[W/IntelligencePanel:73](frontend/src/components/IntelligencePanel.tsx#L73) · [N/IntelligenceScreen:49](mobile/src/IntelligenceScreen.tsx#L49) | [route:330](backend/platform/server.go#L330) → [intelligenceList:95](backend/platform/intelligence_reads.go#L95) | Authorized jobs and cursor | ?limit,cursor → {jobs, cursor} | intelligence_jobs<br>— | Shared · 422 |
| A82 | GET `/api/companies/{cid}/intelligence/jobs/{id}` | Read assistance result<br>[W/useIntelligence:6](frontend/src/data/useIntelligence.ts#L6) · [N/intelligenceClient:20](mobile/src/intelligenceClient.ts#L20) | [route:331](backend/platform/server.go#L331) → [intelligenceRead:29](backend/platform/intelligence_reads.go#L29) | Job access and source freshness | — → JobView | intelligence_jobs, intelligence_sources<br>— | Shared · 404 |
| A83 | POST `/api/companies/{cid}/intelligence/jobs/{id}/cancel` | Cancel assistance<br>[W/IntelligencePanel:270](frontend/src/components/IntelligencePanel.tsx#L270) · [N/IntelligenceScreen:343](mobile/src/IntelligenceScreen.tsx#L343) | [route:332](backend/platform/server.go#L332) → [intelligenceCancel:135](backend/platform/intelligence_reads.go#L135) | Current job and cancel authorization | — → {jobId, state} | +intelligence_jobs<br>— | Shared · 404 |
| A84 | POST `/api/companies/{cid}/notifications/read` | Mark business notifications read<br>[W/InboxSettings:112](frontend/src/pages/InboxSettings.tsx#L112) · [N/AttentionInbox:397](mobile/src/AttentionInbox.tsx#L397) | [route:351](backend/platform/server.go#L351) → [readNotifications:298](backend/platform/collaboration.go#L298) | Company and self, IDs or snapshot | ids, through → {ok} | +notifications<br>— | Shared · 422 |

### JSON and wire contracts

Fields below come from Go JSON tags. A09 adds answered and declined booleans to each CommunicationCall. Pointers and `omitempty` affect presence. These are wire shapes, never captured payloads. Conversion includes sources[{messageId, revision}] and publication{excerpt, attachmentIds}. Nested task and expense dictionaries pass through the existing business field allowlists. See `communication_conversion.go:188,308` and `communication_finance.go:34`.

| Contract | Public fields and Go types | Declaration |
| --- | --- | --- |
| Conversation | id string, companyId string, title string, kind string, public bool, peerId string, peerName string, postingBlocked bool, blockedByYou bool, forwarding string, version int64, archived bool, createdBy string, createdAt string | [communication_models.go:4](backend/platform/communication_models.go#L4) |
| ConversationMember | displayName string, conversationId string, userId string, role string, active bool, historyFromSequence int64, readSequence int64, epoch int64 | [communication_models.go:23](backend/platform/communication_models.go#L23) |
| Message | mentionIds []string, mentionAll bool, mediaIds []string, images []MessageImage, recordings []MessageRecording, id string, conversationId string, senderId string, clientMessageId string, body string, replyToId string, sequence int64, revision int64, removed bool, createdAt string, updatedAt string | [messages.go:14](backend/platform/messages.go#L14) |
| MessageImage | id string, fileName string | [communication_media.go:21](backend/platform/communication_media.go#L21) |
| MessageRecording | id string, fileName string, kind string, size int64 | [communication_media.go:26](backend/platform/communication_media.go#L26) |
| SendMessageInput | mentionIds []string, mentionAll bool, mediaIds []string, clientMessageId string, body string, replyToId string | [messages.go:44](backend/platform/messages.go#L44) |
| CommunicationEvent | id string, conversationId string, sequence int64, kind string, messageId string, createdAt string | [communication_outbox.go:10](backend/platform/communication_outbox.go#L10) |
| CommunicationInbox | eventId string, conversationId string, read bool | [communication_outbox.go:37](backend/platform/communication_outbox.go#L37) |
| CommunicationPreference | deviceId string, muted bool, mentionsOnly bool, timezone string, quietStart string, quietEnd string | [communication_devices.go:25](backend/platform/communication_devices.go#L25) |
| CommunicationDevice | id string, platform string, name string, active bool, createdAt string, lastSeenAt string | [communication_devices.go:13](backend/platform/communication_devices.go#L13) |
| CommunicationCall | id string, conversationId string, createdBy string, kind string, state string, version int64, createdAt string, endedAt string | [communication_calls.go:13](backend/platform/communication_calls.go#L13) |
| CommunicationRecord | id string, conversationId string, anchorMessageId string, sourceRevision int64, kind string, title string, body string, options []string, createdBy string, reviewerId string, revision int64, state string, dueAt string, createdAt string | [communication_structured.go:9](backend/platform/communication_structured.go#L9) |
| CommunicationRecipient | recordId string, revision int64, userId string, conversationId string, response string, respondedAt string | [communication_structured.go:28](backend/platform/communication_structured.go#L28) |
| CommunicationRequest | id string, companyId string, createdBy string, departmentId string, title string, summary string, state string, version int64, taskId string, createdAt string, updatedAt string | [communication_requests.go:9](backend/platform/communication_requests.go#L9) |
| CommunicationWorkSource | conversationId string, taskId string, messageId string, revision int64, currentRevision int64, outOfDate bool | [communication_conversion.go:27](backend/platform/communication_conversion.go#L27) |
| ConversionInput | intelligenceBasis *IntelligenceBasis, retryKey string, anchorMessageId string, actionId string, sources [{messageId string, revision int64}], task map[string]json.RawMessage, publication {excerpt string, attachmentIds []string}, expectedPolicyVersion int64 | [communication_conversion.go:36](backend/platform/communication_conversion.go#L36) |
| IntelligenceBasis | jobId string, resultHash string, sourceSetHash string, reviewHash string | [intelligence_publication.go:11](backend/platform/intelligence_publication.go#L11) |
| IntelligenceSelection | operation IntelligenceOperation, sources []IntelligenceSourceRequest, language string | [intelligence_models.go:23](backend/platform/intelligence_models.go#L23) |
| IntelligenceSourceRequest | kind string, id string, parentId string, conversationId string, expectedRevision int64, expectedVersion int64, expectedContentHash string, selectedFieldSet string, filters *PlanningFilters | [intelligence_models.go:12](backend/platform/intelligence_models.go#L12) |
| IntelligenceEnqueue | embedded IntelligenceSelection, retryKey string, selectionHash string, optIn IntelligenceOptIn | [intelligence_models.go:32](backend/platform/intelligence_models.go#L32) |
| IntelligenceOptIn | accepted bool, policyVersion string | [intelligence_models.go:28](backend/platform/intelligence_models.go#L28) |
| AttentionTransitionInput | expectedVersion int64, retryKey string, action string, reason string, snoozedUntil *time.Time, recipientId string | [attention_models.go:99](backend/platform/attention_models.go#L99) |
| AttentionPreference | version int64, workingHoursEnabled bool, workingDays []int, workingStart string, workingEnd string, quietStart string, quietEnd string, escalationEnabled bool, escalationAfterMinutes int, escalationUserId string | [attention_models.go:47](backend/platform/attention_models.go#L47) |
| AttentionView | id string, companyId string, recipientId string, sourceKind string, sourceId string, kind string, state string, version int64, sourceVersion int64, title string, summary string, link string, ownerName string, canDecide bool, canRoute bool, actions []string, routePeople []Person, snoozedUntil *time.Time, dueAt *time.Time, reminderState string | [attention_models.go:77](backend/platform/attention_models.go#L77) |
| IntelligenceJobView | operation IntelligenceOperation, publication map[string]any, jobId string, state string, reasonCode string, expiresAt time.Time, resultHash string, sourceSetHash string, result json.RawMessage, sources []map[string]any | [intelligence_models.go:175](backend/platform/intelligence_models.go#L175) |
| Session | user User, companies []Company | [models.go:216](backend/platform/models.go#L216) |

### Other communication boundaries

| Method and destination | Caller and contract | Verification |
|---|---|---|
| GET private LiveKit /rtc and /rtc/validate | Gateway forwards SDK signalling after grant checks, upstream status or 101. No Workspace cookie forwarded. | communication_calls.go:232–293 |
| POST /twirp/livekit.RoomService/RemoveParticipant or DeleteRoom | Worker, scoped server signing, room plus optional identity. Successful provider response or recognized absence retires job. | call_provider.go:69–114 |
| FCM HTTP v1 POST /v1/projects/{project}/messages:send | Google service identity, provider envelope containing notification and routing data. Provider errors mapped for retry or retirement. | push_providers.go:153–185,236 onward |
| APNs POST /3/device/{device-token} | Signed ES256 provider request with bundle topic and expiration, production or sandbox host. | push_providers.go:186 onward |
| ClamAV TCP INSTREAM | Storage reader, bounded chunks and result, scan failure denies publication. | media_storage.go:117–end |

No direct caller was identified for the query-string stream alias in the main clients. No unmatched core REST route was demonstrated. The provider, configuration and UI gaps below remain material even when routes match.

<a id="s17"></a>

## 17. Database architecture

There are **33 direct conversation-domain tables** and **24 supporting tables** in the physical dictionary. PostgreSQL forward migrations are the production schema authority. The local standalone SQLite path uses platform.Migrate and GORM. Local constraints, query planner and lock semantics can differ. All 67 forward migration texts matched the Encore mirror after newline normalization. Forty migration files contribute declarations to this dictionary. The 24-pair statement in [historical implementation evidence](docs/COMMUNICATION_IMPLEMENTATION.md#L28) predates this checkout.

There is no separate DM, channel, meeting, participant presence, recording or receipt table. Membership plus intervals governs history. Read position is an aggregate. Replies use a message field. Message media IDs are JSON plus a media binding, with application-level checks. The event log and call grants have different identities. The [ER diagram](#s27) shows a subset of declared FKs. In particular event call_id, device session_hash and media message_id are logical references. Referential drift is possible without proving existing orphans. No application rows were inspected.

Retention defaults to 365 days for message content, 90 days for bound media and 24 hours for unused reservations. Removal keeps revision history until purge. RunMessageRetention clears revisions, derived record text, options, responses, action titles, saves and pins and accelerates file expiry. IDs and retry tombstones persist. Independent published business data follows its own lifecycle. No universal TTL for grants, event rows, delivered jobs or export audits was identified. [Retention](backend/platform/communication_retention.go#L9) · [Defaults](backend/platform/server.go#L168).

| SQL relation | Operational use | Version and line in forward migrations |
| --- | --- | --- |
| `companies` | Company boundary, selected workspace and timezone | [1:3](backend/migrations/1_initial.up.sql#L3), [2:5](backend/migrations/2_department_finance.up.sql#L5), [50:1](backend/migrations/50_people_membership_versions.up.sql#L1), [65:1](backend/migrations/65_company_logos.up.sql#L1) |
| `users` | Authenticated person, current name, suspension and session epoch | [1:8](backend/migrations/1_initial.up.sql#L8), [11:1](backend/migrations/11_account_offboarding.up.sql#L1), [50:5](backend/migrations/50_people_membership_versions.up.sql#L5) |
| `memberships` | Active company membership, role, scope and access epoch | [1:12](backend/migrations/1_initial.up.sql#L12), [1:20](backend/migrations/1_initial.up.sql#L20), [2:10](backend/migrations/2_department_finance.up.sql#L10), [2:11](backend/migrations/2_department_finance.up.sql#L11), [50:2](backend/migrations/50_people_membership_versions.up.sql#L2), [50:3](backend/migrations/50_people_membership_versions.up.sql#L3) |
| `departments` | Triage and assigned work scope | [1:21](backend/migrations/1_initial.up.sql#L21), [1:25](backend/migrations/1_initial.up.sql#L25), [50:4](backend/migrations/50_people_membership_versions.up.sql#L4) |
| `projects` | Destination work context, separate project access | [1:26](backend/migrations/1_initial.up.sql#L26), [1:32](backend/migrations/1_initial.up.sql#L32), [29:1](backend/migrations/29_task_templates.up.sql#L1), [29:2](backend/migrations/29_task_templates.up.sql#L2), [29:3](backend/migrations/29_task_templates.up.sql#L3), [29:4](backend/migrations/29_task_templates.up.sql#L4), [29:5](backend/migrations/29_task_templates.up.sql#L5), [67:1](backend/migrations/67_project_team.up.sql#L1) |
| `tasks` | Published work, primary claim, triage assignment, briefing | [1:33](backend/migrations/1_initial.up.sql#L33), [1:48](backend/migrations/1_initial.up.sql#L48), [1:49](backend/migrations/1_initial.up.sql#L49), [1:50](backend/migrations/1_initial.up.sql#L50), [1:51](backend/migrations/1_initial.up.sql#L51), [5:1](backend/migrations/5_timed_deadlines.up.sql#L1), [5:2](backend/migrations/5_timed_deadlines.up.sql#L2), [5:3](backend/migrations/5_timed_deadlines.up.sql#L3), [5:4](backend/migrations/5_timed_deadlines.up.sql#L4), [5:5](backend/migrations/5_timed_deadlines.up.sql#L5), [5:6](backend/migrations/5_timed_deadlines.up.sql#L6), [5:7](backend/migrations/5_timed_deadlines.up.sql#L7), [5:10](backend/migrations/5_timed_deadlines.up.sql#L10), [5:13](backend/migrations/5_timed_deadlines.up.sql#L13), [25:3](backend/migrations/25_measured_task_pagination.up.sql#L3) |
| `attachments` | Independent task evidence copied at conversion | [1:64](backend/migrations/1_initial.up.sql#L64), [1:70](backend/migrations/1_initial.up.sql#L70) |
| `activities` | Audit for resulting business operations | [1:79](backend/migrations/1_initial.up.sql#L79), [1:83](backend/migrations/1_initial.up.sql#L83), [1:84](backend/migrations/1_initial.up.sql#L84) |
| `notifications` | Business alerts distinct from chat event inbox | [1:85](backend/migrations/1_initial.up.sql#L85), [1:90](backend/migrations/1_initial.up.sql#L90), [2:14](backend/migrations/2_department_finance.up.sql#L14) |
| `sessions` | Hashed login, user epoch and expiration checks | [1:91](backend/migrations/1_initial.up.sql#L91), [1:94](backend/migrations/1_initial.up.sql#L94), [1:95](backend/migrations/1_initial.up.sql#L95), [50:6](backend/migrations/50_people_membership_versions.up.sql#L6) |
| `expenses` | Reviewed expense draft destination | [2:39](backend/migrations/2_department_finance.up.sql#L39), [2:66](backend/migrations/2_department_finance.up.sql#L66), [2:68](backend/migrations/2_department_finance.up.sql#L68), [2:69](backend/migrations/2_department_finance.up.sql#L69), [2:70](backend/migrations/2_department_finance.up.sql#L70) |
| `expense_receipts` | Independent finance evidence | [2:72](backend/migrations/2_department_finance.up.sql#L72), [2:80](backend/migrations/2_department_finance.up.sql#L80) |
| `finance_events` | Expense lifecycle audit | [2:82](backend/migrations/2_department_finance.up.sql#L82), [2:87](backend/migrations/2_department_finance.up.sql#L87), [2:88](backend/migrations/2_department_finance.up.sql#L88) |
| `conversations` | Kind, creator, publication policy, archive, pair and ordering counters | [3:2](backend/migrations/3_communication_core.up.sql#L2), [3:19](backend/migrations/3_communication_core.up.sql#L19), [3:20](backend/migrations/3_communication_core.up.sql#L20) |
| `conversation_members` | Role, history floor, epoch and read high water mark | [3:21](backend/migrations/3_communication_core.up.sql#L21), [3:31](backend/migrations/3_communication_core.up.sql#L31) |
| `conversation_intervals` | Join windows and private call history | [3:32](backend/migrations/3_communication_core.up.sql#L32) |
| `messages` | Ordered body, client deduplication and revision head | [4:1](backend/migrations/4_communication_messages.up.sql#L1), [7:15](backend/migrations/7_communication_daily.up.sql#L15), [8:11](backend/migrations/8_communication_media.up.sql#L11), [17:10](backend/migrations/17_communication_controls.up.sql#L10), [22:2](backend/migrations/22_communication_retention.up.sql#L2), [22:3](backend/migrations/22_communication_retention.up.sql#L3) |
| `message_revisions` | Immutable revision history until retention purge | [4:12](backend/migrations/4_communication_messages.up.sql#L12) |
| `communication_events` | Per-conversation durable event order | [4:18](backend/migrations/4_communication_messages.up.sql#L18), [52:1](backend/migrations/52_communication_delivery_epochs.up.sql#L1), [66:1](backend/migrations/66_incoming_calls.up.sql#L1), [66:2](backend/migrations/66_incoming_calls.up.sql#L2) |
| `communication_outboxes` | Delivery claim and retry lease | [4:25](backend/migrations/4_communication_messages.up.sql#L25), [4:31](backend/migrations/4_communication_messages.up.sql#L31) |
| `communication_inboxes` | Per-recipient read bit and entitlement snapshot | [4:32](backend/migrations/4_communication_messages.up.sql#L32), [52:10](backend/migrations/52_communication_delivery_epochs.up.sql#L10), [52:11](backend/migrations/52_communication_delivery_epochs.up.sql#L11) |
| `communication_actions` | Anchor/action to primary task claim | [6:1](backend/migrations/6_communication_work.up.sql#L1) |
| `communication_retries` | Actor and operation idempotency | [6:9](backend/migrations/6_communication_work.up.sql#L9) |
| `communication_work_sources` | Exact source revisions linked to tasks | [6:16](backend/migrations/6_communication_work.up.sql#L16) |
| `communication_bookmarks` | Private saves and reminder instants | [7:1](backend/migrations/7_communication_daily.up.sql#L1) |
| `communication_reactions` | Emoji membership by message and user | [7:8](backend/migrations/7_communication_daily.up.sql#L8) |
| `communication_media` | Quarantine, binding and expiry of external bytes | [8:1](backend/migrations/8_communication_media.up.sql#L1), [8:10](backend/migrations/8_communication_media.up.sql#L10), [19:1](backend/migrations/19_communication_upload_retries.up.sql#L1), [19:2](backend/migrations/19_communication_upload_retries.up.sql#L2) |
| `communication_devices` | Session-bound registration, native provider routing | [9:1](backend/migrations/9_communication_devices.up.sql#L1), [9:7](backend/migrations/9_communication_devices.up.sql#L7) |
| `communication_preferences` | Company-device quiet hours and mentions filter | [9:8](backend/migrations/9_communication_devices.up.sql#L8) |
| `communication_calls` | Call intent, room and lifecycle | [10:1](backend/migrations/10_communication_calls.up.sql#L1), [23:3](backend/migrations/23_communication_call_outcomes.up.sql#L3), [23:4](backend/migrations/23_communication_call_outcomes.up.sql#L4), [66:9](backend/migrations/66_incoming_calls.up.sql#L9) |
| `communication_call_grants` | Device join authorization and signalling upgrade evidence | [10:10](backend/migrations/10_communication_calls.up.sql#L10), [10:17](backend/migrations/10_communication_calls.up.sql#L17), [22:1](backend/migrations/22_communication_retention.up.sql#L1), [23:1](backend/migrations/23_communication_call_outcomes.up.sql#L1), [23:2](backend/migrations/23_communication_call_outcomes.up.sql#L2) |
| `communication_records` | Structured item anchored at revision | [12:1](backend/migrations/12_communication_structured.up.sql#L1), [14:1](backend/migrations/14_communication_record_revisions.up.sql#L1), [14:2](backend/migrations/14_communication_record_revisions.up.sql#L2), [14:3](backend/migrations/14_communication_record_revisions.up.sql#L3) |
| `communication_recipients` | Fixed revision audience and response | [12:12](backend/migrations/12_communication_structured.up.sql#L12) |
| `communication_requests` | Published intake and triage state | [13:1](backend/migrations/13_communication_intake.up.sql#L1) |
| `communication_record_revisions` | Snapshots and revision reasons | [14:4](backend/migrations/14_communication_record_revisions.up.sql#L4) |
| `communication_call_jobs` | Leased room deletion and participant eviction | [15:1](backend/migrations/15_communication_call_jobs.up.sql#L1) |
| `communication_expense_links` | Selected source to expense lineage | [16:1](backend/migrations/16_communication_finance.up.sql#L1) |
| `communication_expense_retries` | Retry identity for expense conversion | [16:7](backend/migrations/16_communication_finance.up.sql#L7) |
| `communication_blocks` | Actor and blocked peer within company | [17:1](backend/migrations/17_communication_controls.up.sql#L1) |
| `communication_pins` | Shared message pins | [17:6](backend/migrations/17_communication_controls.up.sql#L6) |
| `communication_bundles` | Anchor and split declaration identity | [18:1](backend/migrations/18_communication_bundles.up.sql#L1) |
| `communication_bundle_actions` | Named actions available for task creation | [18:7](backend/migrations/18_communication_bundles.up.sql#L7) |
| `user_mfas` | Login second factor | [20:1](backend/migrations/20_authenticator.up.sql#L1) |
| `mfa_recoveries` | Recovery credential lifecycle | [20:5](backend/migrations/20_authenticator.up.sql#L5) |
| `communication_pushes` | Per-event device intent and retry | [21:1](backend/migrations/21_communication_push.up.sql#L1), [21:6](backend/migrations/21_communication_push.up.sql#L6) |
| `communication_export_audits` | Selection hash, actor and purpose | [24:1](backend/migrations/24_communication_exports.up.sql#L1), [24:12](backend/migrations/24_communication_exports.up.sql#L12) |
| `attention_items` | Work attention projected from authorized sources | [26:1](backend/migrations/26_attention.up.sql#L1), [26:12](backend/migrations/26_attention.up.sql#L12), [36:1](backend/migrations/36_attention_report_source.up.sql#L1), [36:2](backend/migrations/36_attention_report_source.up.sql#L2), [36:3](backend/migrations/36_attention_report_source.up.sql#L3), [36:4](backend/migrations/36_attention_report_source.up.sql#L4), [45:1](backend/migrations/45_finance_assistance_attention.up.sql#L1), [45:2](backend/migrations/45_finance_assistance_attention.up.sql#L2), [45:3](backend/migrations/45_finance_assistance_attention.up.sql#L3), [45:4](backend/migrations/45_finance_assistance_attention.up.sql#L4), [45:5](backend/migrations/45_finance_assistance_attention.up.sql#L5), [49:3](backend/migrations/49_goal_attention.up.sql#L3), [49:4](backend/migrations/49_goal_attention.up.sql#L4), [49:5](backend/migrations/49_goal_attention.up.sql#L5), [49:6](backend/migrations/49_goal_attention.up.sql#L6), [51:1](backend/migrations/51_people_output_epochs.up.sql#L1) |
| `attention_retries` | Transition idempotency | [26:13](backend/migrations/26_attention.up.sql#L13) |
| `attention_preferences` | Work delivery schedule | [26:14](backend/migrations/26_attention.up.sql#L14) |
| `attention_reminders` | Reminder state | [26:15](backend/migrations/26_attention.up.sql#L15), [26:16](backend/migrations/26_attention.up.sql#L16) |
| `attention_deliveries` | Work delivery ledger | [27:1](backend/migrations/27_attention_delivery.up.sql#L1), [27:2](backend/migrations/27_attention_delivery.up.sql#L2), [59:8](backend/migrations/59_attention_push.up.sql#L8) |
| `communication_audiences` | Precommit eligibility by event and user epochs | [52:2](backend/migrations/52_communication_delivery_epochs.up.sql#L2) |
| `intelligence_jobs` | Opted-in selected-source processing | [57:1](backend/migrations/57_intelligence_jobs.up.sql#L1), [57:17](backend/migrations/57_intelligence_jobs.up.sql#L17), [57:18](backend/migrations/57_intelligence_jobs.up.sql#L18), [57:19](backend/migrations/57_intelligence_jobs.up.sql#L19) |
| `intelligence_sources` | Selection lineage and validity | [57:20](backend/migrations/57_intelligence_jobs.up.sql#L20), [57:25](backend/migrations/57_intelligence_jobs.up.sql#L25) |
| `intelligence_publications` | Assisted publication identity | [57:26](backend/migrations/57_intelligence_jobs.up.sql#L26), [57:31](backend/migrations/57_intelligence_jobs.up.sql#L31), [58:1](backend/migrations/58_intelligence_publication_outcome.up.sql#L1) |
| `attention_pushes` | Separate work attention push attempts | [59:1](backend/migrations/59_attention_push.up.sql#L1), [59:7](backend/migrations/59_attention_push.up.sql#L7) |
| `communication_call_declines` | Per-user invitation dismissal | [66:4](backend/migrations/66_incoming_calls.up.sql#L4) |

### Physical dictionary and change history

These are normalized declaration excerpts, grouped by relation and ordered by migration number. Each comment gives the migration number and source line from the links above. Apply later ALTERs conceptually to the initial definition. This is a reference, not a deployment script. It excludes data backfills, procedural blocks and rollback code. Where a column omits NOT NULL, PostgreSQL permits NULL unless a key or other constraint prevents it. Omitted foreign-key deletion actions use NO ACTION. Index coverage includes explicit indexes and implicit primary and unique keys. A text ID alone does not establish an FK.

#### `companies` — Company boundary, selected workspace and timezone

```sql
-- 1 L3
CREATE TABLE companies (
 id varchar(80) PRIMARY KEY, name text NOT NULL, slug text NOT NULL UNIQUE,
 industry text NOT NULL DEFAULT '', timezone text NOT NULL DEFAULT 'UTC', color text NOT NULL DEFAULT '#F97316',
 created_at text NOT NULL, next_task_number bigint NOT NULL DEFAULT 0
);
-- 2 L5
ALTER TABLE companies
 ADD COLUMN currency text NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR','USD','EUR','GBP','AED','SGD','AUD','CAD')),
 ADD COLUMN fiscal_year_start_month integer NOT NULL DEFAULT 4 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
 ADD COLUMN next_expense_number bigint NOT NULL DEFAULT 0 CHECK (next_expense_number >= 0);
-- 50 L1
ALTER TABLE companies ADD COLUMN permission_epoch bigint NOT NULL DEFAULT 1 CHECK (permission_epoch > 0);
-- 65 L1
ALTER TABLE companies ADD COLUMN logo_id varchar(80) NOT NULL DEFAULT '';
```

#### `users` — Authenticated person, current name, suspension and session epoch

```sql
-- 1 L8
CREATE TABLE users (
 id varchar(80) PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
 is_platform_admin boolean NOT NULL DEFAULT false, password_hash text NOT NULL
);
-- 11 L1
ALTER TABLE users ADD COLUMN suspended boolean NOT NULL DEFAULT false;
-- 50 L5
ALTER TABLE users ADD COLUMN session_epoch bigint NOT NULL DEFAULT 1 CHECK (session_epoch > 0);
```

#### `memberships` — Active company membership, role, scope and access epoch

```sql
-- 1 L12
CREATE TABLE memberships (
 id varchar(80) PRIMARY KEY, company_id varchar(80) NOT NULL REFERENCES companies(id),
 user_id varchar(80) NOT NULL REFERENCES users(id), role text NOT NULL CHECK (role IN ('founder','ceo','admin','head','manager','member','viewer')),
 department_id text NOT NULL DEFAULT '', manager_id text NOT NULL DEFAULT '', title text NOT NULL DEFAULT '',
 capacity_hours double precision NOT NULL DEFAULT 40 CHECK (capacity_hours >= 0 AND capacity_hours <= 168),
 avatar text NOT NULL DEFAULT '', active boolean NOT NULL DEFAULT true,
 CONSTRAINT membership_company_user UNIQUE (company_id,user_id)
);
-- 1 L20
CREATE INDEX idx_memberships_user_id ON memberships(user_id);
-- 2 L10
ALTER TABLE memberships DROP CONSTRAINT memberships_role_check;
-- 2 L11
ALTER TABLE memberships ADD CONSTRAINT memberships_role_check
 CHECK (role IN ('founder','ceo','admin','finance','head','manager','member','viewer'));
-- 50 L2
ALTER TABLE memberships ADD COLUMN version bigint NOT NULL DEFAULT 1 CHECK (version > 0);
-- 50 L3
ALTER TABLE memberships ADD COLUMN access_epoch bigint NOT NULL DEFAULT 1 CHECK (access_epoch > 0);
```

#### `departments` — Triage and assigned work scope

```sql
-- 1 L21
CREATE TABLE departments (
 id varchar(80) PRIMARY KEY, company_id varchar(80) NOT NULL REFERENCES companies(id), name text NOT NULL,
 head_id text NOT NULL DEFAULT '', color text NOT NULL DEFAULT '#F97316', description text NOT NULL DEFAULT '', UNIQUE (company_id,id)
);
-- 1 L25
CREATE INDEX idx_departments_company_id ON departments(company_id);
-- 50 L4
ALTER TABLE departments ADD COLUMN version bigint NOT NULL DEFAULT 1 CHECK (version > 0);
```

#### `projects` — Destination work context, separate project access

```sql
-- 1 L26
CREATE TABLE projects (
 id varchar(80) PRIMARY KEY, company_id varchar(80) NOT NULL REFERENCES companies(id), name text NOT NULL,
 description text NOT NULL DEFAULT '', department_id text NOT NULL DEFAULT '', owner_id varchar(80) NOT NULL,
 due_date text NOT NULL DEFAULT '', color text NOT NULL DEFAULT '#F97316', status text NOT NULL CHECK (status IN ('active','on_hold','completed','archived')),
 UNIQUE (company_id,id), FOREIGN KEY (company_id,owner_id) REFERENCES memberships(company_id,user_id)
);
-- 1 L32
CREATE INDEX idx_projects_company_id ON projects(company_id);
-- 29 L1
ALTER TABLE projects ADD COLUMN version bigint NOT NULL DEFAULT 1;
-- 29 L2
ALTER TABLE projects ADD COLUMN task_owner_policy text NOT NULL DEFAULT 'actor';
-- 29 L3
ALTER TABLE projects ADD COLUMN default_task_owner_id text NOT NULL DEFAULT '';
-- 29 L4
ALTER TABLE projects ADD COLUMN default_reviewer_id text NOT NULL DEFAULT '';
-- 29 L5
ALTER TABLE projects ADD COLUMN default_requires_approval boolean NOT NULL DEFAULT false;
-- 67 L1
ALTER TABLE projects ADD COLUMN member_ids JSONB;
```

#### `tasks` — Published work, primary claim, triage assignment, briefing

```sql
-- 1 L33
CREATE TABLE tasks (
 id varchar(80) PRIMARY KEY, code text NOT NULL, company_id varchar(80) NOT NULL REFERENCES companies(id),
 project_id text NOT NULL DEFAULT '', department_id text NOT NULL DEFAULT '', parent_id text NOT NULL DEFAULT '',
 title text NOT NULL, description text NOT NULL DEFAULT '', owner_id varchar(80) NOT NULL, created_by varchar(80) NOT NULL,
 reviewer_id text NOT NULL DEFAULT '', status text NOT NULL CHECK (status IN ('backlog','todo','in_progress','blocked','in_review','done','cancelled')),
 priority text NOT NULL CHECK (priority IN ('critical','high','medium','low')), start_date text NOT NULL DEFAULT '', due_date text NOT NULL DEFAULT '',
 original_due_date text NOT NULL DEFAULT '', progress double precision NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
 estimated_hours double precision NOT NULL DEFAULT 0 CHECK (estimated_hours >= 0), actual_hours double precision NOT NULL DEFAULT 0 CHECK (actual_hours >= 0),
 tags jsonb NOT NULL DEFAULT '[]', checklist jsonb NOT NULL DEFAULT '[]', dependencies jsonb NOT NULL DEFAULT '[]', collaborators jsonb NOT NULL DEFAULT '[]',
 recurrence text NOT NULL CHECK (recurrence IN ('none','daily','weekly','monthly')), requires_approval boolean NOT NULL DEFAULT false,
 blocker_reason text NOT NULL DEFAULT '', deadline_change_reason text NOT NULL DEFAULT '', completed_at text NOT NULL DEFAULT '',
 created_at text NOT NULL, updated_at text NOT NULL, version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 CONSTRAINT task_company_code UNIQUE (company_id,code), UNIQUE (company_id,id), FOREIGN KEY (company_id,owner_id) REFERENCES memberships(company_id,user_id),
 CHECK (reviewer_id = '' OR reviewer_id <> owner_id), CHECK (NOT requires_approval OR reviewer_id <> '')
);
-- 1 L48
CREATE INDEX idx_tasks_company_status ON tasks(company_id,status);
-- 1 L49
CREATE INDEX idx_tasks_company_owner ON tasks(company_id,owner_id);
-- 1 L50
CREATE INDEX idx_tasks_company_department ON tasks(company_id,department_id);
-- 1 L51
CREATE INDEX idx_tasks_company_due ON tasks(company_id,due_date);
-- 5 L1
ALTER TABLE tasks ADD COLUMN deadline_mode text NOT NULL DEFAULT 'all_day' CHECK(deadline_mode IN ('all_day','timed'));
-- 5 L2
ALTER TABLE tasks ADD COLUMN due_at timestamptz;
-- 5 L3
ALTER TABLE tasks ADD COLUMN due_timezone text NOT NULL DEFAULT '';
-- 5 L4
ALTER TABLE tasks ADD COLUMN original_deadline_mode text NOT NULL DEFAULT 'all_day' CHECK(original_deadline_mode IN ('all_day','timed'));
-- 5 L5
ALTER TABLE tasks ADD COLUMN original_due_at timestamptz;
-- 5 L6
ALTER TABLE tasks ADD COLUMN original_due_timezone text NOT NULL DEFAULT '';
-- 5 L7
ALTER TABLE tasks ADD CONSTRAINT task_deadline_tuple CHECK (
 (deadline_mode='all_day' AND due_at IS NULL AND due_timezone='') OR
 (deadline_mode='timed' AND due_at IS NOT NULL AND due_timezone<>'' AND due_date<>'' AND recurrence='none'));
-- 5 L10
ALTER TABLE tasks ADD CONSTRAINT task_original_deadline_tuple CHECK (
 (original_deadline_mode='all_day' AND original_due_at IS NULL AND original_due_timezone='') OR
 (original_deadline_mode='timed' AND original_due_at IS NOT NULL AND original_due_timezone<>''));
-- 5 L13
CREATE INDEX task_due_instant ON tasks(company_id,due_at) WHERE deadline_mode='timed';
-- 25 L3
CREATE INDEX tasks_company_created_page ON tasks(company_id,created_at DESC,id DESC);
```

#### `attachments` — Independent task evidence copied at conversion

```sql
-- 1 L64
CREATE TABLE attachments (
 id varchar(80) PRIMARY KEY, task_id varchar(80) NOT NULL, company_id varchar(80) NOT NULL,
 file_name text NOT NULL, mime_type text NOT NULL, size bigint NOT NULL CHECK (size > 0 AND size <= 10485760),
 uploaded_by varchar(80) NOT NULL REFERENCES users(id), created_at text NOT NULL, data bytea NOT NULL,
 FOREIGN KEY (company_id,task_id) REFERENCES tasks(company_id,id)
);
-- 1 L70
CREATE INDEX idx_attachments_task_id ON attachments(task_id);
```

#### `activities` — Audit for resulting business operations

```sql
-- 1 L79
CREATE TABLE activities (
 id varchar(80) PRIMARY KEY, company_id varchar(80) NOT NULL REFERENCES companies(id), task_id text NOT NULL DEFAULT '',
 user_id text NOT NULL DEFAULT '', action text NOT NULL, detail text NOT NULL DEFAULT '', created_at text NOT NULL
);
-- 1 L83
CREATE INDEX idx_activities_company_created ON activities(company_id,created_at DESC);
-- 1 L84
CREATE INDEX idx_activities_task_id ON activities(task_id);
```

#### `notifications` — Business alerts distinct from chat event inbox

```sql
-- 1 L85
CREATE TABLE notifications (
 id varchar(80) PRIMARY KEY, company_id varchar(80) NOT NULL REFERENCES companies(id), user_id varchar(80) NOT NULL REFERENCES users(id),
 task_id text NOT NULL DEFAULT '', title text NOT NULL, body text NOT NULL DEFAULT '', kind text NOT NULL,
 read boolean NOT NULL DEFAULT false, created_at text NOT NULL
);
-- 1 L90
CREATE INDEX idx_notifications_company_user ON notifications(company_id,user_id,created_at DESC);
-- 2 L14
ALTER TABLE notifications ADD COLUMN expense_id text NOT NULL DEFAULT '';
```

#### `sessions` — Hashed login, user epoch and expiration checks

```sql
-- 1 L91
CREATE TABLE sessions (
 token_hash varchar(64) PRIMARY KEY, user_id varchar(80) NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL
);
-- 1 L94
CREATE INDEX idx_sessions_user_id ON sessions(user_id);
-- 1 L95
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);
-- 50 L6
ALTER TABLE sessions ADD COLUMN session_epoch bigint NOT NULL DEFAULT 1 CHECK (session_epoch > 0);
```

#### `expenses` — Reviewed expense draft destination

```sql
-- 2 L39
CREATE TABLE expenses (
 id varchar(80) PRIMARY KEY, company_id varchar(80) NOT NULL REFERENCES companies(id), code text NOT NULL,
 department_id varchar(80) NOT NULL, category_id varchar(80) NOT NULL,
 title text NOT NULL CHECK (length(trim(title)) > 0), description text NOT NULL DEFAULT '',
 vendor text NOT NULL CHECK (length(trim(vendor)) > 0), invoice_number text NOT NULL DEFAULT '',
 vendor_key text NOT NULL DEFAULT '', invoice_key text NOT NULL DEFAULT '',
 expense_date text NOT NULL CHECK (expense_date <> ''),
 amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
 currency text NOT NULL CHECK (currency IN ('INR','USD','EUR','GBP','AED','SGD','AUD','CAD')),
 project_id text NOT NULL DEFAULT '', task_id text NOT NULL DEFAULT '', created_by varchar(80) NOT NULL,
 status text NOT NULL CHECK (status IN ('draft','submitted','approved','rejected','paid','void')),
 receipt_exception_reason text NOT NULL DEFAULT '', submitted_at text NOT NULL DEFAULT '',
 reviewed_by text NOT NULL DEFAULT '', reviewed_at text NOT NULL DEFAULT '', review_note text NOT NULL DEFAULT '',
 budget_override_reason text NOT NULL DEFAULT '', paid_by text NOT NULL DEFAULT '', paid_at text NOT NULL DEFAULT '',
 paid_date text NOT NULL DEFAULT '', payment_method text NOT NULL DEFAULT '', payment_reference text NOT NULL DEFAULT '',
 created_at text NOT NULL, updated_at text NOT NULL, version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 CONSTRAINT expense_company_code UNIQUE (company_id,code), UNIQUE (company_id,id),
 FOREIGN KEY (company_id,department_id) REFERENCES departments(company_id,id),
 FOREIGN KEY (company_id,category_id) REFERENCES expense_categories(company_id,id),
 FOREIGN KEY (company_id,created_by) REFERENCES memberships(company_id,user_id),
 CHECK (reviewed_by = '' OR reviewed_by <> created_by),
 CHECK (paid_by = '' OR paid_by <> created_by),
 CHECK (status NOT IN ('submitted','approved','rejected','paid') OR submitted_at <> ''),
 CHECK (status NOT IN ('approved','rejected','paid') OR (reviewed_by <> '' AND reviewed_at <> '')),
 CHECK (payment_method IN ('','bank_transfer','upi','card','cash','other')),
 CHECK (status <> 'paid' OR (paid_by <> '' AND paid_at <> '' AND paid_date >= expense_date AND payment_method <> '' AND length(trim(payment_reference)) > 0))
);
-- 2 L66
CREATE UNIQUE INDEX expense_company_vendor_invoice ON expenses(company_id,vendor_key,invoice_key)
 WHERE invoice_key <> '' AND status <> 'void';
-- 2 L68
CREATE INDEX idx_expenses_company_department_date_status ON expenses(company_id,department_id,expense_date,status);
-- 2 L69
CREATE INDEX idx_expenses_company_creator ON expenses(company_id,created_by);
-- 2 L70
CREATE INDEX idx_expenses_company_category ON expenses(company_id,category_id);
```

#### `expense_receipts` — Independent finance evidence

```sql
-- 2 L72
CREATE TABLE expense_receipts (
 id varchar(80) PRIMARY KEY, company_id varchar(80) NOT NULL, expense_id varchar(80) NOT NULL,
 file_name text NOT NULL, mime_type text NOT NULL,
 size bigint NOT NULL CHECK (size > 0 AND size <= 10485760),
 uploaded_by varchar(80) NOT NULL, created_at text NOT NULL, data bytea NOT NULL,
 FOREIGN KEY (company_id,expense_id) REFERENCES expenses(company_id,id),
 FOREIGN KEY (company_id,uploaded_by) REFERENCES memberships(company_id,user_id)
);
-- 2 L80
CREATE INDEX idx_expense_receipts_company_expense ON expense_receipts(company_id,expense_id);
```

#### `finance_events` — Expense lifecycle audit

```sql
-- 2 L82
CREATE TABLE finance_events (
 id varchar(80) PRIMARY KEY, company_id varchar(80) NOT NULL REFERENCES companies(id),
 department_id text NOT NULL DEFAULT '', entity_type text NOT NULL CHECK (entity_type IN ('category','budget','expense')),
 entity_id varchar(80) NOT NULL, user_id text NOT NULL DEFAULT '', action text NOT NULL, detail text NOT NULL DEFAULT '', created_at text NOT NULL
);
-- 2 L87
CREATE INDEX idx_finance_events_company_entity_created ON finance_events(company_id,entity_type,entity_id,created_at DESC);
-- 2 L88
CREATE INDEX idx_finance_events_company_department_created ON finance_events(company_id,department_id,created_at DESC);
```

#### `conversations` — Kind, creator, publication policy, archive, pair and ordering counters

```sql
-- 3 L2
CREATE TABLE conversations (
 id text PRIMARY KEY, company_id text NOT NULL REFERENCES companies(id),
 title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK (kind IN ('dm','group','channel')),
 public boolean NOT NULL DEFAULT false,
 pair_key text NOT NULL DEFAULT '',
 forwarding text NOT NULL DEFAULT 'deny' CHECK (forwarding IN ('deny','selected')),
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 next_sequence bigint NOT NULL DEFAULT 0 CHECK (next_sequence >= 0),
 next_event bigint NOT NULL DEFAULT 0 CHECK (next_event >= 0),
 archived boolean NOT NULL DEFAULT false,
 created_by text NOT NULL, created_at text NOT NULL,
 UNIQUE(company_id,id),
 FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,user_id),
 CHECK ((kind = 'dm' AND pair_key <> '' AND NOT public) OR (kind <> 'dm' AND pair_key = '')),
 CHECK (NOT public OR kind = 'channel')
);
-- 3 L19
CREATE UNIQUE INDEX conversation_dm_pair ON conversations(company_id,pair_key) WHERE pair_key <> '';
-- 3 L20
CREATE INDEX conversation_company_order ON conversations(company_id,created_at,id);
```

#### `conversation_members` — Role, history floor, epoch and read high water mark

```sql
-- 3 L21
CREATE TABLE conversation_members (
 company_id text NOT NULL, conversation_id text NOT NULL, user_id text NOT NULL,
 role text NOT NULL CHECK(role IN ('owner','moderator','member','viewer')),
 active boolean NOT NULL, history_from_sequence bigint NOT NULL CHECK(history_from_sequence > 0),
 read_sequence bigint NOT NULL DEFAULT 0 CHECK(read_sequence >= 0),
 epoch bigint NOT NULL DEFAULT 1 CHECK(epoch > 0),
 PRIMARY KEY(company_id,conversation_id,user_id),
 FOREIGN KEY(company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id)
);
-- 3 L31
CREATE INDEX conversation_member_lookup ON conversation_members(company_id,user_id,active,conversation_id);
```

#### `conversation_intervals` — Join windows and private call history

```sql
-- 3 L32
CREATE TABLE conversation_intervals (
 id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL, user_id text NOT NULL,
 from_sequence bigint NOT NULL CHECK(from_sequence > 0), through_sequence bigint,
 joined_at text NOT NULL, left_at text NOT NULL DEFAULT '',
 FOREIGN KEY(company_id,conversation_id,user_id) REFERENCES conversation_members(company_id,conversation_id,user_id),
 CHECK(through_sequence IS NULL OR through_sequence >= from_sequence - 1)
);
```

#### `messages` — Ordered body, client deduplication and revision head

```sql
-- 4 L1
CREATE TABLE messages (
 id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL,
 sender_id text NOT NULL, client_message_id text NOT NULL CHECK(length(client_message_id) BETWEEN 1 AND 100),
 request_hash text NOT NULL, body text NOT NULL CHECK(length(body) <= 10000), reply_to_id text NOT NULL DEFAULT '',
 sequence bigint NOT NULL CHECK(sequence > 0), revision bigint NOT NULL CHECK(revision > 0),
 removed boolean NOT NULL DEFAULT false, created_at text NOT NULL, updated_at text NOT NULL,
 UNIQUE(company_id,conversation_id,id), UNIQUE(company_id,conversation_id,sequence),
 UNIQUE(company_id,conversation_id,sender_id,client_message_id),
 FOREIGN KEY(company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY(company_id,sender_id) REFERENCES memberships(company_id,user_id)
);
-- 7 L15
CREATE INDEX communication_message_search ON messages USING gin(to_tsvector('simple',body)) WHERE NOT removed;
-- 8 L11
ALTER TABLE messages ADD COLUMN media_ids jsonb NOT NULL DEFAULT '[]';
-- 17 L10
ALTER TABLE messages ADD COLUMN mention_ids jsonb NOT NULL DEFAULT '[]', ADD COLUMN mention_all boolean NOT NULL DEFAULT false;
-- 22 L2
ALTER TABLE messages ADD COLUMN content_purged boolean NOT NULL DEFAULT false;
-- 22 L3
CREATE INDEX communication_message_retention ON messages(created_at) WHERE NOT content_purged;
```

#### `message_revisions` — Immutable revision history until retention purge

```sql
-- 4 L12
CREATE TABLE message_revisions (
 company_id text NOT NULL, conversation_id text NOT NULL, message_id text NOT NULL,
 revision bigint NOT NULL CHECK(revision > 0), body text NOT NULL, removed boolean NOT NULL DEFAULT false,
 created_at text NOT NULL, PRIMARY KEY(message_id,revision),
 FOREIGN KEY(company_id,conversation_id,message_id) REFERENCES messages(company_id,conversation_id,id)
);
```

#### `communication_events` — Per-conversation durable event order

```sql
-- 4 L18
CREATE TABLE communication_events (
 id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL,
 sequence bigint NOT NULL CHECK(sequence > 0), kind text NOT NULL, message_id text NOT NULL DEFAULT '',
 message_sequence bigint NOT NULL DEFAULT 0, created_at text NOT NULL,
 UNIQUE(conversation_id,sequence), UNIQUE(company_id,conversation_id,id),
 FOREIGN KEY(company_id,conversation_id) REFERENCES conversations(company_id,id)
);
-- 52 L1
ALTER TABLE communication_events ADD COLUMN audience_captured boolean NOT NULL DEFAULT false;
-- 66 L1
ALTER TABLE communication_events ADD COLUMN call_id varchar(80) NOT NULL DEFAULT '';
-- 66 L2
CREATE INDEX communication_events_call_id_idx ON communication_events(call_id) WHERE call_id <> '';
```

#### `communication_outboxes` — Delivery claim and retry lease

```sql
-- 4 L25
CREATE TABLE communication_outboxes (
 event_id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL,
 lease_token text NOT NULL DEFAULT '', lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
 delivered boolean NOT NULL DEFAULT false,
 FOREIGN KEY(company_id,conversation_id,event_id) REFERENCES communication_events(company_id,conversation_id,id)
);
-- 4 L31
CREATE INDEX communication_pending_outbox ON communication_outboxes(delivered,lease_until);
```

#### `communication_inboxes` — Per-recipient read bit and entitlement snapshot

```sql
-- 4 L32
CREATE TABLE communication_inboxes (
 event_id text NOT NULL, user_id text NOT NULL, company_id text NOT NULL, conversation_id text NOT NULL,
 read boolean NOT NULL DEFAULT false, PRIMARY KEY(event_id,user_id),
 FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY(company_id,conversation_id,event_id) REFERENCES communication_events(company_id,conversation_id,id)
);
-- 52 L10
ALTER TABLE communication_inboxes ADD COLUMN membership_epoch bigint NOT NULL DEFAULT 1 CHECK (membership_epoch>0);
-- 52 L11
ALTER TABLE communication_inboxes ADD COLUMN recipient_epoch bigint NOT NULL DEFAULT 0 CHECK (recipient_epoch>=0);
```

#### `communication_actions` — Anchor/action to primary task claim

```sql
-- 6 L1
CREATE TABLE communication_actions (
 company_id text NOT NULL, anchor_message_id text NOT NULL, action_id text NOT NULL,
 conversation_id text NOT NULL, task_id text NOT NULL, created_by text NOT NULL, created_at text NOT NULL,
 PRIMARY KEY(company_id,anchor_message_id,action_id),
 FOREIGN KEY(company_id,conversation_id,anchor_message_id) REFERENCES messages(company_id,conversation_id,id),
 FOREIGN KEY(company_id,task_id) REFERENCES tasks(company_id,id),
 FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,user_id)
);
```

#### `communication_retries` — Actor and operation idempotency

```sql
-- 6 L9
CREATE TABLE communication_retries (
 company_id text NOT NULL, actor_id text NOT NULL, operation text NOT NULL, retry_key text NOT NULL,
 request_hash text NOT NULL, task_id text NOT NULL,
 PRIMARY KEY(company_id,actor_id,operation,retry_key),
 FOREIGN KEY(company_id,task_id) REFERENCES tasks(company_id,id),
 FOREIGN KEY(company_id,actor_id) REFERENCES memberships(company_id,user_id)
);
```

#### `communication_work_sources` — Exact source revisions linked to tasks

```sql
-- 6 L16
CREATE TABLE communication_work_sources (
 company_id text NOT NULL, conversation_id text NOT NULL, task_id text NOT NULL, message_id text NOT NULL,
 revision bigint NOT NULL, PRIMARY KEY(task_id,message_id),
 FOREIGN KEY(company_id,task_id) REFERENCES tasks(company_id,id),
 FOREIGN KEY(company_id,conversation_id,message_id) REFERENCES messages(company_id,conversation_id,id),
 FOREIGN KEY(message_id,revision) REFERENCES message_revisions(message_id,revision)
);
```

#### `communication_bookmarks` — Private saves and reminder instants

```sql
-- 7 L1
CREATE TABLE communication_bookmarks (
 company_id text NOT NULL, user_id text NOT NULL, message_id text NOT NULL, conversation_id text NOT NULL,
 remind_at text NOT NULL DEFAULT '', created_at text NOT NULL,
 PRIMARY KEY(company_id,user_id,message_id),
 FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY(company_id,conversation_id,message_id) REFERENCES messages(company_id,conversation_id,id)
);
```

#### `communication_reactions` — Emoji membership by message and user

```sql
-- 7 L8
CREATE TABLE communication_reactions (
 company_id text NOT NULL, conversation_id text NOT NULL, message_id text NOT NULL, user_id text NOT NULL,
 emoji text NOT NULL CHECK(emoji IN ('👍','👎','❤️','🎉','✅','👀','❓')),
 PRIMARY KEY(company_id,message_id,user_id,emoji),
 FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY(company_id,conversation_id,message_id) REFERENCES messages(company_id,conversation_id,id)
);
```

#### `communication_media` — Quarantine, binding and expiry of external bytes

```sql
-- 8 L1
CREATE TABLE communication_media (
 id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL, user_id text NOT NULL,
 message_id text NOT NULL DEFAULT '', history_sequence bigint NOT NULL CHECK(history_sequence > 0),
 file_name text NOT NULL, size bigint NOT NULL CHECK(size BETWEEN 1 AND 26214400), sha256 text NOT NULL,
 mime_type text NOT NULL DEFAULT '', state text NOT NULL CHECK(state IN ('reserved','uploaded','clean','rejected','purged')),
 created_at text NOT NULL, expires_at text NOT NULL,
 FOREIGN KEY(company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id)
);
-- 8 L10
CREATE INDEX communication_media_quota ON communication_media(company_id,user_id,state);
-- 19 L1
ALTER TABLE communication_media ADD COLUMN client_upload_id text NOT NULL DEFAULT '', ADD COLUMN request_hash text NOT NULL DEFAULT '';
-- 19 L2
CREATE UNIQUE INDEX media_upload_retry ON communication_media(company_id,user_id,client_upload_id) WHERE client_upload_id<>'';
```

#### `communication_devices` — Session-bound registration, native provider routing

```sql
-- 9 L1
CREATE TABLE communication_devices (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), session_hash text NOT NULL,
 platform text NOT NULL CHECK(platform IN ('android','ios','web')), name text NOT NULL,
 push_provider text NOT NULL DEFAULT '' CHECK(push_provider IN ('','fcm','apns')), push_token text NOT NULL DEFAULT '',
 active boolean NOT NULL DEFAULT true, created_at text NOT NULL, last_seen_at text NOT NULL
);
-- 9 L7
CREATE INDEX communication_device_session ON communication_devices(session_hash,active);
```

#### `communication_preferences` — Company-device quiet hours and mentions filter

```sql
-- 9 L8
CREATE TABLE communication_preferences (
 company_id text NOT NULL REFERENCES companies(id), device_id text NOT NULL REFERENCES communication_devices(id),
 muted boolean NOT NULL DEFAULT false, mentions_only boolean NOT NULL DEFAULT false,
 timezone text NOT NULL, quiet_start text NOT NULL DEFAULT '', quiet_end text NOT NULL DEFAULT '',
 PRIMARY KEY(company_id,device_id)
);
```

#### `communication_calls` — Call intent, room and lifecycle

```sql
-- 10 L1
CREATE TABLE communication_calls (
 id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL, created_by text NOT NULL,
 retry_key text NOT NULL, kind text NOT NULL CHECK(kind IN ('audio','video')), room text NOT NULL UNIQUE,
 state text NOT NULL CHECK(state IN ('active','ended')), version bigint NOT NULL DEFAULT 1,
 created_at text NOT NULL, ended_at text NOT NULL DEFAULT '',
 UNIQUE(company_id,created_by,retry_key), UNIQUE(company_id,id),
 FOREIGN KEY(company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,user_id)
);
-- 23 L3
ALTER TABLE communication_calls DROP CONSTRAINT communication_calls_state_check;
-- 23 L4
ALTER TABLE communication_calls ADD CONSTRAINT communication_calls_state_check CHECK(state IN ('active','ended','missed'));
-- 66 L9
CREATE INDEX communication_calls_incoming_idx ON communication_calls(company_id, created_at DESC) WHERE state = 'active';
```

#### `communication_call_grants` — Device join authorization and signalling upgrade evidence

```sql
-- 10 L10
CREATE TABLE communication_call_grants (
 id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL, call_id text NOT NULL,
 user_id text NOT NULL, device_id text NOT NULL REFERENCES communication_devices(id), session_hash text NOT NULL,
 identity text NOT NULL, member_epoch bigint NOT NULL, active boolean NOT NULL DEFAULT true, expires_at timestamptz NOT NULL,
 FOREIGN KEY(company_id,call_id) REFERENCES communication_calls(company_id,id),
 FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id)
);
-- 10 L17
CREATE INDEX communication_call_grant_lookup ON communication_call_grants(call_id,active);
-- 22 L1
ALTER TABLE communication_call_grants ADD COLUMN checked_at timestamptz NOT NULL DEFAULT '1970-01-01 00:00:00+00';
-- 23 L1
ALTER TABLE communication_call_grants ADD COLUMN joined_at timestamptz;
-- 23 L2
CREATE INDEX call_answered_scope ON communication_call_grants(call_id,user_id,joined_at) WHERE joined_at IS NOT NULL;
```

#### `communication_records` — Structured item anchored at revision

```sql
-- 12 L1
CREATE TABLE communication_records (
 id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL, anchor_message_id text NOT NULL,
 source_revision bigint NOT NULL, kind text NOT NULL CHECK(kind IN ('ack','poll','event','decision')),
 title text NOT NULL, body text NOT NULL, options jsonb NOT NULL DEFAULT '[]',
 created_by text NOT NULL, reviewer_id text NOT NULL DEFAULT '', revision bigint NOT NULL DEFAULT 1,
 state text NOT NULL CHECK(state IN ('open','confirmed','rejected','closed')), due_at text NOT NULL DEFAULT '', created_at text NOT NULL,
 UNIQUE(company_id,id), FOREIGN KEY(company_id,conversation_id,anchor_message_id) REFERENCES messages(company_id,conversation_id,id),
 FOREIGN KEY(anchor_message_id,source_revision) REFERENCES message_revisions(message_id,revision),
 FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,user_id),
 CHECK(kind<>'decision' OR (reviewer_id<>'' AND reviewer_id<>created_by))
);
-- 14 L1
ALTER TABLE communication_records ADD COLUMN retry_key text NOT NULL DEFAULT '';
-- 14 L2
ALTER TABLE communication_records ADD COLUMN request_hash text NOT NULL DEFAULT '';
-- 14 L3
CREATE UNIQUE INDEX record_retry ON communication_records(company_id,created_by,retry_key) WHERE retry_key<>'';
```

#### `communication_recipients` — Fixed revision audience and response

```sql
-- 12 L12
CREATE TABLE communication_recipients (
 record_id text NOT NULL, revision bigint NOT NULL, user_id text NOT NULL, company_id text NOT NULL,
 conversation_id text NOT NULL, response text NOT NULL DEFAULT '', responded_at text NOT NULL DEFAULT '',
 PRIMARY KEY(record_id,revision,user_id), FOREIGN KEY(company_id,record_id) REFERENCES communication_records(company_id,id),
 FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id)
);
```

#### `communication_requests` — Published intake and triage state

```sql
-- 13 L1
CREATE TABLE communication_requests (
 id text PRIMARY KEY, company_id text NOT NULL REFERENCES companies(id), conversation_id text NOT NULL,
 anchor_message_id text NOT NULL, source_revision bigint NOT NULL, created_by text NOT NULL,
 retry_key text NOT NULL, request_hash text NOT NULL, department_id text NOT NULL,
 title text NOT NULL, summary text NOT NULL, state text NOT NULL CHECK(state IN ('open','assigned','resolved','cancelled')),
 version bigint NOT NULL DEFAULT 1, task_id text NOT NULL DEFAULT '', created_at text NOT NULL, updated_at text NOT NULL,
 UNIQUE(company_id,created_by,retry_key),
 FOREIGN KEY(company_id,department_id) REFERENCES departments(company_id,id),
 FOREIGN KEY(company_id,conversation_id,anchor_message_id) REFERENCES messages(company_id,conversation_id,id),
 FOREIGN KEY(anchor_message_id,source_revision) REFERENCES message_revisions(message_id,revision),
 FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,user_id)
);
```

#### `communication_record_revisions` — Snapshots and revision reasons

```sql
-- 14 L4
CREATE TABLE communication_record_revisions (
 record_id text NOT NULL, revision bigint NOT NULL, company_id text NOT NULL,
 title text NOT NULL, body text NOT NULL, options jsonb NOT NULL, due_at text NOT NULL, reason text NOT NULL, created_at text NOT NULL,
 PRIMARY KEY(record_id,revision), FOREIGN KEY(company_id,record_id) REFERENCES communication_records(company_id,id)
);
```

#### `communication_call_jobs` — Leased room deletion and participant eviction

```sql
-- 15 L1
CREATE TABLE communication_call_jobs (
 call_id text NOT NULL, operation text NOT NULL CHECK(operation IN ('DeleteRoom','RemoveParticipant')), identity text NOT NULL DEFAULT '',
 company_id text NOT NULL, room text NOT NULL, attempts integer NOT NULL DEFAULT 0, lease_until timestamptz,
 lease_token text NOT NULL DEFAULT '', done boolean NOT NULL DEFAULT false,
 PRIMARY KEY(call_id,operation,identity), FOREIGN KEY(company_id,call_id) REFERENCES communication_calls(company_id,id)
);
```

#### `communication_expense_links` — Selected source to expense lineage

```sql
-- 16 L1
CREATE TABLE communication_expense_links (
 company_id text NOT NULL, conversation_id text NOT NULL, anchor_message_id text NOT NULL, expense_id text NOT NULL, created_by text NOT NULL, source_revision bigint NOT NULL,
 PRIMARY KEY(company_id,anchor_message_id), FOREIGN KEY(company_id,conversation_id,anchor_message_id) REFERENCES messages(company_id,conversation_id,id),
 FOREIGN KEY(company_id,expense_id) REFERENCES expenses(company_id,id), FOREIGN KEY(anchor_message_id,source_revision) REFERENCES message_revisions(message_id,revision),
 FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,user_id)
);
```

#### `communication_expense_retries` — Retry identity for expense conversion

```sql
-- 16 L7
CREATE TABLE communication_expense_retries (
 company_id text NOT NULL, actor_id text NOT NULL, retry_key text NOT NULL, request_hash text NOT NULL, expense_id text NOT NULL,
 PRIMARY KEY(company_id,actor_id,retry_key), FOREIGN KEY(company_id,expense_id) REFERENCES expenses(company_id,id), FOREIGN KEY(company_id,actor_id) REFERENCES memberships(company_id,user_id)
);
```

#### `communication_blocks` — Actor and blocked peer within company

```sql
-- 17 L1
CREATE TABLE communication_blocks (
 company_id text NOT NULL, user_id text NOT NULL, blocked_user_id text NOT NULL,
 PRIMARY KEY(company_id,user_id,blocked_user_id), CHECK(user_id<>blocked_user_id),
 FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id), FOREIGN KEY(company_id,blocked_user_id) REFERENCES memberships(company_id,user_id)
);
```

#### `communication_pins` — Shared message pins

```sql
-- 17 L6
CREATE TABLE communication_pins (
 company_id text NOT NULL, conversation_id text NOT NULL, message_id text NOT NULL, created_by text NOT NULL, created_at text NOT NULL,
 PRIMARY KEY(company_id,message_id), FOREIGN KEY(company_id,conversation_id,message_id) REFERENCES messages(company_id,conversation_id,id), FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,user_id)
);
```

#### `communication_bundles` — Anchor and split declaration identity

```sql
-- 18 L1
CREATE TABLE communication_bundles (
 id text PRIMARY KEY, company_id text NOT NULL, actor_id text NOT NULL, retry_key text NOT NULL, request_hash text NOT NULL,
 conversation_id text NOT NULL, anchor_message_id text NOT NULL, source_revision bigint NOT NULL, created_at text NOT NULL,
 UNIQUE(company_id,actor_id,retry_key), UNIQUE(company_id,id),
 FOREIGN KEY(company_id,conversation_id,anchor_message_id) REFERENCES messages(company_id,conversation_id,id), FOREIGN KEY(anchor_message_id,source_revision) REFERENCES message_revisions(message_id,revision), FOREIGN KEY(company_id,actor_id) REFERENCES memberships(company_id,user_id)
);
```

#### `communication_bundle_actions` — Named actions available for task creation

```sql
-- 18 L7
CREATE TABLE communication_bundle_actions (
 id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL, anchor_message_id text NOT NULL, bundle_id text NOT NULL, title text NOT NULL, position integer NOT NULL,
 UNIQUE(bundle_id,position), FOREIGN KEY(company_id,bundle_id) REFERENCES communication_bundles(company_id,id), FOREIGN KEY(company_id,conversation_id,anchor_message_id) REFERENCES messages(company_id,conversation_id,id)
);
```

#### `user_mfas` — Login second factor

```sql
-- 20 L1
CREATE TABLE user_mfas (
 user_id text PRIMARY KEY REFERENCES users(id), secret_cipher bytea NOT NULL, enabled boolean NOT NULL DEFAULT false,
 last_counter bigint NOT NULL DEFAULT -1, created_at text NOT NULL
);
```

#### `mfa_recoveries` — Recovery credential lifecycle

```sql
-- 20 L5
CREATE TABLE mfa_recoveries (user_id text NOT NULL REFERENCES users(id),code_hash text NOT NULL,used boolean NOT NULL DEFAULT false,PRIMARY KEY(user_id,code_hash));
```

#### `communication_pushes` — Per-event device intent and retry

```sql
-- 21 L1
CREATE TABLE communication_pushes (
 event_id text NOT NULL REFERENCES communication_events(id), device_id text NOT NULL REFERENCES communication_devices(id), company_id text NOT NULL,
 user_id text NOT NULL, attempts integer NOT NULL DEFAULT 0, done boolean NOT NULL DEFAULT false, lease_until timestamptz,lease_token text NOT NULL DEFAULT '',
 PRIMARY KEY(event_id,device_id), FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id)
);
-- 21 L6
CREATE INDEX communication_push_pending ON communication_pushes(lease_until) WHERE NOT done;
```

#### `communication_export_audits` — Selection hash, actor and purpose

```sql
-- 24 L1
CREATE TABLE communication_export_audits (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 actor_id varchar(80) NOT NULL,
 purpose text NOT NULL,
 selection_hash text NOT NULL,
 created_at text NOT NULL,
 FOREIGN KEY(company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY(company_id,actor_id) REFERENCES memberships(company_id,user_id)
);
-- 24 L12
CREATE INDEX private_export_audit_scope ON communication_export_audits(company_id,conversation_id,created_at);
```

#### `attention_items` — Work attention projected from authorized sources

```sql
-- 26 L1
CREATE TABLE attention_items (
 id text PRIMARY KEY, company_id text NOT NULL, recipient_id text NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('task','expense','record','intake','bookmark')),
 source_id text NOT NULL, source_revision bigint NOT NULL DEFAULT 0, record_revision bigint NOT NULL DEFAULT 0,
 occurrence_key text NOT NULL, kind text NOT NULL CHECK(kind IN ('task_review','expense_review','decision','intake_triage','deadline','saved_reminder','blocker','update')),
 conversation_id text NOT NULL DEFAULT '', anchor_message_id text NOT NULL DEFAULT '', message_sequence bigint NOT NULL DEFAULT 0, recipient_epoch bigint NOT NULL DEFAULT 0,
 state text NOT NULL CHECK(state IN ('open','resolved','routed','superseded')), version bigint NOT NULL DEFAULT 1,
 snoozed_until timestamptz, due_at timestamptz, routed_to_id text NOT NULL DEFAULT '', resolved_by text NOT NULL DEFAULT '', resolved_at timestamptz,
 resolution_reason text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT attention_obligation UNIQUE(company_id,recipient_id,source_kind,source_id,occurrence_key,kind)
);
-- 26 L12
CREATE INDEX attention_recipient_page ON attention_items(company_id,recipient_id,created_at DESC,id DESC);
-- 36 L1
ALTER TABLE attention_items DROP CONSTRAINT attention_items_source_kind_check;
-- 36 L2
ALTER TABLE attention_items ADD CONSTRAINT attention_items_source_kind_check CHECK(source_kind IN ('task','expense','record','intake','bookmark','report_export'));
-- 36 L3
ALTER TABLE attention_items DROP CONSTRAINT attention_items_kind_check;
-- 36 L4
ALTER TABLE attention_items ADD CONSTRAINT attention_items_kind_check CHECK(kind IN ('task_review','expense_review','decision','intake_triage','deadline','saved_reminder','blocker','update','report_ready'));
-- 45 L1
ALTER TABLE attention_items DROP CONSTRAINT attention_items_source_kind_check;
-- 45 L2
ALTER TABLE attention_items ADD CONSTRAINT attention_items_source_kind_check CHECK(source_kind IN ('task','expense','record','intake','bookmark','report_export','finance_extraction','finance_duplicate','finance_reconciliation'));
-- 45 L3
ALTER TABLE attention_items DROP CONSTRAINT attention_items_kind_check;
-- 45 L4
ALTER TABLE attention_items ADD CONSTRAINT attention_items_kind_check CHECK(kind IN ('task_review','expense_review','decision','intake_triage','deadline','saved_reminder','blocker','update','report_ready','receipt_review','duplicate_review','reconciliation_review'));
-- 45 L5
ALTER TABLE attention_items ADD CONSTRAINT attention_finance_source_pair CHECK(
 (source_kind='finance_extraction' AND kind='receipt_review') OR (source_kind='finance_duplicate' AND kind='duplicate_review') OR (source_kind='finance_reconciliation' AND kind='reconciliation_review') OR
 (source_kind NOT IN ('finance_extraction','finance_duplicate','finance_reconciliation') AND kind NOT IN ('receipt_review','duplicate_review','reconciliation_review'))
);
-- 49 L3
ALTER TABLE attention_items ADD COLUMN goal_preference_version bigint NOT NULL DEFAULT 0,ADD COLUMN goal_period_start timestamptz,ADD COLUMN goal_period_end timestamptz,ADD COLUMN goal_timezone text NOT NULL DEFAULT '';
-- 49 L4
ALTER TABLE attention_items DROP CONSTRAINT attention_items_source_kind_check;
-- 49 L5
ALTER TABLE attention_items ADD CONSTRAINT attention_items_source_kind_check CHECK(source_kind IN ('task','expense','record','intake','bookmark','report_export','finance_extraction','finance_duplicate','finance_reconciliation','goal'));
-- 49 L6
ALTER TABLE attention_items ADD CONSTRAINT attention_goal_source_pair CHECK(source_kind<>'goal' OR kind='update');
-- 51 L1
ALTER TABLE attention_items ADD COLUMN membership_epoch bigint NOT NULL DEFAULT 1 CHECK (membership_epoch > 0);
```

#### `attention_retries` — Transition idempotency

```sql
-- 26 L13
CREATE TABLE attention_retries (company_id text NOT NULL,actor_id text NOT NULL,operation text NOT NULL,retry_key text NOT NULL,request_hash text NOT NULL,item_id text NOT NULL,result_item_id text NOT NULL,result_version bigint NOT NULL,created_at timestamptz NOT NULL,PRIMARY KEY(company_id,actor_id,operation,retry_key));
```

#### `attention_preferences` — Work delivery schedule

```sql
-- 26 L14
CREATE TABLE attention_preferences (company_id text NOT NULL,user_id text NOT NULL,version bigint NOT NULL,working_hours_enabled boolean NOT NULL DEFAULT false,working_days jsonb NOT NULL DEFAULT '[]',working_start text NOT NULL DEFAULT '',working_end text NOT NULL DEFAULT '',quiet_start text NOT NULL DEFAULT '',quiet_end text NOT NULL DEFAULT '',escalation_enabled boolean NOT NULL DEFAULT false,escalation_after_minutes integer NOT NULL DEFAULT 0,escalation_user_id text NOT NULL DEFAULT '',PRIMARY KEY(company_id,user_id));
```

#### `attention_reminders` — Reminder state

```sql
-- 26 L15
CREATE TABLE attention_reminders(id text PRIMARY KEY,company_id text NOT NULL,item_id text NOT NULL,recipient_id text NOT NULL,stage text NOT NULL,window_key text NOT NULL,available_at timestamptz NOT NULL,lease_token text NOT NULL DEFAULT '',lease_until timestamptz,attempts integer NOT NULL DEFAULT 0,delivered_at timestamptz,cancelled_at timestamptz,CONSTRAINT attention_reminder_window UNIQUE(company_id,item_id,recipient_id,stage,window_key));
-- 26 L16
CREATE INDEX attention_reminder_due ON attention_reminders(available_at) WHERE delivered_at IS NULL AND cancelled_at IS NULL;
```

#### `attention_deliveries` — Work delivery ledger

```sql
-- 27 L1
CREATE TABLE attention_deliveries(id text PRIMARY KEY,company_id text NOT NULL,item_id text NOT NULL,recipient_id text NOT NULL,stage text NOT NULL,created_at timestamptz NOT NULL);
-- 27 L2
CREATE INDEX attention_delivery_recipient ON attention_deliveries(company_id,item_id,recipient_id);
-- 59 L8
CREATE INDEX attention_delivery_push_recent ON attention_deliveries(created_at,item_id);
```

#### `communication_audiences` — Precommit eligibility by event and user epochs

```sql
-- 52 L2
CREATE TABLE communication_audiences (
 event_id varchar(80) NOT NULL REFERENCES communication_events(id),

 user_id varchar(80) NOT NULL,
 membership_epoch bigint NOT NULL CHECK (membership_epoch>0),
 recipient_epoch bigint NOT NULL CHECK (recipient_epoch>=0),
 PRIMARY KEY(event_id,user_id)
);
```

#### `intelligence_jobs` — Opted-in selected-source processing

```sql
-- 57 L1
CREATE TABLE intelligence_jobs (
 id text PRIMARY KEY,
 company_id text NOT NULL REFERENCES companies(id), actor_id text NOT NULL REFERENCES users(id),
 operation text NOT NULL CHECK(operation IN ('transcript','summary','action_draft','report_explanation')),
 retry_key text NOT NULL, originating_session_ref text NOT NULL,
 captured_user_epoch bigint NOT NULL CHECK(captured_user_epoch>0), captured_company_authority_epoch bigint NOT NULL CHECK(captured_company_authority_epoch>0),
 client_intent_hash text NOT NULL, effective_request_hash text NOT NULL, source_set_hash text NOT NULL, opt_in_version text NOT NULL,
 provider jsonb NOT NULL, selection jsonb NOT NULL,
 state text NOT NULL CHECK(state IN ('queued','running','retry_wait','ready','failed','cancelled','invalidated','expired')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3), next_attempt_at timestamptz NOT NULL,
 lease_token text NOT NULL DEFAULT '', lease_until timestamptz NOT NULL,
 cancellation_version bigint NOT NULL DEFAULT 0, reason_code text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 result_hash text NOT NULL DEFAULT '', result_json text NOT NULL DEFAULT '' CHECK(octet_length(result_json)<=65536),
 UNIQUE(company_id,actor_id,operation,retry_key)
);
-- 57 L17
CREATE INDEX intelligence_jobs_pending ON intelligence_jobs(state,next_attempt_at,created_at);
-- 57 L18
CREATE INDEX intelligence_jobs_owner ON intelligence_jobs(company_id,actor_id,id);
-- 57 L19
CREATE INDEX intelligence_jobs_expiry ON intelligence_jobs(expires_at);
```

#### `intelligence_sources` — Selection lineage and validity

```sql
-- 57 L20
CREATE TABLE intelligence_sources (
 job_id text NOT NULL REFERENCES intelligence_jobs(id) ON DELETE CASCADE, source_key text NOT NULL,
 company_id text NOT NULL REFERENCES companies(id), kind text NOT NULL, source_id text NOT NULL, binding jsonb NOT NULL,
 PRIMARY KEY(job_id,source_key)
);
-- 57 L25
CREATE INDEX intelligence_source_reverse ON intelligence_sources(company_id,kind,source_id);
```

#### `intelligence_publications` — Assisted publication identity

```sql
-- 57 L26
CREATE TABLE intelligence_publications (
 id text PRIMARY KEY, job_id text NOT NULL REFERENCES intelligence_jobs(id), company_id text NOT NULL REFERENCES companies(id), actor_id text NOT NULL,
 result_hash text NOT NULL, destination_kind text NOT NULL, canonical_result_id text NOT NULL,
 canonical_operation text NOT NULL, retry_key text NOT NULL, reviewed_payload_hash text NOT NULL, manifest jsonb NOT NULL
);
-- 57 L31
CREATE INDEX intelligence_publications_job ON intelligence_publications(job_id);
-- 58 L1
ALTER TABLE intelligence_publications ADD COLUMN outcome text NOT NULL DEFAULT 'created' CHECK(outcome IN ('created','existing'));
```

#### `attention_pushes` — Separate work attention push attempts

```sql
-- 59 L1
CREATE TABLE attention_pushes (
 item_id text NOT NULL REFERENCES attention_items(id), device_id text NOT NULL REFERENCES communication_devices(id), event_id text NOT NULL, company_id text NOT NULL,
 user_id text NOT NULL, attempts integer NOT NULL DEFAULT 0, done boolean NOT NULL DEFAULT false, lease_until timestamptz, lease_token text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(item_id,device_id), FOREIGN KEY(company_id,user_id) REFERENCES memberships(company_id,user_id)
);
-- 59 L7
CREATE INDEX attention_push_pending ON attention_pushes(lease_until) WHERE NOT done;
```

#### `communication_call_declines` — Per-user invitation dismissal

```sql
-- 66 L4
CREATE TABLE communication_call_declines (
 call_id varchar(80) NOT NULL REFERENCES communication_calls(id) ON DELETE CASCADE,
 user_id varchar(80) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY (call_id, user_id)
);
```

<a id="s18"></a>

## 18. Real-time event registry

**19 durable kinds and 3 WebSocket envelopes.** These counts separate event semantics from delivery. Every durable row contains id, sequence, kind, messageId and createdAt in its public projection. Internal fields include company, conversation, optional call ID, visibility sequence and audience capture state. The shared producer writes inside the mutation transaction. Independent readers see committed rows. [Event model and writer](backend/platform/communication_outbox.go#L10), [visibility](backend/platform/communication_sync.go#L79).

| Wire envelope | Data | Effect |
|---|---|---|
| ready | conversationId, eventSequence | Current head on connect. Both clients can request catch-up. |
| changed | conversationId, eventId, eventSequence, eventKind | Schedule HTTP replay and invalidate dependent work. No body or participant payload. |
| refetch_required | conversationId | Too many hints. Conceal stale state and fetch fresh scope. The server closes with policy status. |

| Persisted kind | Producers | Trigger | Association | Consumer or state change |
| --- | --- | --- | --- | --- |
| message_created | [messages.go:193](backend/platform/messages.go#L193) | A64 send | Message ID + sequence | Resolve new IDs, merge, advance visible read position |
| message_edited | [messages.go:227](backend/platform/messages.go#L227) | A66 author edit | Message ID + sequence | Fetch current root, invalidate dependent selections |
| message_removed | [messages.go:231](backend/platform/messages.go#L231) | A66 tombstone | Message ID + sequence | Discard removed source and stale dependent UI |
| content_expired | [communication_retention.go:61](backend/platform/communication_retention.go#L61) | Retention purge | Message ID + sequence | Treat as removal |
| reaction_changed | [communication_daily.go:158](backend/platform/communication_daily.go#L158) | A23 change reaction | Message ID + sequence | History skips full reconcile, thread endpoint holds reactions |
| pins_changed | [communication_controls.go:92](backend/platform/communication_controls.go#L92) | A17 pin state | Message ID + sequence | Reconcile, pins refreshed through tools |
| record_created | [communication_structured.go:155](backend/platform/communication_structured.go#L155) | A45 new structured item | Anchor + sequence | Work scope invalidation and records refresh |
| record_response | [communication_structured.go:235](backend/platform/communication_structured.go#L235) | A48 fixed recipient response | Anchor + sequence | Invalidate record and assistance reads |
| record_revised | [communication_record_revisions.go:125](backend/platform/communication_record_revisions.go#L125) | A46 revision | Anchor + sequence | Work scopes recognize this spelling, see C07 |
| work_actions_declared | [communication_bundles.go:88](backend/platform/communication_bundles.go#L88) | A52 split work | Anchor + sequence | Invalidate work source queries |
| work_linked | [communication_conversion.go:375](backend/platform/communication_conversion.go#L375) | A55 conversion | Anchor + sequence | Refresh linked work, skip body replacement |
| request_published | [communication_requests.go:163](backend/platform/communication_requests.go#L163) | A40 intake | Anchor + sequence | Refresh work scope and published intake |
| expense_linked | [communication_finance.go:191](backend/platform/communication_finance.go#L191) | A33 draft | Anchor + sequence | Reconcile and refresh visible work tools |
| selected_content_exported | [communication_exports.go:85](backend/platform/communication_exports.go#L85) | A49 first export | Room only | Generic reconciliation, audit stays private |
| membership_changed | [conversations.go:358](backend/platform/conversations.go#L358) · [communication_access.go:195](backend/platform/communication_access.go#L195) | Roster, departure or DM restoration | Room only | Rescope, refresh or close unauthorized window |
| policy_changed | [conversations.go:275](backend/platform/conversations.go#L275) | A60 patch | Room only | Invalidate stale policy, refetch |
| call_started | [communication_calls.go:81](backend/platform/communication_calls.go#L81) | A10 create | Internal call ID | Web call revision, native list and incoming poll |
| call_ended | [communication_calls.go:328](backend/platform/communication_calls.go#L328) · [incoming_calls.go:129](backend/platform/incoming_calls.go#L129) | A12 or DM decline | Room only | Web call revision and native history reload |
| call_missed | [call_jobs.go:168](backend/platform/call_jobs.go#L168) | Unanswered timeout | Room only | Native timeline, no explicit web call revision |

### Delivery semantics

[streamCommunication](backend/platform/communication_stream.go#L29) validates Origin and current session, starts at next_event and consumes no client commands. Each one-second tick reopens access, reads at most 51 rows, writes up to 50 hints with bounded five-second writes or requests refetch. No periodic app heartbeat or client event acknowledgement was found. Connection close cancels work. This is a database-polled WebSocket. No SSE, Redis fan-out or LiveKit chat data channel was identified.

[Web hook](frontend/src/communication/store.tsx#L263) deduplicates sequences per connection, dispatches `schach-work-event` with company, user and kind, and schedules HTTP sync. Consumers include [workspace](frontend/src/store.tsx#L352), [execution](frontend/src/data/execution.ts#L170), [work tools](frontend/src/communication/WorkflowTools.tsx#L143) and [assistance](frontend/src/components/IntelligencePanel.tsx#L189). [Native](mobile/src/NativeConversation.tsx#L409) builds a URL and supplies a bearer header on native platforms. Both use two-second socket retry and 15-second polling. [Scope maps](frontend/src/data/readScopes.ts#L55) and [native equivalents](mobile/src/readScopes.ts#L59) translate work hints.

A65 returns a snapshot eventsCursor with the initial page. A67 drains in sequence order, 100 at a time. Cursor tuples bind company, user, conversation, epoch, policy version, position and kind. Invalid encoding is rejected, stale scope returns 409. Base64 is framing, not authorization. [Shared history](shared/communication/history.ts#L113) supports older servers without a snapshot, coalesces changes by ID and revision, prioritizes removal, resolves changed messages via thread requests and reconciles on unknown kinds. Its ignore list includes legacy names such as message_read and poll_voted without corresponding current producers. Read and save do not themselves append durable chat events.

The same SQL log can be read from multiple app instances. Global push ordering, shared media and multi-instance gateway behavior remain unproven. Inbox and push deliveries are independently leased. Message_mention and incoming_audio_call/incoming_video_call are derived delivery categories, not extra durable event kinds. SDK onConnected, onDisconnected and onError, native AppState, visibilitychange, notification responses and token rotation are client callbacks, excluded from the protocol count.

<a id="s19"></a>

## 19. Authentication and permissions

The browser obtains an HttpOnly SameSite=Lax cookie under /api, with Secure controlled by server mode. The native login adapter captures the existing sign-in result and returns the session with a token. The client stores credentials in SecureStore and sends Authorization on API and native socket requests. Login includes per-address and address/email throttles and MFA paths. Authentication uses a hashed session lookup, user suspension and current session epoch. [auth.go:68–184](backend/platform/auth.go#L68) · [devices:35,191](backend/platform/communication_devices.go#L35) · [client:73–95,289](mobile/src/client.ts#L73).

| Actor | Read | Send and call | Administration |
|---|---|---|---|
| Nonmember or inactive company member | No company scope | No | No |
| Company leader outside private room | No implicit private history | No | Separate business controls only |
| Company viewer | Eligible room/history | No | Conversation role overridden |
| Room viewer | Authorized window | No | No |
| Member | Authorized window | If unblocked and unarchived | Own messages and private saves |
| Moderator | Same | Same | Roster within limits, archive, manage removal and pin under post checks, end calls |
| Owner | Same | Same | Also ownership transfer, publication policy and audited authorized export |
| Public implicit participant | Company-visible history | Defaults to member unless company viewer | No automatic manager rights or initial ring eligibility |

[A15–A24 and A57–A67](#s16) are enforced server-side. Post and Manage are different predicates. Owner and moderator do not acquire every business right. Departure closes history windows and may require ownership handover. Device revocation locks and rechecks session binding, clears capability and invalidates that login across companies. Company revocation separately retires conversation and delivery access. [Access checks](backend/platform/communication_access.go#L159), [device revoke](backend/platform/communication_devices.go#L248), [capability revocation](backend/platform/permission_revocation.go#L65).

<a id="s20"></a>

## 20. Security assessment

**Observed controls.** API responses use no-store and nosniff. Unsafe requests and preflight check Origin and cross-site metadata. A missing Origin can be legitimate for native fetch. The WebSocket handler performs its own allowed-origin check before the library upgrade. It rejects a token query on chat. The provider gateway separately accepts a short-lived signed SDK credential and revalidates the associated session, grant, room and device. [HTTP](backend/platform/server.go#L365), [socket](backend/platform/communication_stream.go#L13), [provider gateway](backend/platform/communication_calls.go#L232).

Message content is rendered as React text. No chat HTML interpreter was identified. Strict JSON fields, bounded upload, file signature/extension matching, quarantine, ClamAV, isolated file paths and preview restrictions limit exposure. The SPA and preview responses carry different CSPs. The implementation can read bodies to search, convert, export and retain them. No end-to-end chat encryption or application-managed encrypted file volume was established. Production HTTPS is required by startup checks. Actual certificates, disk encryption, TURN security and query-string redaction are unverified. [SPA](backend/cmd/server/main.go#L251), [media](backend/platform/communication_media.go#L316), [deployment conditions](backend/cmd/server/main.go#L51).

**Defensive review boundaries.** No intrusive testing, employee-content access, probing of unrelated hosts or secret inspection took place. General message abuse limits beyond typed validation and mention-all throttling were not identified in the handlers. The absence of proof about external safeguards is not a finding that an exploit exists. Review transport logs, access revocation during active transfers and user expectations when a public membership is removed. See [risk register](#s33).

<a id="s21"></a>

## 21. Notification architecture

1. captureCommunicationAudience records the company access and conversation recipient epochs at mutation time. RunCommunicationOutbox claims up to 100 jobs, checks current active members, suspended users, eligibility and matching epochs, and inserts unique user/event inbox rows. Application call starts exclude creator, nonposters and implicit readers. A general sender exclusion is absent from the ordinary message fan-out loop. [outbox:80–209](backend/platform/communication_outbox.go#L80).
2. A31 returns up to 100 newest eligible events. Mentions are projected per person. Web ChatMentions filters to mentions and refreshes every 15 seconds. Native Workspace reads the event list and AttentionInbox acknowledges individual events through A30. A24 and A84 are independent. Structured responses, intake and reminders can create separate attention items. [Web mentions](frontend/src/components/ChatMentions.tsx#L28), [native](mobile/src/AttentionInbox.tsx#L552), [attention producers](backend/platform/attention_producers.go#L102).
3. Device registration uses a session-bound ID. Supplying neither provider field preserves an existing push binding. Explicit paired empty values can clear it. Native registers platform tokens when permission and runtime allow, watches rotation and handles current and cold-start responses. A29 supports device/company mute, mentions-only, IANA zone and quiet boundaries. There is no room ID on the preference. Attention working hours are separate. [devices:44–174](backend/platform/communication_devices.go#L44), [Workspace:519–783](mobile/src/Workspace.tsx#L519).
4. RunCommunicationPush materializes unread device intents, collapses duplicates with mention precedence, rechecks current grant/visibility, applies quiet and relevance rules, and uses bounded delivery. Quiet suppression finishes a job. An eligible incoming call has its own expiry. Failures can retry after 30 seconds up to five attempts. A gone registration is retired conditionally. FCM and APNs receive fixed category text and IDs, with no private body. [worker](backend/platform/communication_notifications.go#L72), [collapse](backend/platform/communication_notifications.go#L300), [payload](backend/platform/push_providers.go#L96).
5. Native resolves company and conversation or attention source again before routing. A call hint opens context. It cannot authorize entry or answer a call by itself. The foreground handler suppresses duplicate notification banners for calls. No background OS-native call acceptance bridge, browser Push API registration, dedicated desktop alert daemon, chat email digest or continuous in-app ringtone loop was identified. [notificationTarget](mobile/src/notificationTarget.ts), [IncomingCall](mobile/src/IncomingCall.tsx#L71).

| State | Web | Native |
|---|---|---|
| Open | Selected socket, unread/mention refresh and call list | Socket, foreground poll, modal/vibration when eligible |
| Hidden or minimized | Visibility gates selected refresh. No service-worker chat push consumer identified. | AppState privacy gates. OS delivery depends on registration and permission. |
| Closed | Next session retrieves authorized state | Provider alert and cold-start response path where supported. Actual locked-state delivery unverified. |
| Offline | HTTP catch-up after reconnect | Same principle. Provider acceptance cannot establish display or read. |

<a id="s22"></a>

## 22. File and media management

**Pick → hash → reserve → upload → scan → bind.** [MediaComposer:67–178](frontend/src/communication/MediaComposer.tsx#L67) uses file selection or getUserMedia and MediaRecorder, preferring MP4 audio then WebM. [Native Media:90–248](mobile/src/Media.tsx#L90) uses device pickers and Expo audio with an M4A voice note. Both hash a complete file, retain attempt identifiers and advance staged upload feedback. A retry can reuse completed stages. No chunk protocol, durable background upload queue, universal byte-progress guarantee or automatic transcoder was found.

| Stage | Operation and invariant |
|---|---|
| A35 reserved | Safe filename, positive bounded size, SHA-256, optional client upload ID, content hash and scoped quota checks. Nonpurged bytes include rejected reservations. PostgreSQL serializes quota accounting. |
| A36 uploaded | Bounded binary body, owner, hash, size and sniffed media type. FileMediaStore uses a private key under MEDIA_ROOT, temporary quarantine file, sync and rename. Database commit and disk rename are distinct. |
| A37 clean or rejected | Scanner works outside the initial transaction. The handler rechecks access and identity before changing state. Unconfigured scanner returns 503. Scan failure can reject the item. |
| A64 attached | Unique clean owned unbound assets acquire message ID, history sequence and longer expiry. Clients send a descriptive body and render supported media inline. |
| A38/A39 serving | Current scope, unexpired asset, visible parent or eligible unbound owner. Preview requires a bound supported media type. Inline bytes use sandbox CSP, nosniff and ServeContent for seeking. Download uses attachment disposition. No presigned public URL. |
| Cleanup | Deletion or expiry can deny access before disk reclamation. Worker deletes expired bytes and records purged state. Native download/share uses disposable files. Browser preview cleanup and URL revocation depend on component lifetimes. |

[Storage](backend/platform/media_storage.go#L49) · [upload and scan](backend/platform/communication_media.go#L125) · [eligibility](backend/platform/communication_media.go#L102) · [cleanup](backend/platform/media_jobs.go#L9) · [native download](mobile/src/Media.tsx#L41).

Supported filename/signature combinations cover PDF, PNG, JPEG, WebP, TXT/CSV, WebM, MP4, M4A, WAV, OGG and MP3. Recording classification includes voice-note filename heuristics. Playback depends on codec support. Defaults are 25 MiB per upload, 500 MiB per user and 25 GiB per company. The original PostgreSQL CHECK caps size at 26,214,400 bytes even though server option validation permits higher values. No configured object-storage implementation or conference recordings discovered. [Base types](backend/platform/collaboration.go#L185), [media classifier](backend/platform/communication_media.go#L51), [SQL](backend/migrations/8_communication_media.up.sql#L1), [options](backend/platform/server.go#L168).

<a id="s23"></a>

## 23. Cross-module integrations

| Integration | Contract and impact of changing Connect |
|---|---|
| People, directory, company and department | Bootstrap supplies scoped people. Peer names come from current directory projection. Company switches must clear scoped drafts, pending calls, unread views and selections. Onboarding distinguishes private invitations. [people_onboarding.go:41](backend/platform/people_onboarding.go#L41) |
| Tasks, projects, work reports | A51–56 select exact source revisions, split 2–20 declared actions or claim a primary action. Up to 50 sources and ten selected evidence files. Preview and create enforce policy and work authorization. The target has its own audience. A50 summarizes published work. Project membership does not automatically subscribe to a chat. [conversion](backend/platform/communication_conversion.go#L83), [work access](backend/platform/communication_projection.go#L8) |
| Intake | A40–44 publish a reviewed title and summary into a department. Creator, leadership, viewers or applicable heads have read paths. Leadership and matching heads triage. Assignment uses task creation rights and can reuse the primary task. Resolution enforces accepted assigned work. [requests](backend/platform/communication_requests.go#L28) |
| Expenses | A32–34 preview, create a draft, optionally copy authorized evidence with a 10 MiB business cap, and filter links by expense visibility. No chat approval of payment. [finance](backend/platform/communication_finance.go#L52) |
| Decisions and calendar-like items | A45–48 fix recipients by revision. Acknowledgement, poll with 2–10 options, attending/maybe/declined RSVP and independent confirmed/rejected decision. A creator edit reopens the record and resets response rows for its next revision. No automatic video meeting or external calendar invite identified. [records](backend/platform/communication_structured.go#L38), [revision](backend/platform/communication_record_revisions.go#L97) |
| Goals | Goal evidence resolves actual source access and private audience boundaries. [goal_evidence.go:73](backend/platform/goal_evidence.go#L73) |
| Local assistance and search | A76–83 validate selected sources, opt-in, revision hashes, job access and publication basis. Message mutation can invalidate jobs. WorkspaceChat and ProjectChat are separate question paths. They are not DM transports. [sources](backend/platform/intelligence_sources.go), [publication](shared/intelligence/publication.ts#L49), [separate project path](backend/platform/project_chat.go) |
| Administration and offboarding | Role changes and exit affect sessions, grants, inbox epochs, ownership transfer and history. No independent employee HRMS sync or general announcement integration found. [revocation](backend/platform/permission_revocation.go#L154) |
| Export | A49 requires posting owner, selected policy, purpose and independent-copy confirmation. Copies exclude original media bytes and revision history. Deterministic audit reuse needs a retry key with matching revisions. [export](backend/platform/communication_exports.go#L20) |

A redesign must preserve independent business rights, stable room/message IDs, anchor and action identity, approved publication boundaries, client retry semantics, cursor versions and grant fencing. Treat similarly named project chat and assistance modules as adjacent integrations.

<a id="s24"></a>

## 24. Platform compatibility

Source comparison. Desktop means the same website or browser-installed shell. No independent Electron, Tauri or native desktop application was identified. Native columns refer to a capable build. Expo Go intentionally avoids native calls and provider registration.

| Capability | Web | Desktop | Android | iOS |
|---|---|---|---|---|
| DM, groups, channels | Yes | Browser | Yes | Yes |
| Login | HttpOnly cookie | Browser | SecureStore bearer | SecureStore bearer |
| History and sync | DOM plus shared engine | Browser | Inverted list plus engine | Same native |
| Foreground events | Socket and polling | Browser | Socket, bearer and AppState | Same native |
| Reactions | 👍 action | Browser | 👍 add/remove | Same native |
| Mention views | Loaded history and mention inbox | Browser | Loaded history and event inbox | Same native |
| Search, reminders, pins | Tools | Browser | Sheets | Sheets |
| Export | Loaded nonremoved set | Browser | Reviewed selection and share | Same native |
| Voice capture | Secure browser MediaRecorder | Browser | Expo audio | Expo audio |
| Inline media | Browser playback | Browser | Native players | Native players |
| Calls | Expand panel | Browser | Header and picker | Header and picker |
| Incoming invitations | Active list only | Browser | Foreground modal, push path | Foreground modal, push path |
| Chat call history | Active list only | Browser | Timeline and redial | Timeline and redial |
| Screen share | Supported browser, video | Browser | Video, foreground only | View only |
| Camera and audio | SDK device controls | Browser | Facing, mic, speaker and earpiece | Same controls, native routing unverified |
| Background audio | Browser lifecycle | Browser | Generated foreground service | Declared audio mode |
| Push and deep link | In-app, no Web Push found | Browser | FCM and source authorization | APNs and source authorization |
| Offline | Production shell cache, memory drafts | Browser | Memory drafts, refetch | Same native |
| Work publication | Task, request and expense tools | Browser | Publication sheet | Same native |
| Linked expenses | Explicit query | Browser | No matching list caller located | Same native |

Evidence appears in [web calls](frontend/src/communication/Calls.tsx#L84), [native bridge gate](mobile/src/CallRuntime.tsx#L43), [native call controls](mobile/src/Calls.tsx#L267), [device lifecycle](mobile/src/Workspace.tsx#L519) and the per-route [caller register](#s16).

<a id="s25"></a>

## 25. Infrastructure and deployment

### Runtime choices and deployment

The running Docker demo publishes loopback and the supplied LAN IP on port 8080. It uses the Go-backed development path. The standard [Compose file](compose.yaml#L3) instead defines PostgreSQL 18, a one-shot migration service, app and ClamAV. The app depends on migration completion and database health. Its ordinary port binding is loopback-only. The named communication_media volume backs /app/media. ClamAV uses the service network on 3310. The production overlay enables secure cookies and separate report and finance storage. [Production overlay](compose.production.yaml#L5).

[Optional LiveKit overlay](deploy/compose.livekit.yaml#L1) keeps 7880 signalling internal. RTC ports are 7881 TCP and 7882 UDP. The template requests external IP advertisement. External HTTPS/WSS ingress must preserve the intended host, handle long-lived upgrades for chat and the call transport, and accommodate the file limit and timeout budgets. No managed TURN endpoint, load balancer, Redis cluster, webhook consumer or egress deployment was established. Operator Caddy guidance in [deployment notes](docs/deploy/SERVER_DEPLOYMENT.md) is not the live proxy configuration.

| Environment names | Purpose and evidence |
|---|---|
| ENVIRONMENT, DATABASE_URL, SEED_DEMO, SECURE_COOKIES, ALLOWED_ORIGINS, SESSION_HOURS, TRUSTED_PROXY_CIDRS | Database, origin, cookies, login lifetime and proxy trust. Production requires explicit HTTPS settings and persistent PostgreSQL. [main.go:47–150](backend/cmd/server/main.go#L47) |
| DISABLE_SCHEDULER | Automation scheduling. Communication workers start separately at main.go:192. |
| MEDIA_ROOT, CLAMAV_ADDRESS, MFA_ENCRYPTION_KEY | File store, scanner and MFA configuration. [ConfigureCommunication](backend/platform/communication_runtime.go#L13) |
| COMMUNICATION_MEDIA_LIMIT_BYTES, COMMUNICATION_USER_QUOTA_BYTES, COMMUNICATION_COMPANY_QUOTA_BYTES | Positive byte limits. Server initialization also enforces relative quotas. |
| COMMUNICATION_MEDIA_RETENTION_DAYS, COMMUNICATION_UNUSED_UPLOAD_HOURS, COMMUNICATION_MESSAGE_RETENTION_DAYS | Positive cleanup windows. Setting a host variable alone does not ensure a container receives it. |
| LIVEKIT_INTERNAL_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET | Private provider endpoint and signing pair. Missing configuration gates call creation and grants. |
| FCM_SERVICE_ACCOUNT_FILE, APNS_AUTH_KEY_FILE, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, APNS_SANDBOX | Operator-supplied credentials and APNs environment. No values inspected. [Providers](backend/platform/push_providers.go#L38) |
| VITE_API_URL, VITE_DATA_MODE | Browser base and standalone demo selection. [Vite](frontend/vite.config.ts), [socket URL](frontend/src/communication/api.ts#L10) |
| EXPO_PUBLIC_SERVER_URL, EXPO_PUBLIC_EXPO_GO_SERVER_PIN, GOOGLE_SERVICES_JSON | Native endpoint, Expo Go pin and build-time Android provider file. [Server config](mobile/src/serverConfig.ts), [app config](mobile/app.config.ts#L14) |
| COMPOSE_FILES, BACKUP_DIR, HEALTH_URL, HEALTH_WAIT | Overlay selection, backup location and release gates. [Deployment](scripts/deploy.sh#L53) |

[deploy.sh:169–258](scripts/deploy.sh#L169) archives and lists a PostgreSQL dump, builds/starts services, checks migrations and HTTP health, and limits automatic rollback when migrations change. It does not establish matching media recovery. Operator recovery requires a consistent media set, database and secret restoration, isolated validation and disabled provider side effects. RPO/RTO in [operations:48](docs/COMMUNICATION_OPERATIONS.md#L48) are objectives. No restore was attempted.

Request metrics include status, bytes, elapsed time, query duration and rows. Worker failures log by step. Database ping health does not cover ClamAV, LiveKit, TURN, workers, delivery backlog or push. No usable per-user or call capacity, CPU reservation, redundant media volume or multi-node failover was established. App gateway, single SQL writer, filesystem and provider are availability dependencies.

<a id="s26"></a>

## 26. End-to-end workflows

The 23 traces below follow actual implementation branches. Read them with [A01–A84](#s16) and the [event registry](#s18). Client means web or native unless narrowed. Worker is an in-process background loop. SQL denotes the corresponding database adapter. Arrows express logical request order and omit routine returns. Media arrows denote a negotiated path, not observed delivery. Diagram 10 shows managed addition and implicit public access because there is no general self-join. There is no separate meeting scheduler to diagram.

### 1. Open Connect

Source path · A58, A59, A65, A63

```mermaid
sequenceDiagram
    Client->>Go:GET company bootstrap and conversations
    Go->>SQL:Scope company and visible roster
    Go->>Client:Conversation page
    Client->>Go:Select room and request metadata plus messages
    Go->>Client:Newest page and event cursor
    Client->>Go:Open stream for selected conversation
    Go->>Client:ready
```

### 2. Start direct conversation

Source path · A57

```mermaid
sequenceDiagram
    Client->>Go:POST dm and peer ID
    Go->>SQL:Confirm active pair and block state
    Go->>SQL:Reuse pair or insert conversation and initial intervals
    Go->>Client:Stable ID
```

### 3. Send message

Source path · A64

```mermaid
sequenceDiagram
    Client->>Go:POST frozen payload with client ID
    Go->>SQL:Lock scope and check duplicate hash
    Go->>SQL:New send writes message revision audience and outbox
    SQL->>Go:Commit
    Go->>Client:Projected message
```

### 4. Recipient receives

Source path · A63, A67, A19

```mermaid
sequenceDiagram
    Go->>SQL:Next stream tick reads authorized events
    Go->>Recipient:changed metadata
    Recipient->>Go:GET sync with events cursor
    Go->>Recipient:Ordered changes
    Recipient->>Go:Fetch changed source or reconcile
    Go->>Recipient:Authorized rows
```

### 5. Read message

Source path · A24, A16

```mermaid
sequenceDiagram
    Recipient->>Go:POST read after visible bottom
    Go->>SQL:Advance member sequence if newer
    Go->>Recipient:OK
    Recipient->>Go:Refresh unread summaries
```

### 6. Send attachment

Source path · A35–39, A64

```mermaid
sequenceDiagram
    Client->>Go:Reserve filename size and hash
    Go->>SQL:Quota and retry checks
    Client->>Go:POST bytes under reservation
    Go->>Store:Write quarantine object
    Client->>Go:Finalize
    Go->>Scanner:Scan stored bytes
    Scanner->>Go:Clean verdict on success
    Go->>SQL:Recheck and mark clean
    Client->>Go:Send with media IDs
    Go->>SQL:Bind message and expiry
```

### 7. Create group

Source path · A57

```mermaid
sequenceDiagram
    Client->>Go:POST group title and selected people
    Go->>SQL:Validate current participants
    Go->>SQL:Insert group owner members and intervals
    Go->>Client:ID
```

### 8. Send group message

Source path · A64

```mermaid
sequenceDiagram
    Client->>Go:Send body and selected mentions
    Go->>SQL:Check access mention targets and manager throttle
    Go->>SQL:Commit ordered row and eligible audience
    Worker->>SQL:Derive personal inbox rows
```

### 9. Create channel

Source path · A57

```mermaid
sequenceDiagram
    Client->>Go:POST channel title public flag and people
    Go->>SQL:Validate kind and participants
    Go->>SQL:Create channel plus explicit roster
    Go->>Client:ID
```

### 10. Access a channel

Source path · A58, A61, A24

```mermaid
sequenceDiagram
    Manager->>Go:For private access add member with version
    Go->>SQL:Open new interval at next message
    Recipient->>Go:List authorized channels
    Go->>Recipient:Public and explicit channels
    Recipient->>Go:Open and advance read marker
    Go->>SQL:Create missing public member on read
```

### 11. Post in channel

Source path · A64

```mermaid
sequenceDiagram
    Client->>Go:POST channel message
    Go->>SQL:Check implicit or explicit role plus archive
    Go->>SQL:Append shared message and event
    Go->>Recipient:Selected socket gets hint on next tick
```

### 12. Initiate voice call

Source path · A10, A26, A11

```mermaid
sequenceDiagram
    Client->>Go:POST audio and retry key
    Go->>SQL:Create active call and call_started
    Client->>Go:Use registered device for token
    Go->>SQL:Issue fresh grant
    Go->>Client:Short lived token and proxy URL
    Client->>Go:SDK signalling upgrade
    Go->>LiveKit:Forward authorized rtc
    LiveKit->>Client:WebRTC audio path after negotiation
```

### 13. Accept invitation

Source path · A08, A11, A14

```mermaid
sequenceDiagram
    Recipient->>Go:Native incoming poll
    Go->>Recipient:Eligible invitation
    Recipient->>OS:Request media permission on answer
    Recipient->>Go:Obtain device grant and signal
    Go->>LiveKit:Proxy join
    LiveKit->>Go:Upgrade response
    Go->>SQL:Stamp joined_at after recheck
    Recipient->>LiveKit:Publish and subscribe media
```

### 14. Decline or miss

Source path · A13, call_jobs.go:128

```mermaid
sequenceDiagram
    Recipient->>Go:Decline while eligible
    Go->>SQL:Record decline and end only a DM
    Worker->>SQL:Separately find active unanswered calls after window
    Worker->>SQL:Mark eligible timeouts missed and queue cleanup
```

### 15. Initiate video

Source path · A10, A11

```mermaid
sequenceDiagram
    Client->>OS:Native asks for mic and camera
    Client->>Go:Create video call and request token
    Go->>SQL:Current device and room grant
    Go->>Client:Allow video and screen sources
    Client->>Go:Start provider signalling
    Go->>LiveKit:Authorized upgrade
```

### 16. Join conference

Source path · A09, A11, A14

```mermaid
sequenceDiagram
    Recipient->>Go:Select active room and request device token
    Go->>SQL:Check current post access
    Recipient->>Go:Connect using room grant
    Go->>LiveKit:Proxy signalling
    Recipient->>LiveKit:Publish authorized tracks
    LiveKit->>Client:Remote tracks and participant updates
```

### 17. Share screen

Source path · Calls.tsx web 199, native 267

```mermaid
sequenceDiagram
    Client->>OS:Browser or Android capture consent
    OS->>Client:Capture on approval
    Client->>LiveKit:Publish screen track in video room
    LiveKit->>Recipient:Subscribed track for stage
```

### 18. Network interruption

Source path · store.tsx:300, NativeConversation.tsx:409

```mermaid
sequenceDiagram
    Client->>Client:Chat socket closes and retry scheduled
    Client->>Client:SDK applies its own room reconnect policy
    Client->>Client:Terminal disconnect clears local call
```

### 19. Reconnect

Source path · A63, A67, A14

```mermaid
sequenceDiagram
    Client->>Go:Reopen chat stream
    Go->>SQL:Revalidate access
    Go->>Client:ready
    Client->>Go:Replay cursor or reload authorized page
    Client->>Go:Separate room reconnect needs valid signalling grant
```

### 20. End call globally

Source path · A12

```mermaid
sequenceDiagram
    Client->>Go:End with expected version
    Go->>SQL:End revoke enqueue and emit call_ended
    Worker->>SQL:Claim cleanup
    Worker->>LiveKit:DeleteRoom
    Worker->>SQL:Complete job or back off
```

### 21. Deliver notification

Source path · A31, A30

```mermaid
sequenceDiagram
    Go->>SQL:Commit event audience and outbox
    Worker->>SQL:Recheck and insert inbox rows
    Worker->>SQL:Claim unread device intent and filter
    Worker->>Provider:Eligible fixed copy and routing IDs
    Provider->>OS:Delivery attempt
    Recipient->>Go:On open resolve current access then acknowledge
```

### 22. Offline user returns

Source path · A65, A67

```mermaid
sequenceDiagram
    Client->>Go:Restore session and metadata
    Go->>Client:Current authorized scope
    Client->>Go:Drain retained cursor or reload latest
    Go->>Client:Ordered visible window
    Client->>Client:Deduplicate and offer retry for retained attempt
```

### 23. Multiple devices

Source path · A24, A26, A63

```mermaid
sequenceDiagram
    DeviceA->>Go:Send with its own client ID
    Go->>SQL:Commit one ordered message
    Go->>DeviceB:Hint on subscribed socket
    DeviceB->>Go:Fetch and advance shared read position
    DeviceA->>Go:Refresh current attention state
```

<a id="s27"></a>

## 27. Architecture and sequence diagrams

### 1. System · §§4–5

```mermaid
flowchart LR
    Web & Native --> GoAPI
    GoAPI --> SQL & Files
    Worker --> SQL & Push
    GoAPI --> Gateway --> LiveKit
    Web & Native -->|WebRTC| LiveKit
```

### 2. Frontend · §14

```mermaid
flowchart LR
    App --> ConnectView
    WorkspaceProvider --> ConnectList --> NativeConversation
    ConnectView & NativeConversation --> SharedHistory & SharedDrafts
    ConnectView --> Composer & WorkflowTools & Calls
    NativeConversation --> NativeComposer & ChatControls & PublicationSheet
    WorkspaceProvider --> ActiveCall & IncomingCall
```

### 3. Go platform · §15

```mermaid
flowchart LR
    Standalone & Encore --> Server
    Server --> Routes
    Routes --> CommunicationTransaction & WorkAccess
    CommunicationTransaction --> ConversationScope --> GORM
    WorkAccess --> GORM
    GORM --> Database
    StartBackgroundWorkers --> CommunicationWorker --> Database
```

### 4. Entity relationships · §17

Edges collapse repeated foreign keys between the same two relations. Crow’s feet denote the referencing side schematically. See §17 for exact optionality and uniqueness.

```mermaid
erDiagram
    companies ||..o{ conversations : references
    memberships ||..o{ conversations : references
    conversations ||..o{ conversation_members : references
    memberships ||..o{ conversation_members : references
    conversation_members ||..o{ conversation_intervals : references
    conversations ||..o{ messages : references
    memberships ||..o{ messages : references
    messages ||..o{ message_revisions : references
    conversations ||..o{ communication_events : references
    communication_events ||..o{ communication_outboxes : references
    memberships ||..o{ communication_inboxes : references
    communication_events ||..o{ communication_inboxes : references
    messages ||..o{ communication_actions : references
    tasks ||..o{ communication_actions : references
    memberships ||..o{ communication_actions : references
    tasks ||..o{ communication_retries : references
    memberships ||..o{ communication_retries : references
    tasks ||..o{ communication_work_sources : references
    messages ||..o{ communication_work_sources : references
    message_revisions ||..o{ communication_work_sources : references
    memberships ||..o{ communication_bookmarks : references
    messages ||..o{ communication_bookmarks : references
    memberships ||..o{ communication_reactions : references
    messages ||..o{ communication_reactions : references
    conversations ||..o{ communication_media : references
    memberships ||..o{ communication_media : references
    users ||..o{ communication_devices : references
    companies ||..o{ communication_preferences : references
    communication_devices ||..o{ communication_preferences : references
    conversations ||..o{ communication_calls : references
    memberships ||..o{ communication_calls : references
    communication_devices ||..o{ communication_call_grants : references
    communication_calls ||..o{ communication_call_grants : references
    memberships ||..o{ communication_call_grants : references
    messages ||..o{ communication_records : references
    message_revisions ||..o{ communication_records : references
    memberships ||..o{ communication_records : references
    communication_records ||..o{ communication_recipients : references
    memberships ||..o{ communication_recipients : references
    companies ||..o{ communication_requests : references
    departments ||..o{ communication_requests : references
    messages ||..o{ communication_requests : references
    message_revisions ||..o{ communication_requests : references
    memberships ||..o{ communication_requests : references
    communication_records ||..o{ communication_record_revisions : references
    communication_calls ||..o{ communication_call_jobs : references
    messages ||..o{ communication_expense_links : references
    expenses ||..o{ communication_expense_links : references
    message_revisions ||..o{ communication_expense_links : references
    memberships ||..o{ communication_expense_links : references
    expenses ||..o{ communication_expense_retries : references
    memberships ||..o{ communication_expense_retries : references
    memberships ||..o{ communication_blocks : references
    messages ||..o{ communication_pins : references
    memberships ||..o{ communication_pins : references
    messages ||..o{ communication_bundles : references
    message_revisions ||..o{ communication_bundles : references
    memberships ||..o{ communication_bundles : references
    communication_bundles ||..o{ communication_bundle_actions : references
    messages ||..o{ communication_bundle_actions : references
    communication_events ||..o{ communication_pushes : references
    communication_devices ||..o{ communication_pushes : references
    memberships ||..o{ communication_pushes : references
    conversations ||..o{ communication_export_audits : references
    memberships ||..o{ communication_export_audits : references
    communication_events ||..o{ communication_audiences : references
    communication_calls ||..o{ communication_call_declines : references
    users ||..o{ communication_call_declines : references
```

### 5. Message propagation · §§8 and 18

```mermaid
flowchart LR
    Composer --> SendHandler --> Transaction
    Transaction --> Message & Revision & Event & Audience & Outbox
    Event --> SyncResponse --> SharedHistory
    Outbox --> Worker --> Inbox
```

### 6. Event delivery · §18

```mermaid
flowchart LR
    SQL --> PerSocketPoll
    PerSocketPoll --> Changed & RefetchRequired
    Ready & Changed & RefetchRequired --> Scheduler
    Timer --> Scheduler
    Scheduler --> CursorReplay --> Merge
    Changed --> WorkScopeInvalidation
```

### 7. Voice call · §11

```mermaid
flowchart LR
    Caller --> CallRow --> RingAudience
    RingAudience --> IncomingPoll & PushIntent
    IncomingPoll --> Answer & Decline
    Answer --> DeviceGrant --> Gateway --> LiveKit
    Timeout --> MissedJob
    Decline --> DMEndOrPersonalDismissal
```

### 8. Video conference · §12

```mermaid
flowchart LR
    VideoGrant --> LiveKitRoom
    Microphone & Camera & SupportedDisplay --> Publish --> SFU
    SFU --> Subscriptions --> WebGrid & NativeStage
```

### 9. LiveKit boundaries · §13

```mermaid
flowchart LR
    SDK -->|signalling| Gateway
    Gateway -->|private rtc| LiveKit
    SDK -->|media| LiveKit
    Gateway -->|upgrade stamp| Grants
    Revocation --> JobQueue --> RoomService --> LiveKit
```

### 10. Notifications · §21

```mermaid
flowchart LR
    Audience --> Inbox
    Inbox --> WebMentions & NativeInbox & PushClaims
    PushClaims --> Eligibility --> FCM & APNs
    FCM & APNs --> NativeResponse --> Reauthorize
    WorkAttention --> AttentionPush
```

### 11. File pipeline · §22

```mermaid
flowchart LR
    Reserve --> Upload --> Quarantine
    Quarantine --> Scan
    Scan --> Clean & Rejected
    Clean --> MessageBinding --> ProtectedRead
    Expiry --> Cleanup --> Purged
```

### 12. Authorization · §§19–20

```mermaid
flowchart LR
    Cookie & Bearer --> Session --> ActiveMembership
    ActiveMembership --> PublicScope & ExplicitMember
    PublicScope & ExplicitMember --> RoleAndWindow
    RoleAndWindow --> Read & PostGate & ManageGate
    PostGate --> DeviceCheck --> CallGrant
```

### 13. Deployment intent · §25

```mermaid
flowchart LR
    Browser & Native --> TLSProxy --> App
    App --> Postgres & MediaVolume & ClamAV
    App -->|private signalling| LiveKit
    Clients -->|TCP 7881 or UDP 7882| LiveKit
    Migrate --> Postgres
```

### 14. Cross-module dependencies · §23

```mermaid
flowchart LR
    People --> Conversations --> Messages
    Messages --> SelectedPublication --> Tasks & ExpenseDraft & Intake
    Messages --> Records & Bookmarks
    Records & Bookmarks & Intake --> Attention
    Messages --> GoalEvidence & OptInAssistance
    Offboarding --> MembershipWindows & CallRevocation
```

<a id="s28"></a>

## 28. Performance and scalability

### Runtime verified · local demo, 15 December

A fresh headless Chromium context visited the supplied #connect URL and loopback. Requests were restricted to local reads. Both showed sign-in. No authenticated chat load time was measured. A 390 × 844 viewport probes responsive web only.

| Sample | LAN HTTP 192.168.1.9 | HTTP 127.0.0.1 |
|---|---:|---:|
| Shell | 200 | 200 |
| First desktop loadEventEnd | 7,430.8 ms | 86.6 ms |
| Subsequent narrow loadEventEnd | 161.2 ms | 105.2 ms |
| GET /api/health | 200 in 23 ms | 200 in 8 ms |
| GET /api/companies/c-schach/conversations without session | 401 in 6 ms | 401 in 5 ms |
| isSecureContext | false | true |
| getUserMedia, getDisplayMedia, crypto.subtle.digest, crypto.randomUUID | unavailable | functions present |

Each observation is one sample. Load order, warm-up, browser caches and host load were uncontrolled. These values cannot establish comparative network speed, instrumented time to usable chat, or a performance regression. Presence of a method cannot establish permission or hardware access. [Business attempt IDs](frontend/src/data/businessAttempts.ts#L20) have a fallback. [Browser media](frontend/src/communication/MediaComposer.tsx#L96) depends on the missing digest API.

One idle Docker observation was 0.42% CPU and 43.08 MiB of 15.42 GiB reported memory. Local container environment names included MEDIA_ROOT and ALLOWED_ORIGINS. DATABASE_URL, CLAMAV_ADDRESS, LiveKit endpoint/signing and FCM/APNs credential settings were absent. This is configuration evidence about one demo. No provider call, load generator, user inspection or volume scan was made.

### Source verified mechanisms and inferred costs

| Path | Work performed | Scaling implication to measure |
|---|---|---|
| [Conversation transaction](backend/platform/communication_access.go#L85) and [stream](backend/platform/communication_stream.go#L75) | Membership/user locks across the company and a conversation update lock even on scoped read paths. Stream checks every second, reads at most 51 changes, requests refetch above 50 and closes with 1008. Writes have a five-second deadline. | Cost scales with open subscriptions and company size even in quiet rooms. Slow socket writes can extend lock time. Profile waits and pool occupancy per company. |
| [Audience](backend/platform/communication_outbox.go#L188) and [outbox](backend/platform/communication_outbox.go#L114) | Enumerates members, resolves access per candidate and inserts eligible audience rows. Worker performs eligibility work again. | N+1 pattern and durable amplification. Sparse DMs in a large tenant also pay candidate checks. Measure queries, rows and outbox age by tenant size. |
| [Push](backend/platform/communication_notifications.go#L222) | Provider I/O inside transaction with bounded timeout | Slow provider can tie up connections. Test backlog drain and duplicate handling after uncertain commit. |
| [History](shared/communication/history.ts#L153) | 100-row refresh and replay. Incremental reconciliation may fetch a thread for each distinct changed message. Selected clients poll every 15 s in addition to hints. | Bursts, many tabs and fixed two-second retries amplify requests. Measure refresh after sleep and reconnection storms. |
| [Web list](frontend/src/communication/Connect.tsx#L789) vs [native](mobile/src/NativeConversation.tsx#L746) | Growing browser DOM vs inverted virtual list. Loaded message data remains in memory. | Compare render cost, media decoding, scroll drift and retained memory at 100, 2,000 and 10,000 rows. No measured leak. |
| [Search](backend/platform/communication_daily.go#L27) and [indexes](#s17) | PostgreSQL text search and GIN support differ from SQLite fallback. Composite access paths also filter on tenant, history window and sequence. | No EXPLAIN on representative data. Index usage and missing indexes remain unverified. |
| [Files](backend/platform/communication_media.go#L198) | Full buffers, conversions, hashing, handoff to storage and protected reads within access checks | Peak memory depends on concurrency. Disk growth depends on original sizes, retention and purge success. Measure bytes by state, cleanup lag and seek latency. |
| [RTC and ingress](#s13) | Per-grant verification, proxied signalling and separate publisher/subscriber media | Outbound media scales with subscribed tracks and bitrate. Measure provider CPU, relay share, packet loss, bandwidth and join success independently of Go. |

There is no defensible maximum user, call or meeting count from these observations. More app replicas still share SQL locks and require consistent media and routing. No provider utilization, authenticated percentiles, prolonged reconnect soak, simultaneous meeting benchmark or multi-node recovery result is available.

<a id="s29"></a>

## 29. Error handling

Source paths refer to [A01–84](#s16), [streams](#s18), [grants](#s13) and [media](#s22). Recovery observations below describe branches, without simulated outages.

| Situation | Existing handling | Remaining exposure |
|---|---|---|
| Offline or very slow | Composer retains retry state, reports errors, history reconciles snapshots. Pending operations disable duplicate submission. | No durable offline queue. Slow acknowledgements can look like failure. |
| Socket closes or backlog overflows | Polling, cursor replay, close handling and fresh fetch on scope changes | A hint carries no message body. No instantaneous guarantee for unselected rooms. |
| Backend or database down | HTTP/network error, failed transactions roll back, worker retries pending rows. Health checks SQL. | No offline authoritative cache. No failover proof. |
| Authentication expires, employee deactivated or scope changes | Request and stream checks, stale cursor rejection, session/device and call revocation paths (§19) | Provider removal is asynchronous. Copies already shared outside Workspace cannot be withdrawn. |
| Lost send response or duplicate | Stable client ID plus payload identity permits same retry. Changed content with same ID conflicts. | Losing the in-memory attempt can result in a new operation. No delivered-to-device receipt. |
| Failed upload, scan or interrupted download | Stage-specific retry, size/hash checks, server denies nonclean assets, expiry cleanup | No byte-range upload resume. Orphans after storage/SQL split failure remain a risk. |
| Missing room, archived room or deleted source | Missing or forbidden response, posting gate and tombstone. No normal room deletion flow identified. | Old routes and independent copies may outlive their source. |
| Removed private participant or public channel member | Interval closed and private reads gated. Public fallback still grants eligible company readers access. | Public removal cannot act as a private ban. |
| Missing camera/mic, blocked access | Native permission checks and SDK error UI. Browser controls depend on APIs and device permission. | No verified device hot-swap recovery. Insecure LAN fails capability checks (§28). |
| Provider unavailable, joining grant expired | Missing provider gates application flows. Signed gateway rejects invalid access. New token through A11, SDK disconnect/error handling. | No automatic provider failover or demonstrated transparent expired-grant recovery. |
| Simultaneous calls, busy device or multiple meetings | Native overlay only while idle, first eligible invitation, local active call and per-device grant replacement | No cross-device busy lock. Group decline is local to a recipient. |
| Refresh, tab close, background, crash or all peers leave | Local teardown, native privacy actions. Explicit End and unanswered sweeper remain distinct. | Answered rows can remain active. No provider last-leave event found. |
| Many tabs or devices | Session-bound device IDs, shared server history and high-water reads, fresh authorizations | Independent drafts, racing token requests and different attention refresh times. |
| Notification failure | Skip by policy, bounded retry or retire invalid token | Retry exhaustion, OS suppression and offline expiry do not imply an acknowledged inbox. |

<a id="s30"></a>

## 30. UI and UX assessment

This is a source-based usability review of [web and native screens](#s14), [participant controls](#s7) and [platform differences](#s24). The sign-in boundary was observed. Authenticated screenshots, screen-reader output and touch testing are unavailable.

| Surface | What a user encounters | Diagnosis |
|---|---|---|
| Navigation and organisation | Web conversation rail and selected panel, native tab into a dedicated route. Direct, group and channel types share filters. | Loaded-list filtering differs from server message search. Hidden older results may look absent. |
| Composer | Contextual reply, media progress, retries, mentions, inline previews and voice capture. Secondary options in dialogs or sheets. | Retry identity is strong while the view survives. Limited reaction visibility, no durable pending drafts. |
| Search and tools | Search, pinned/saved items and work actions occupy separate surfaces. | Thread cap and missing unpin path are different problems. The former needs an API contract, the latter a client control. |
| Calls | Website requires expanding a panel and finding an active call. Mobile shows call icons, a foreground prompt and a history timeline. | Invitation awareness differs. Leave and End have materially different effects. A connected label cannot certify audio quality. |
| Conference | Browser grid and SDK controls vs native main track, thumbnails and icon controls. | Screen publication varies by platform. Missing hardware, insecure origins and unavailable server providers require different guidance. |
| Attention | Mentions, unread count, chat event inbox and work acknowledgements are separate. | Reading a message need not clear every badge. There is no single delivery confirmation. |
| Feedback | Pending state, staged uploads, action errors, empty lists and retry paths. | Stale active calls, bounded attention results and export rejection can resemble broken controls. No dead button was confirmed through an authenticated UI. |
| Accessibility and responsive layout | Native accessibility labels and modal semantics, web standard controls, scroll anchoring and visibility checks. | Verify focus return, keyboard order, live announcements, text scaling, contrast, screen readers, safe areas and reduced motion on real clients. A narrow login viewport cannot establish these. |

User-visible differences are separated from infrastructure and policy limits in [§33](#s33). No interface was changed.

<a id="s31"></a>

## 31. Test coverage

### Test verified · safe subset

**253 unique top-level tests passed on their final runs.** Retries and nested Go subtests count once. Fixture passes do not constitute a successful provider or native session.

| Runner | Selection | Observed result | Boundary |
| --- | --- | --- | --- |
| Web Vitest 5.0.3 | 16 communication suites plus MessageTaskConversion | 66/67 at three workers. 67/67 on one worker, 38.01 s. | One initial 5,000 ms timeout in [MessageTaskConversion:9](frontend/src/components/MessageTaskConversion.test.tsx#L9) on preview/commit of the same 16:00 India commitment and exact source revision. Same timeout on rerun. Cause undetermined. |
| Web Vitest | DeviceSessions and InboxHistory | 6/6 | Mock services. 73 web tests total. |
| Mobile Vitest 5.0.5 | 17 suites then 7 more, marked below | 123/123 and 56/56 | 179 JavaScript tests with mocks. No native binary, OS permission or hardware verification. |
| Go in local demo container | [TestNativePushProviderDisplaysSafeCategories](backend/platform/push_providers_test.go#L23) | 1 passed including eight provider subtests | Fake FCM/APNs transport. No external delivery. Container source equivalence to HEAD unverified. |

Reproduction outline using already installed tooling in the respective package directories. The test register identifies the exact mobile files under N. DeviceSessions and InboxHistory form the second web batch.

```sh
# frontend
npx --no-install vitest run --maxWorkers=1 src/communication src/components/MessageTaskConversion.test.tsx
npx --no-install vitest run src/components/DeviceSessions.test.tsx src/pages/InboxHistory.test.tsx
# local demo
docker exec schach-local-demo go test -count=1 -run '^TestNativePushProviderDisplaysSafeCategories$' -v ./platform
```

### Coverage by layer

Client assertions cover drafts, history convergence, permissions UI, conversation routes, composer controls, mocked media and calls, task handoff, notification routing and device sessions. These support regression detection for the tested branches. They leave provider interoperability, NAT traversal, real device playback, background behavior and transaction isolation open.

The Go suites below include database-backed integration, access, retry, retention, WebSocket, load, call and lifecycle scenarios. Browser smoke scripts include connect_history_smoke, connect_ux_smoke and livekit-browser. They can create sessions, populate fixtures or start calls. No permission to migrate or mutate existing data was inferred. Historical evidence in [implementation notes](docs/COMMUNICATION_IMPLEMENTATION.md#L24), [interaction goals](docs/CONNECT_UX.md) and [operations](docs/COMMUNICATION_OPERATIONS.md) is contextual. Prior test totals are not current verification.

**Register.** W and N mark executed web and mobile suites. G marks the one named Go test. Other rows are discovery only, including indirect fixtures, surrounding features and cross-module smoke harnesses. Shared cases can be imported by a runner without being invoked separately. Line anchors point to a representative declaration or the first line.

| Suite or fixture | Run | Scope or example Go tests |
| --- | --- | --- |
| [backend/platform/attention_access_test.go:21](backend/platform/attention_access_test.go#L21) | — | AttentionScopesAndRevocation, AttentionPaginationScopesBeforeLimit, AttentionPublishedIntakeDetailIndependentOfPrivateSource |
| [backend/platform/attention_jobs_test.go:12](backend/platform/attention_jobs_test.go#L12) | — | AttentionWindows, AttentionReminderLeaseAndEscalation, AttentionReminderDeferralCancellationAndEligibility, AttentionReminderExpiredLeaseRetriesSameIntent |
| [backend/platform/attention_producers_test.go:11](backend/platform/attention_producers_test.go#L11) | — | AttentionProducerAtomicityAndDedup, AttentionRecordRejoinBoundary, AttentionProducerFinanceIntakeAndEvidenceLifecycle, AttentionBookmarkOwnershipAndRecordResponseLifecycle |
| [backend/platform/attention_push_test.go:44](backend/platform/attention_push_test.go#L44) | — | AttentionPushSendsOpaqueHintOnceAfterLocalDelivery, AttentionPushConversationHintShapeUnchanged, AttentionPushSkipsResolvedItems, AttentionPushReauthorizesSourceAtSendTime |
| [backend/platform/attention_transitions_test.go:10](backend/platform/attention_transitions_test.go#L10) | — | AttentionTransitionRetryAndSeparation, AttentionRoutingEligibility, AttentionSnoozeValidation, AttentionExpiredSnoozeCanonicalRetry |
| [backend/platform/communication_access_test.go:26](backend/platform/communication_access_test.go#L26) | — | ConversationCompanyAndPrivateMetadataIsolation, ViewerCannotPostOrManage, DMCompanyPairUnique, BlockBeforeDMCreationPreventsNewPair |
| [backend/platform/communication_calls_test.go:8](backend/platform/communication_calls_test.go#L8) | — | CallTokenRequiresCurrentParticipantAndDevice, ProviderRefreshedTokenRejoinsOnlyWhileCurrentGrantIsAuthorized |
| [backend/platform/communication_concurrency_test.go:18](backend/platform/communication_concurrency_test.go#L18) | — | NativeSendRemovalOrdering, ConcurrentPrimaryClaimUsesAnchorAcrossContextSelections, HiddenWorkLinksAndSourceRevisionFlags |
| [backend/platform/communication_conversion_test.go:18](backend/platform/communication_conversion_test.go#L18) | — | PrivateConversionPublicationDenied, ConversionRetriesAndPrimaryAnchor, ConversionSourceAndAssignmentAreIndependent, SourceRevisionConflict |
| [backend/platform/communication_daily_controls_test.go:7](backend/platform/communication_daily_controls_test.go#L7) | — | BlockedDMStopsSendsWithoutLeadershipBypass, ThreadAndPinsRespectRejoinBoundary |
| [backend/platform/communication_daily_test.go:7](backend/platform/communication_daily_test.go#L7) | — | SearchAndBookmarksRespectRejoinHistory |
| [backend/platform/communication_delivery_test.go:16](backend/platform/communication_delivery_test.go#L16) | — | OutboxCommitRollbackAndWorkerRetry, StreamRevocationAndOrigin, ChatDoesNotWaitForBusinessCompanyLock, InboxProjectsSanitizedEventKind |
| [backend/platform/communication_devices_test.go:7](backend/platform/communication_devices_test.go#L7) | — | LostDeviceRevokesItsSessionWithoutDisclosingOthers, DeviceSessionAndCompanyRevocation |
| [backend/platform/communication_dm_ux_test.go:6](backend/platform/communication_dm_ux_test.go#L6) | — | NamelessDMReopensPairAndProjectsCurrentPeer, ConcurrentNamelessDMRequestsShareOnePair |
| [backend/platform/communication_exports_test.go:8](backend/platform/communication_exports_test.go#L8) | — | SelectedExportIsCurrentOwnerOnlyAndAuditedPrivately, RetryableSelectedExportPinsReviewedRevisionsAndReusesAudit, PublishedWorkBriefingDoesNotHarvestPrivateMessages |
| [backend/platform/communication_finance_test.go:8](backend/platform/communication_finance_test.go#L8) | — | ExpenseConversionCreatesOnlyReviewedDraft, IntakePublishesSelectedWorkAndUsesTaskEngine |
| [backend/platform/communication_lifecycle_test.go:8](backend/platform/communication_lifecycle_test.go#L8) | — | CompanyOwnerDepartureRequiresHandover, PasswordRecoveryRevokesDeviceAndRetainsMFA, ConversationRosterPaginationFiltersBeforeLimit |
| [backend/platform/communication_load_test.go:23](backend/platform/communication_load_test.go#L23) | — | CommunicationGatewayLoadAndOverflow |
| [backend/platform/communication_media_test.go:21](backend/platform/communication_media_test.go#L21) | — | MediaQuarantineAndRevocation, ChatImagePreviewRequiresVisibleCleanAttachment, ChatRecordingPreviewSupportsSeekingWithCurrentAccess, ExpiredMediaIsDeniedBeforeCleanupAndQuotaIncludesRejected |
| [backend/platform/communication_missed_calls_test.go:8](backend/platform/communication_missed_calls_test.go#L8) | — | UnansweredCallsBecomeMissedAndJoinedCalleePreventsTimeout |
| [backend/platform/communication_push_test.go:29](backend/platform/communication_push_test.go#L29) | — | CommunicationPushBoundsProviderRetries, PushRejectionPreservesRegistrationBoundToNewSession, PushHintsReauthorizeDeduplicateAndHonorAttention, GroupMentionInboxAndPushArePersonalized |
| [backend/platform/communication_remaining_test.go:12](backend/platform/communication_remaining_test.go#L12) | — | OwnerTransferRequiresActiveRecipient, HistoryStartsAtNewestMessages, RecordEditStartsNewFixedAudienceRevision, LoginCannotMintSessionAfterSuspension |
| [backend/platform/communication_retention_test.go:8](backend/platform/communication_retention_test.go#L8) | — | RetentionPurgesDerivedPrivateTextButKeepsRetryTombstone |
| [backend/platform/communication_review_test.go:12](backend/platform/communication_review_test.go#L12) | — | FixedRecordAudienceDoesNotIncludeOtherConversationReaders, DeviceReregistrationPreservesPushUnlessExplicitlyCleared, ExpiredMediaCannotBecomeTaskOrExpenseEvidence, CallCleanupIsolatedAcrossRejoinAndRepeatedRevocation |
| [backend/platform/communication_services_test.go:17](backend/platform/communication_services_test.go#L17) | — | ActualClamAV, ActualLiveKitAudioAndRevocation |
| [backend/platform/communication_structured_test.go:7](backend/platform/communication_structured_test.go#L7) | — | AcknowledgementExactRevisionAndIndependentDecision |
| [backend/platform/deadlines_test.go:9](backend/platform/deadlines_test.go#L9) | — | DeadlineTimedInstantAndOriginalCommitment, DeadlineDSTAndLegacySemantics, TimedReminderClaimsRescheduleAndCompanyDays |
| [backend/platform/development_test.go:5](backend/platform/development_test.go#L5) | — | DevelopmentParticipantAuthorityAndRetries, DevelopmentValidationAndTenantIsolation, DevelopmentCursorRevokedByMentorReplacement |
| [backend/platform/finance_assistance_runtime_test.go:21](backend/platform/finance_assistance_runtime_test.go#L21) | — | FinanceAssistanceRetentionIndependent, FinanceAssistanceCleanupRetry, FinanceAssistanceConfigDisabled, FinanceAssistanceCleanupBounded |
| [backend/platform/goal_evidence_test.go:9](backend/platform/goal_evidence_test.go#L9) | — | GoalEvidenceExactness, GoalEvidenceAudience, GoalEvidenceReportOptions |
| [backend/platform/hardening_dec2026_test.go:8](backend/platform/hardening_dec2026_test.go#L8) | — | ReportSnapshotCreationIsCappedPerHour, DirectMessageReopensAfterReactivationWithoutOldHistory, PushBurstSendsOnlyTheNewestMessage, LeadersCannotChangePeersOfEqualRank |
| [backend/platform/incoming_calls_test.go:9](backend/platform/incoming_calls_test.go#L9) | — | IncomingCallIsRecipientBoundAndDeclinePersistsInChat |
| [backend/platform/intelligence_fix1_test.go:22](backend/platform/intelligence_fix1_test.go#L22) | — | IntelligenceRecordCitationExactRead, IntelligenceCurrentReportSemanticFacts, IntelligenceExistingClaimAndExplicitAction, IntelligenceDisabledWorkerMaintainsRawTTL |
| [backend/platform/intelligence_lifecycle_test.go:25](backend/platform/intelligence_lifecycle_test.go#L25) | — | IntelligenceLeaseRacesCurrentFinalFence, IntelligenceReadPrivateIntervalAndRejoin, IntelligenceEnqueueQuotaAndStrictRequest, IntelligenceRetentionAndLeaseExpiry |
| [backend/platform/intelligence_publication_test.go:16](backend/platform/intelligence_publication_test.go#L16) | — | IntelligenceReviewedPublicationAndPublishedRetry, IntelligenceReviewedPublicationCompletePrivateScope |
| [backend/platform/intelligence_real_provider_test.go:18](backend/platform/intelligence_real_provider_test.go#L18) | — | IntelligencePinnedProviderApplication, IntelligenceRealContextBoundaryAndCancellation, IntelligenceRealOverflowIsTerminalInApplication, IntelligencePinnedCurrentReportFacts |
| [backend/platform/intelligence_sources_test.go:13](backend/platform/intelligence_sources_test.go#L13) | — | IntelligenceSelectionBinding, IntelligenceNestedEvidenceBinding, IntelligenceNestedEvidenceRecordAndHistorical, IntelligenceSelectionIntent |
| [backend/platform/intelligence_whisper_test.go:52](backend/platform/intelligence_whisper_test.go#L52) | — | IntelligenceVoiceBoundsAndCleanup, IntelligenceLocalProcessCancellationAndPath, IntelligenceTempSweepOwnsOnlyExpiredLeases |
| [backend/platform/m8_current_read_race_test.go:36](backend/platform/m8_current_read_race_test.go#L36) | — | M8CurrentPlanningAfterCompanyLockWait, M8CurrentPrivateEvidenceAfterMembershipLockWait, M8GoalEvidenceMessageEpochAndEdit, M8GoalReminderClaimRollbackAndNativeRace |
| [backend/platform/messages_test.go:18](backend/platform/messages_test.go#L18) | — | MessageRetryPayloadConflict, AcceptedSendSurvivesRestart, ConversationSequenceConcurrentSend, SyncEditsRemovalsAndStaleCursor |
| [backend/platform/mfa_test.go:8](backend/platform/mfa_test.go#L8) | — | TOTPReferenceAndReplay, MFAEnrollmentLoginAndSingleUseRecovery, OperatorRecoveryPreservesMFAUnlessExplicitAndRevokesDevices |
| [backend/platform/migration_runner_test.go:17](backend/platform/migration_runner_test.go#L17) | — | NativeVersionedUpgradeRunner, Milestone5NumberedUpgradeFrom27, Milestone5SubmissionHistoryUpgradeFrom31, Milestone6NumberedUpgradeFrom32 |
| [backend/platform/people_concurrency_test.go:35](backend/platform/people_concurrency_test.go#L35) | — | PeopleCallFKPostgres, FinanceDifferentSessionLockOrderPostgres, SessionEpochConcurrentLogin, DepartureSourceLockOrderPostgres |
| [backend/platform/people_departure_test.go:13](backend/platform/people_departure_test.go#L13) | — | DepartureInventoryAndCanonicalRecovery, DepartureNewObligationConflicts, DepartureGoalSingleCAS, DepartureOpaqueArchivedPrivateReviewAndDirectRevocation |
| [backend/platform/people_membership_test.go:12](backend/platform/people_membership_test.go#L12) | — | MemberLegacyConsequences, MemberCapturedVersion, MemberTitleAndNoopPreserveSession, SessionEpochCurrentTransaction |
| [backend/platform/project_chat_test.go:12](backend/platform/project_chat_test.go#L12) | — | ProjectChatUsesVisibleProjectRecordsAndFollowUps, ChatCountsDistinctPeopleFromVisibleUnfinishedTasks, ProjectChatValidatesModelProposalsWithoutUsingThemAsAnswers |
| [backend/platform/push_providers_test.go:23](backend/platform/push_providers_test.go#L23) | G | NativePushProviderDisplaysSafeCategories |
| [backend/platform/read_load_test.go:14](backend/platform/read_load_test.go#L14) | — | ReadEfficiencyLoadFixture |
| [backend/platform/report_question_ollama_test.go:20](backend/platform/report_question_ollama_test.go#L20) | — | ReportOllamaPrivateBoundary, ReportOllamaKeepsSeparateChatAndReportDeadlines, ReportOllamaVerifiesIdentityAndRejectsIncompleteProposals |
| [backend/platform/report_schedules_test.go:15](backend/platform/report_schedules_test.go#L15) | — | ReportSchedulesDSTAndCatchup, ReportLocalDeliveryDedup, ReportSchedulesResolvedDSTPolicy, ReportWorkerIsolationAndShutdown |
| [backend/platform/reports_test.go:15](backend/platform/reports_test.go#L15) | — | TaskReportScopeAndProjection, TaskReportFiltersAndCompanyBoundary, TaskReportCalendarAndValidation |
| [backend/platform/task_evidence_test.go:10](backend/platform/task_evidence_test.go#L10) | — | TaskEvidenceInvalidatesOpenReview, AcceptedTaskRequiresReopenForEvidence |
| [backend/platform/workspace_chat_test.go:22](backend/platform/workspace_chat_test.go#L22) | — | ChatModelCanSelectTasksForOneVerifiedMention, WorkspaceChatScopesRecordsAndOffersExistingWorkflows, ChatNamedOwnerHinglishPreservesScopeAndTaskStatus, ChatNamedOwnerWorkingQuestionsKeepOwnerAndScope |
| [frontend/src/a11y.ui.test.tsx:42](frontend/src/a11y.ui.test.tsx#L42) | — | a11y suite |
| [frontend/src/communication/Calls.test.tsx:13](frontend/src/communication/Calls.test.tsx#L13) | W | Calls suite |
| [frontend/src/communication/CallsDevice.test.tsx:37](frontend/src/communication/CallsDevice.test.tsx#L37) | W | CallsDevice suite |
| [frontend/src/communication/Composer.test.tsx:11](frontend/src/communication/Composer.test.tsx#L11) | W | Composer suite |
| [frontend/src/communication/Connect.test.tsx:26](frontend/src/communication/Connect.test.tsx#L26) | W | Connect suite |
| [frontend/src/communication/ConnectPrivacy.test.tsx:91](frontend/src/communication/ConnectPrivacy.test.tsx#L91) | W | ConnectPrivacy suite |
| [frontend/src/communication/ConnectUX.test.tsx:67](frontend/src/communication/ConnectUX.test.tsx#L67) | W | ConnectUX suite |
| [frontend/src/communication/MediaComposer.test.tsx:13](frontend/src/communication/MediaComposer.test.tsx#L13) | W | MediaComposer suite |
| [frontend/src/communication/Structured.test.tsx:41](frontend/src/communication/Structured.test.tsx#L41) | W | Structured suite |
| [frontend/src/communication/WorkflowTools.test.tsx:9](frontend/src/communication/WorkflowTools.test.tsx#L9) | W | WorkflowTools suite |
| [frontend/src/communication/api.test.ts:7](frontend/src/communication/api.test.ts#L7) | W | api suite |
| [frontend/src/communication/drafts.test.ts:1](frontend/src/communication/drafts.test.ts#L1) | W | drafts suite |
| [frontend/src/communication/history.test.ts:1](frontend/src/communication/history.test.ts#L1) | W | history suite |
| [frontend/src/communication/review-background.test.tsx:1](frontend/src/communication/review-background.test.tsx#L1) | W | review-background suite |
| [frontend/src/communication/review-deleted-root.test.tsx:35](frontend/src/communication/review-deleted-root.test.tsx#L35) | W | review-deleted-root suite |
| [frontend/src/communication/review-source.test.tsx:29](frontend/src/communication/review-source.test.tsx#L29) | W | review-source suite |
| [frontend/src/communication/store.test.tsx:16](frontend/src/communication/store.test.tsx#L16) | W | store suite |
| [frontend/src/components/AttentionInbox.filter.test.tsx:55](frontend/src/components/AttentionInbox.filter.test.tsx#L55) | — | AttentionInbox suite |
| [frontend/src/components/DeviceSessions.test.tsx:25](frontend/src/components/DeviceSessions.test.tsx#L25) | W | DeviceSessions suite |
| [frontend/src/components/GoalEvidenceRecovery.test.tsx:1](frontend/src/components/GoalEvidenceRecovery.test.tsx#L1) | — | GoalEvidenceRecovery suite |
| [frontend/src/components/GoalRecovery.test.tsx:72](frontend/src/components/GoalRecovery.test.tsx#L72) | — | GoalRecovery suite |
| [frontend/src/components/GrowthHub.test.tsx:122](frontend/src/components/GrowthHub.test.tsx#L122) | — | GrowthHub suite |
| [frontend/src/components/IntelligencePanel.test.tsx:100](frontend/src/components/IntelligencePanel.test.tsx#L100) | — | IntelligencePanel suite |
| [frontend/src/components/KnowledgeHub.test.tsx:91](frontend/src/components/KnowledgeHub.test.tsx#L91) | — | KnowledgeHub suite |
| [frontend/src/components/MessageTaskConversion.test.tsx:9](frontend/src/components/MessageTaskConversion.test.tsx#L9) | W | MessageTaskConversion suite |
| [frontend/src/components/PeopleOnboarding.test.tsx:33](frontend/src/components/PeopleOnboarding.test.tsx#L33) | — | PeopleOnboarding suite |
| [frontend/src/components/ProjectMilestones.retry.test.tsx:38](frontend/src/components/ProjectMilestones.retry.test.tsx#L38) | — | ProjectMilestones suite |
| [frontend/src/components/ReportRetries.test.tsx:60](frontend/src/components/ReportRetries.test.tsx#L60) | — | ReportRetries suite |
| [frontend/src/components/SavedReports.test.tsx:32](frontend/src/components/SavedReports.test.tsx#L32) | — | SavedReports suite |
| [frontend/src/components/ScheduleReview.retry.test.tsx:56](frontend/src/components/ScheduleReview.retry.test.tsx#L56) | — | ScheduleReview suite |
| [frontend/src/components/TaskDrawer.tools.test.tsx:45](frontend/src/components/TaskDrawer.tools.test.tsx#L45) | — | TaskDrawer suite |
| [frontend/src/components/TaskTemplates.test.tsx:27](frontend/src/components/TaskTemplates.test.tsx#L27) | — | TaskTemplates suite |
| [frontend/src/data/execution.test.tsx:40](frontend/src/data/execution.test.tsx#L40) | — | execution suite |
| [frontend/src/pages/CalendarRange.test.tsx:103](frontend/src/pages/CalendarRange.test.tsx#L103) | — | CalendarRange suite |
| [frontend/src/pages/InboxHistory.test.tsx:28](frontend/src/pages/InboxHistory.test.tsx#L28) | W | InboxHistory suite |
| [frontend/src/pages/Reports.intelligence.test.tsx:247](frontend/src/pages/Reports.intelligence.test.tsx#L247) | — | Reports suite |
| [frontend/src/pages/Reports.questions.test.tsx:87](frontend/src/pages/Reports.questions.test.tsx#L87) | — | Reports suite |
| [frontend/src/store.scopes.test.tsx:12](frontend/src/store.scopes.test.tsx#L12) | — | store suite |
| [mobile/.maestro/navigation-search.yaml:1](mobile/.maestro/navigation-search.yaml#L1) | — | Native navigation flow |
| [mobile/src/AccountScreen.test.tsx:35](mobile/src/AccountScreen.test.tsx#L35) | N | AccountScreen suite |
| [mobile/src/AiChatScreen.test.tsx:191](mobile/src/AiChatScreen.test.tsx#L191) | — | AiChatScreen suite |
| [mobile/src/AttentionInbox.test.tsx:203](mobile/src/AttentionInbox.test.tsx#L203) | N | AttentionInbox suite |
| [mobile/src/Calls.test.tsx:269](mobile/src/Calls.test.tsx#L269) | N | Calls suite |
| [mobile/src/ConnectList.test.tsx:101](mobile/src/ConnectList.test.tsx#L101) | N | ConnectList suite |
| [mobile/src/ConnectPresentation.test.tsx:27](mobile/src/ConnectPresentation.test.tsx#L27) | N | ConnectPresentation suite |
| [mobile/src/ConnectUIContrast.test.ts:26](mobile/src/ConnectUIContrast.test.ts#L26) | N | ConnectUIContrast suite |
| [mobile/src/ConversationRoute.test.tsx:45](mobile/src/ConversationRoute.test.tsx#L45) | N | ConversationRoute suite |
| [mobile/src/ExecutionControls.test.tsx:114](mobile/src/ExecutionControls.test.tsx#L114) | — | ExecutionControls suite |
| [mobile/src/ExpoGoStartup.test.tsx:112](mobile/src/ExpoGoStartup.test.tsx#L112) | N | ExpoGoStartup suite |
| [mobile/src/GoalEvidenceRecovery.test.tsx:1](mobile/src/GoalEvidenceRecovery.test.tsx#L1) | — | GoalEvidenceRecovery suite |
| [mobile/src/GrowthScreen.test.tsx:419](mobile/src/GrowthScreen.test.tsx#L419) | — | GrowthScreen suite |
| [mobile/src/HistoricalReports.test.tsx:127](mobile/src/HistoricalReports.test.tsx#L127) | — | HistoricalReports suite |
| [mobile/src/Intake.test.tsx:121](mobile/src/Intake.test.tsx#L121) | N | Intake suite |
| [mobile/src/IntelligenceLifetime.test.tsx:439](mobile/src/IntelligenceLifetime.test.tsx#L439) | — | IntelligenceLifetime suite |
| [mobile/src/IntelligenceScreen.test.tsx:152](mobile/src/IntelligenceScreen.test.tsx#L152) | — | IntelligenceScreen suite |
| [mobile/src/IntelligenceWorkspace.test.tsx:400](mobile/src/IntelligenceWorkspace.test.tsx#L400) | — | IntelligenceWorkspace suite |
| [mobile/src/KnowledgeScreen.test.tsx:118](mobile/src/KnowledgeScreen.test.tsx#L118) | — | KnowledgeScreen suite |
| [mobile/src/LinkedWork.test.tsx:31](mobile/src/LinkedWork.test.tsx#L31) | N | LinkedWork suite |
| [mobile/src/Media.test.tsx:125](mobile/src/Media.test.tsx#L125) | N | Media suite |
| [mobile/src/ModuleNavigation.test.tsx:78](mobile/src/ModuleNavigation.test.tsx#L78) | — | ModuleNavigation suite |
| [mobile/src/NativeComposer.test.tsx:132](mobile/src/NativeComposer.test.tsx#L132) | N | NativeComposer suite |
| [mobile/src/NativeConversation.test.tsx:285](mobile/src/NativeConversation.test.tsx#L285) | N | NativeConversation suite |
| [mobile/src/PeopleFlows.test.tsx:148](mobile/src/PeopleFlows.test.tsx#L148) | — | PeopleFlows suite |
| [mobile/src/PlanningGoals.test.tsx:128](mobile/src/PlanningGoals.test.tsx#L128) | — | PlanningGoals suite |
| [mobile/src/PublicationSheet.test.tsx:53](mobile/src/PublicationSheet.test.tsx#L53) | N | PublicationSheet suite |
| [mobile/src/SavedReports.test.tsx:122](mobile/src/SavedReports.test.tsx#L122) | — | SavedReports suite |
| [mobile/src/Structured.test.tsx:96](mobile/src/Structured.test.tsx#L96) | N | Structured suite |
| [mobile/src/TabLayout.test.tsx:67](mobile/src/TabLayout.test.tsx#L67) | — | TabLayout suite |
| [mobile/src/TaskCollaborationPanel.test.tsx:102](mobile/src/TaskCollaborationPanel.test.tsx#L102) | — | TaskCollaborationPanel suite |
| [mobile/src/TaskConversion.test.tsx:141](mobile/src/TaskConversion.test.tsx#L141) | N | TaskConversion suite |
| [mobile/src/WorkScreen.test.tsx:241](mobile/src/WorkScreen.test.tsx#L241) | — | WorkScreen suite |
| [mobile/src/Workspace.test.tsx:81](mobile/src/Workspace.test.tsx#L81) | N | Workspace suite |
| [mobile/src/WorkspaceFrame.test.tsx:116](mobile/src/WorkspaceFrame.test.tsx#L116) | — | WorkspaceFrame suite |
| [mobile/src/WorkspacePush.test.tsx:197](mobile/src/WorkspacePush.test.tsx#L197) | N | WorkspacePush suite |
| [mobile/src/client.test.ts:21](mobile/src/client.test.ts#L21) | N | client suite |
| [mobile/src/conversationDrafts.test.ts:1](mobile/src/conversationDrafts.test.ts#L1) | N | conversationDrafts suite |
| [mobile/src/conversationSync.test.ts:1](mobile/src/conversationSync.test.ts#L1) | N | conversationSync suite |
| [mobile/src/notificationAttention.test.ts:38](mobile/src/notificationAttention.test.ts#L38) | N | notificationAttention suite |
| [mobile/src/notificationRouting.test.ts:20](mobile/src/notificationRouting.test.ts#L20) | N | notificationRouting suite |
| [mobile/src/notificationTarget.test.ts:3](mobile/src/notificationTarget.test.ts#L3) | N | notificationTarget suite |
| [shared/communication/drafts.cases.ts:1](shared/communication/drafts.cases.ts#L1) | — | Shared cases |
| [shared/communication/history.cases.ts:1](shared/communication/history.cases.ts#L1) | — | Shared cases |
| [verification/runtime/compose_smoke.py:1](verification/runtime/compose_smoke.py#L1) | — | Runtime probe |
| [verification/runtime/connect_history_smoke.mjs:1](verification/runtime/connect_history_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/connect_ux_smoke.mjs:1](verification/runtime/connect_ux_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/finance_assistance_smoke.mjs:1](verification/runtime/finance_assistance_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/intelligence_fix1_smoke.mjs:1](verification/runtime/intelligence_fix1_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/intelligence_smoke.mjs:1](verification/runtime/intelligence_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/livekit-browser.mjs:1](verification/runtime/livekit-browser.mjs#L1) | — | Runtime probe |
| [verification/runtime/people_demo_smoke.mjs:1](verification/runtime/people_demo_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/people_smoke.mjs:1](verification/runtime/people_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/planning_goals_smoke.mjs:1](verification/runtime/planning_goals_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/read_scopes_smoke.mjs:1](verification/runtime/read_scopes_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/reports_smoke.mjs:1](verification/runtime/reports_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/shadcn_smoke.mjs:1](verification/runtime/shadcn_smoke.mjs#L1) | — | Runtime probe |
| [verification/runtime/stream_check.go:1](verification/runtime/stream_check.go#L1) | — | Runtime probe |
| [verification/runtime/ui_screenshots.mjs:1](verification/runtime/ui_screenshots.mjs#L1) | — | Runtime probe |
| [verification/runtime/web_app_smoke.mjs:1](verification/runtime/web_app_smoke.mjs#L1) | — | Runtime probe |

<a id="s32"></a>

## 32. Feature status matrix

**330 separate behaviors or gaps** across clients and services. Fully implemented · 216 / Partially implemented · 50 / Not implemented · 51 / Implemented but disconnected · 5 / Disabled by configuration · 4 / Unable to determine · 4.

Implementation grades describe identifiable source paths for the stated feature and platform. Fully implemented means a complete path was traced for that scope. It does not certify successful execution. Disconnected means the backend path exists without a matching control in the stated UI. Missing features cite the nearest surface examined, without implying support. No unsupported classification as deprecated or mocked was inferred from test mocks. Configuration results refer to this local demo. For provider and native paths, inability to test takes precedence over component fixture passes. The LAN failures concern browser capabilities only.

A-numbers refer to the linked handler, caller and validation evidence in §16. W/N/S = website, native and shared. Database column gives the primary route dependency. Worker effects and asynchronous events are detailed in §§17–22. A dash in Issues means no additional annotation.

| Feature ID | Module | Feature | Implementation status | Runtime verification | Frontend reference | Backend reference | Database dependency | Issues |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F001 | Access | Demo health check | Fully implemented | Passed | ops | [A69](#s16) | SQL ping | HTTP 200 |
| F002 | Access | Open Connect from workspace | Partially implemented | Partially verified | W/store:94 · N/Workspace:320 | [A71](#s16) | sessions, memberships | Anonymous sign-in shell only |
| F003 | Access | Reject unauthenticated conversation list | Fully implemented | Passed | W/store:84 · N/Workspace:369 | [A58](#s16) | conversations, conversation_members, users | 401 on both demo addresses |
| F004 | Access | Web cookie login | Fully implemented | Not tested | W/store:395 | [A70](#s16) | sessions | — |
| F005 | Access | Native bearer login | Fully implemented | Not tested | N/client:111 | [A25](#s16) | sessions | — |
| F006 | Access | Company selection | Fully implemented | Not tested | W/store:94 · N/Workspace:320 | [A71](#s16) | companies, memberships | — |
| F007 | Access | Scoped people directory | Fully implemented | Not tested | W/store:183 · N/Workspace:418 | [A75](#s16) | memberships, users, departments, projects | — |
| F008 | Access | Session device registration | Fully implemented | Not tested | W/webDevice:33 · N/Workspace:582 | [A26](#s16) | communication_devices | — |
| F009 | Access | Device list | Fully implemented | Not tested | W/DeviceSessions:30 · N/AccountScreen:226 | [A27](#s16) | communication_devices | — |
| F010 | Access | Revoke session device | Fully implemented | Not tested | W/DeviceSessions:55 · N/AccountScreen:265 | [A28](#s16) | communication_devices, sessions | — |
| F011 | Access | Session logout | Fully implemented | Not tested | W/store:417 · N/client:144 | [A72](#s16) | sessions, communication_devices | — |
| F012 | Direct | Find coworker | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F013 | Direct | Start DM | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F014 | Direct | Reuse existing pair | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F015 | Direct | Restore eligible conversation | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F016 | Direct | Open known conversation | Fully implemented | Not tested | W/store:132 · N/Workspace:691 | [A59](#s16) | conversations, conversation_members, users | — |
| F017 | Direct | Display other participant | Fully implemented | Not tested | W/store:132 · N/Workspace:691 | [A59](#s16) | conversations, conversation_members, users | — |
| F018 | Direct | Load participant roles | Fully implemented | Not tested | W/store:132 · N/Workspace:691 | [A59](#s16) | conversations, conversation_members, users | — |
| F019 | Direct | Block peer | Fully implemented | Not tested | W/ConversationSettings:181 · N/ChatControls:319 | [A15](#s16) | communication_blocks | — |
| F020 | Direct | Unblock peer | Fully implemented | Not tested | W/ConversationSettings:181 · N/ChatControls:319 | [A15](#s16) | communication_blocks | — |
| F021 | Navigation | List conversations | Fully implemented | Not tested | W/store:84 · N/Workspace:369 | [A58](#s16) | conversations, conversation_members, users | — |
| F022 | Navigation | Page conversations | Fully implemented | Not tested | W/store:84 · N/Workspace:369 | [A58](#s16) | conversations, conversation_members, users | — |
| F023 | Navigation | Filter loaded conversations | Fully implemented | Not tested | W/store:84 · N/Workspace:369 | [A58](#s16) | conversations, conversation_members, users | — |
| F024 | Navigation | Chat type filters | Fully implemented | Not tested | W/store:84 · N/Workspace:369 | [A58](#s16) | conversations, conversation_members, users | — |
| F025 | Navigation | Conversation name search | Partially implemented | Not tested | W/store:84 · N/Workspace:369 | [A58](#s16) | conversations, conversation_members, users | Loaded list only |
| F026 | Messages | Send text | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F027 | Messages | Persist message | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F028 | Messages | Sequence ordering | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F029 | Messages | Client retry identity | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F030 | Messages | Reject conflicting reuse | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F031 | Messages | Reply to visible message | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F032 | Messages | Mention participant | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F033 | Messages | Unicode emoji input | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F034 | Messages | Associate clean attachments | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F035 | Messages | Links in message body | Partially implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | Plain text only |
| F036 | Messages | Arbitrary chat forwarding | Not implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | — | No matching path |
| F037 | Messages | Rich-text formatting | Not implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | — | No matching path |
| F038 | Messages | Automatic URL previews | Not implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | — | No matching path |
| F039 | Messages | Built-in emoji picker | Not implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | — | No matching path |
| F040 | Messages | Scheduled send | Not implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | — | No matching path |
| F041 | Messages | Conversation draft | Partially implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | Memory only §8 |
| F042 | Messages | Reply draft | Partially implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | Memory only §8 |
| F043 | Messages | Failed-send recovery | Partially implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | Memory only §8 |
| F044 | Messages | Offline composition | Partially implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | Memory only §8 |
| F045 | Messages | Background offline send | Not implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | — | No durable client queue |
| F046 | History | Latest page | Fully implemented | Not tested | S/history:113 · S/history:283 | [A65](#s16) | messages, communication_media | — |
| F047 | History | Older page | Fully implemented | Not tested | S/history:113 · S/history:283 | [A65](#s16) | messages, communication_media | — |
| F048 | History | History floor | Fully implemented | Not tested | S/history:113 · S/history:283 | [A65](#s16) | messages, communication_media | — |
| F049 | History | Removed message placeholder | Fully implemented | Not tested | S/history:113 · S/history:283 | [A65](#s16) | messages, communication_media | — |
| F050 | History | Open at latest messages | Fully implemented | Not tested | S/history:113 · S/history:283 | [A65](#s16) | messages, communication_media | — |
| F051 | History | Edit own message | Fully implemented | Not tested | W/Connect:1369 · N/ChatControls:82 | [A66](#s16) | messages, message_revisions | — |
| F052 | History | Remove own message | Fully implemented | Not tested | W/Connect:1369 · N/ChatControls:82 | [A66](#s16) | messages, message_revisions | — |
| F053 | History | Moderated removal | Fully implemented | Not tested | W/Connect:1369 · N/ChatControls:82 | [A66](#s16) | messages, message_revisions | — |
| F054 | History | Revision conflict handling | Fully implemented | Not tested | W/Connect:1369 · N/ChatControls:82 | [A66](#s16) | messages, message_revisions | — |
| F055 | History | Persist revision history | Fully implemented | Not tested | W/Connect:1369 · N/ChatControls:82 | [A66](#s16) | messages, message_revisions | — |
| F056 | History | Thread view | Partially implemented | Not tested | W/Connect:496 · N/NativeConversation:563 · S/history:241 | [A19](#s16) | messages, communication_reactions | C09 |
| F057 | History | Thread replies | Partially implemented | Not tested | W/Connect:496 · N/NativeConversation:563 · S/history:241 | [A19](#s16) | messages, communication_reactions | C09 |
| F058 | History | Message search within authorized scope | Fully implemented | Not tested | W/DailyTools:41 · N/ConnectList:579 | [A20](#s16) | messages, conversation_members | — |
| F059 | History | List private saves | Fully implemented | Not tested | W/DailyTools:44 · N/ConnectList:612 | [A21](#s16) | communication_bookmarks, messages | — |
| F060 | History | Save message | Fully implemented | Not tested | W/Connect:1289 · N/ChatControls:161 | [A22](#s16) | communication_bookmarks | — |
| F061 | History | Remove private save on native | Fully implemented | Not tested | W/Connect:1289 · N/ChatControls:161 | [A22](#s16) | communication_bookmarks | — |
| F062 | History | Personal reminder | Fully implemented | Not tested | W/Connect:1289 · N/ChatControls:161 | [A22](#s16) | communication_bookmarks | — |
| F063 | History | Pin message | Fully implemented | Not tested | W/Connect:1270 · N/ChatControls:138 | [A17](#s16) | communication_pins | — |
| F064 | History | Unpin in chat | Implemented but disconnected | Not tested | W/Connect:1270 · N/ChatControls:138 | [A17](#s16) | communication_pins | C10 |
| F065 | History | List pins | Fully implemented | Not tested | W/DailyTools:43 · N/ConnectList:621 | [A18](#s16) | communication_pins, messages | — |
| F066 | History | Reaction controls | Partially implemented | Not tested | W/Connect:1255 · N/ChatControls:117 | [A23](#s16) | communication_reactions | C10 |
| F067 | History | Remove reaction | Partially implemented | Not tested | W/Connect:1255 · N/ChatControls:117 | [A23](#s16) | communication_reactions | C10 |
| F068 | History | Show thread reaction results | Implemented but disconnected | Not tested | W/Connect:496 · N/NativeConversation:563 · S/history:241 | [A19](#s16) | messages, communication_reactions | C10 |
| F069 | History | Advance read position | Fully implemented | Not tested | W/Connect:399 · N/NativeConversation:507 | [A24](#s16) | conversation_members | — |
| F070 | History | Unread counts | Partially implemented | Not tested | W/Connect:343 · W/DailyTools:72 · N/ConnectList:78 | [A16](#s16) | messages, communication_media, conversation_members | C05 |
| F071 | History | Unread conversations filter | Partially implemented | Not tested | W/Connect:343 · W/DailyTools:72 · N/ConnectList:78 | [A16](#s16) | messages, communication_media, conversation_members | C05 |
| F072 | History | Per-message seen-by list | Not implemented | Not tested | W/Connect:399 · N/NativeConversation:507 | [A24](#s16) | — | Read watermark only |
| F073 | History | Delivered ticks | Not implemented | Not tested | W/Connect:399 · N/NativeConversation:507 | [A24](#s16) | — | Read watermark only |
| F074 | Realtime | Authenticated room subscription | Fully implemented | Not tested | W/api:14 · W/store:264 · N/NativeConversation:417 | [A63](#s16) | communication_events | — |
| F075 | Realtime | Change hint | Fully implemented | Not tested | W/api:14 · W/store:264 · N/NativeConversation:417 | [A63](#s16) | communication_events | — |
| F076 | Realtime | Reconnect scheduling | Fully implemented | Not tested | W/api:14 · W/store:264 · N/NativeConversation:417 | [A63](#s16) | communication_events | — |
| F077 | Realtime | Overflow refetch | Fully implemented | Not tested | W/api:14 · W/store:264 · N/NativeConversation:417 | [A63](#s16) | communication_events | — |
| F078 | Realtime | Query-based stream | Implemented but disconnected | Not tested | none | [A62](#s16) | communication_events | Alias without main client |
| F079 | Realtime | Snapshot to delta handoff | Fully implemented | Not tested | S/history:153 | [A67](#s16) | communication_events | — |
| F080 | Realtime | Ordered replay | Fully implemented | Not tested | S/history:153 | [A67](#s16) | communication_events | — |
| F081 | Realtime | Duplicate coalescing | Fully implemented | Not tested | S/history:153 | [A67](#s16) | communication_events | — |
| F082 | Realtime | Stale cursor rejection | Fully implemented | Not tested | S/history:153 | [A67](#s16) | communication_events | — |
| F083 | Realtime | HTTP polling fallback | Fully implemented | Not tested | S/history:153 | [A67](#s16) | communication_events | — |
| F084 | Realtime | Cross-device catch-up | Partially implemented | Not tested | S/history:153 | [A67](#s16) | communication_events | No global delivery receipt |
| F085 | Realtime | Return from offline | Partially implemented | Not tested | S/history:153 | [A67](#s16) | communication_events | No global delivery receipt |
| F086 | Realtime | Typing indicator | Not implemented | Not tested | W/api:14 · W/store:264 · N/NativeConversation:417 | [A63](#s16) | — | No transport identified |
| F087 | Realtime | Coworker presence | Not implemented | Not tested | W/api:14 · W/store:264 · N/NativeConversation:417 | [A63](#s16) | — | No transport identified |
| F088 | Realtime | Last seen | Not implemented | Not tested | W/api:14 · W/store:264 · N/NativeConversation:417 | [A63](#s16) | — | No transport identified |
| F089 | Groups | Create private group | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F090 | Groups | Group name | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F091 | Groups | Choose initial participants | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F092 | Groups | Member limit | Partially implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | Creation input bound only |
| F093 | Groups | Group image | Not implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | — | No model fields |
| F094 | Groups | Group description | Not implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | — | No model fields |
| F095 | Groups | Add member | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F096 | Groups | Remove member | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F097 | Groups | Grant moderator | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F098 | Groups | Set viewer | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F099 | Groups | Transfer ownership | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F100 | Groups | Limit new member history | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F101 | Groups | Close removed member interval | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F102 | Groups | Rename group | Implemented but disconnected | Not tested | W/ConversationSettings:155 · W/Connect:1070 · N/ChatControls:280 | [A60](#s16) | conversations | Title patch available without identified editor |
| F103 | Groups | Archive group | Fully implemented | Not tested | W/ConversationSettings:155 · W/Connect:1070 · N/ChatControls:280 | [A60](#s16) | conversations | — |
| F104 | Groups | Reopen group | Fully implemented | Not tested | W/ConversationSettings:155 · W/Connect:1070 · N/ChatControls:280 | [A60](#s16) | conversations | — |
| F105 | Groups | Set selected publication policy | Fully implemented | Not tested | W/ConversationSettings:155 · W/Connect:1070 · N/ChatControls:280 | [A60](#s16) | conversations | — |
| F106 | Groups | Member self-leave | Not implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | — | Managed roster |
| F107 | Groups | Delete conversation | Not implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | — | Managed roster |
| F108 | Groups | Group messaging | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F109 | Groups | Group mentions | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F110 | Groups | Throttled manager mention-all | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F111 | Groups | Group announcements | Partially implemented | Not tested | W/Structured:76 · N/Structured:78 | [A45](#s16) | communication_records, communication_record_revisions, communication_recipients | Structured request or mention-all |
| F112 | Groups | Read group history | Fully implemented | Not tested | S/history:113 · S/history:283 | [A65](#s16) | messages, communication_media | — |
| F113 | Groups | Group event inbox | Fully implemented | Not tested | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | — |
| F114 | Channels | Create public channel | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F115 | Channels | Create private channel | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F116 | Channels | Company-wide channel | Fully implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | conversations, conversation_members, conversation_intervals | — |
| F117 | Channels | Department-bound channel | Not implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | — | No field or role binding |
| F118 | Channels | Channel topic | Not implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | — | No field or role binding |
| F119 | Channels | Channel description | Not implemented | Not tested | W/NewConversation:44 · N/ConnectList:367 | [A57](#s16) | — | No field or role binding |
| F120 | Channels | Discover public channels | Fully implemented | Not tested | W/store:84 · N/Workspace:369 | [A58](#s16) | conversations, conversation_members, users | — |
| F121 | Channels | List eligible private channels | Fully implemented | Not tested | W/store:84 · N/Workspace:369 | [A58](#s16) | conversations, conversation_members, users | — |
| F122 | Channels | Assign channel roles | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F123 | Channels | Transfer channel ownership | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F124 | Channels | Add private participant | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F125 | Channels | Remove private participant | Fully implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | — |
| F126 | Channels | Channel invitations | Partially implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | Direct add or public access §10 |
| F127 | Channels | Join channel | Partially implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | Direct add or public access §10 |
| F128 | Channels | Remove public participant | Partially implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | conversation_members, conversation_intervals, conversations | Direct add or public access §10 |
| F129 | Channels | Leave channel | Not implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | — | No separate command |
| F130 | Channels | Delete channel | Not implemented | Not tested | W/ConversationSettings:33 · N/ChatControls:209 | [A61](#s16) | — | No separate command |
| F131 | Channels | Post in channel | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F132 | Channels | Channel replies | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F133 | Channels | Channel mentions | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F134 | Channels | Channel file sharing | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F135 | Channels | Viewer posting restriction | Fully implemented | Not tested | W/Connect:938 · N/NativeConversation:970 | [A64](#s16) | messages, message_revisions, communication_media | — |
| F136 | Channels | Channel threads | Partially implemented | Not tested | W/Connect:496 · N/NativeConversation:563 · S/history:241 | [A19](#s16) | messages, communication_reactions | C09 |
| F137 | Channels | Read-only channels | Partially implemented | Not tested | W/ConversationSettings:155 · W/Connect:1070 · N/ChatControls:280 | [A60](#s16) | conversations | Roles and archive only |
| F138 | Channels | Announcements-only channels | Partially implemented | Not tested | W/ConversationSettings:155 · W/Connect:1070 · N/ChatControls:280 | [A60](#s16) | conversations | Roles and archive only |
| F139 | Channels | Archive channel | Fully implemented | Not tested | W/ConversationSettings:155 · W/Connect:1070 · N/ChatControls:280 | [A60](#s16) | conversations | — |
| F140 | Channels | Reopen channel | Fully implemented | Not tested | W/ConversationSettings:155 · W/Connect:1070 · N/ChatControls:280 | [A60](#s16) | conversations | — |
| F141 | Channels | Channel pins | Fully implemented | Not tested | W/Connect:1270 · N/ChatControls:138 | [A17](#s16) | communication_pins | — |
| F142 | Channels | Search channel messages | Fully implemented | Not tested | W/DailyTools:41 · N/ConnectList:579 | [A20](#s16) | messages, conversation_members | — |
| F143 | Channels | Channel event inbox | Fully implemented | Not tested | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | — |
| F144 | Calling | Demo call start | Disabled by configuration | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | C02 local demo only |
| F145 | Calling | Direct voice call | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F146 | Calling | Group voice call | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F147 | Calling | Channel voice call | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F148 | Calling | Create active call row | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F149 | Calling | Retry call creation | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F150 | Calling | Generate room identity | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F151 | Calling | Poll eligible invitations | Fully implemented | Unable to test | N/IncomingCall:53 | [A08](#s16) | communication_calls, communication_audiences, communication_call_grants, communication_call_declines | Native foreground only |
| F152 | Calling | Incoming overlay | Fully implemented | Unable to test | N/IncomingCall:53 | [A08](#s16) | communication_calls, communication_audiences, communication_call_grants, communication_call_declines | Native foreground only |
| F153 | Calling | Vibrate on incoming call | Fully implemented | Unable to test | N/IncomingCall:53 | [A08](#s16) | communication_calls, communication_audiences, communication_call_grants, communication_call_declines | Native foreground only |
| F154 | Calling | Web incoming overlay | Not implemented | Not tested | N/IncomingCall:53 | [A08](#s16) | — | C03 |
| F155 | Calling | Continuous ringtone | Not implemented | Not tested | N/IncomingCall:53 | [A08](#s16) | — | C03 |
| F156 | Calling | Cross-device busy indicator | Not implemented | Not tested | N/IncomingCall:53 | [A08](#s16) | — | C03 |
| F157 | Calling | Native system answer action | Not implemented | Not tested | N/IncomingCall:53 | [A08](#s16) | — | C03 |
| F158 | Calling | Simultaneous incoming calls | Partially implemented | Not tested | N/IncomingCall:53 | [A08](#s16) | communication_calls, communication_audiences, communication_call_grants, communication_call_declines | First eligible while idle |
| F159 | Calling | Answer on mobile | Fully implemented | Unable to test | W/Calls:115 · N/Calls:161 | [A11](#s16) | communication_call_grants, communication_call_jobs | Device-bound |
| F160 | Calling | Join active room | Fully implemented | Unable to test | W/Calls:115 · N/Calls:161 | [A11](#s16) | communication_call_grants, communication_call_jobs | Device-bound |
| F161 | Calling | Replace same-device grant | Fully implemented | Unable to test | W/Calls:115 · N/Calls:161 | [A11](#s16) | communication_call_grants, communication_call_jobs | Device-bound |
| F162 | Calling | Request new join token | Fully implemented | Unable to test | W/Calls:115 · N/Calls:161 | [A11](#s16) | communication_call_grants, communication_call_jobs | Device-bound |
| F163 | Calling | Decline direct call | Fully implemented | Unable to test | N/IncomingCall:90 | [A13](#s16) | communication_call_declines, communication_calls, communication_call_grants, communication_call_jobs | Native |
| F164 | Calling | Decline group invitation | Fully implemented | Unable to test | N/IncomingCall:90 | [A13](#s16) | communication_call_declines, communication_calls, communication_call_grants, communication_call_jobs | Native |
| F165 | Calling | Decline invitation on web | Not implemented | Not tested | N/IncomingCall:90 | [A13](#s16) | — | C03 |
| F166 | Calling | Cancel outgoing call | Fully implemented | Unable to test | W/Calls:149 · N/Calls:441 | [A12](#s16) | communication_calls, communication_call_grants, communication_call_jobs | Explicit End |
| F167 | Calling | End for everyone | Fully implemented | Unable to test | W/Calls:149 · N/Calls:441 | [A12](#s16) | communication_calls, communication_call_grants, communication_call_jobs | Explicit End |
| F168 | Calling | Enqueue room deletion | Fully implemented | Unable to test | W/Calls:149 · N/Calls:441 | [A12](#s16) | communication_calls, communication_call_grants, communication_call_jobs | Explicit End |
| F169 | Calling | List active calls | Fully implemented | Unable to test | W/Calls:87 · N/NativeConversation:371 · N/Calls:753 | [A09](#s16) | communication_calls, conversation_intervals, communication_call_grants, communication_call_declines | §11 latest 100 |
| F170 | Calling | Native call history | Fully implemented | Unable to test | W/Calls:87 · N/NativeConversation:371 · N/Calls:753 | [A09](#s16) | communication_calls, conversation_intervals, communication_call_grants, communication_call_declines | §11 latest 100 |
| F171 | Calling | Redial on native | Fully implemented | Unable to test | W/Calls:87 · N/NativeConversation:371 · N/Calls:753 | [A09](#s16) | communication_calls, conversation_intervals, communication_call_grants, communication_call_declines | §11 latest 100 |
| F172 | Calling | Missed call timeout | Fully implemented | Unable to test | W/Calls:87 · N/NativeConversation:371 · N/Calls:753 | [A09](#s16) | communication_calls, conversation_intervals, communication_call_grants, communication_call_declines | §11 latest 100 |
| F173 | Calling | Browser call history | Implemented but disconnected | Not tested | W/Calls:87 · N/NativeConversation:371 · N/Calls:753 | [A09](#s16) | communication_calls, conversation_intervals, communication_call_grants, communication_call_declines | C03 |
| F174 | Calling | Call state synchronization | Partially implemented | Not tested | W/Calls:87 · N/NativeConversation:371 · N/Calls:753 | [A09](#s16) | communication_calls, conversation_intervals, communication_call_grants, communication_call_declines | C04 C06 |
| F175 | Calling | Duration and outcome information | Partially implemented | Not tested | W/Calls:87 · N/NativeConversation:371 · N/Calls:753 | [A09](#s16) | communication_calls, conversation_intervals, communication_call_grants, communication_call_declines | C04 C06 |
| F176 | Calling | Automatic answered-room closure on last leave | Not implemented | Not tested | W/Calls:149 · N/Calls:441 | [A12](#s16) | — | C04 |
| F177 | RTC | Gateway authorization | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §13 |
| F178 | RTC | Signalling upgrade | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §13 |
| F179 | RTC | Mark signalling joined | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §13 |
| F180 | RTC | Recheck session | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §13 |
| F181 | RTC | Remote audio subscription | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §13 |
| F182 | RTC | Local microphone mute and unmute | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §13 |
| F183 | RTC | Leave locally | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §13 |
| F184 | RTC | Microphone permissions | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F185 | RTC | Microphone selection | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F186 | RTC | Audio output routing | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F187 | RTC | Headset selection | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F188 | RTC | Network recovery | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F189 | RTC | SDK reconnect | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F190 | RTC | Background call continuity | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F191 | RTC | Multi-device calling | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F192 | RTC | Concurrent meetings | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F193 | RTC | Adaptive audio quality | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | SDK or OS dependent |
| F194 | RTC | Automatic resume after browser close | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | No corresponding app workflow |
| F195 | RTC | Call moderator mute-all | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | No corresponding app workflow |
| F196 | RTC | Manual participant kick in stage | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | No corresponding app workflow |
| F197 | RTC | Quality dashboard | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | No corresponding app workflow |
| F198 | RTC | Custom token auto-refresh | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | No corresponding app workflow |
| F199 | RTC | Capture microphone and camera over demo LAN HTTP | Disabled by configuration | Failed | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | C01 |
| F200 | Video | Direct video | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F201 | Video | Group video | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F202 | Video | Channel video | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F203 | Video | Instant conference | Fully implemented | Unable to test | W/Calls:130 · N/Calls:85 | [A10](#s16) | communication_calls | Configured build required |
| F204 | Video | Turn camera on or off | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §12 |
| F205 | Video | Remote camera off state | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §12 |
| F206 | Video | Switch native facing | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §12 |
| F207 | Video | Camera permission request | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §12 |
| F208 | Video | Browser participant grid | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §12 |
| F209 | Video | Native main video and previews | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §12 |
| F210 | Video | Remote screen viewing | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §12 |
| F211 | Video | Native background camera stop | Fully implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | §12 |
| F212 | Video | Publish screen | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | Browser and Android |
| F213 | Video | Select capture source | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | Browser and Android |
| F214 | Video | Multiple participant layouts | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | Browser and Android |
| F215 | Video | Camera device selection | Partially implemented | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | Browser and Android |
| F216 | Video | iOS screen publishing | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F217 | Video | Virtual background | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F218 | Video | Hand raise | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F219 | Video | Dedicated meeting chat | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F220 | Video | Meeting reactions | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F221 | Video | Recording | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F222 | Video | Active-speaker layout selector | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F223 | Video | Waiting room | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F224 | Video | Conference access link | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F225 | Video | Meeting scheduler | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F226 | Video | Explicit app participant cap | Not implemented | Not tested | W/Calls:172 · N/Calls:452 | [A14](#s16) | — | §12 |
| F227 | Video | Simultaneous screen shares | Unable to determine | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | Provider and network dependent |
| F228 | Video | TURN fallback | Unable to determine | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | Provider and network dependent |
| F229 | Video | Maximum tested participants | Unable to determine | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | Provider and network dependent |
| F230 | Video | Provider failover | Unable to determine | Unable to test | W/Calls:172 · N/Calls:452 | [A14](#s16) | communication_call_grants.joined_at on upgrade | Provider and network dependent |
| F231 | Media | Choose document | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 | [A35](#s16) | communication_media | §22 |
| F232 | Media | Choose picture | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 | [A35](#s16) | communication_media | §22 |
| F233 | Media | Choose video | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 | [A35](#s16) | communication_media | §22 |
| F234 | Media | Record voice note | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 | [A35](#s16) | communication_media | §22 |
| F235 | Media | Reserve media | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 | [A35](#s16) | communication_media | §22 |
| F236 | Media | Enforce quotas | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 | [A35](#s16) | communication_media | §22 |
| F237 | Media | Validate declared size | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 | [A35](#s16) | communication_media | §22 |
| F238 | Media | Browser digest availability on LAN | Partially implemented | Failed | W/MediaComposer:93 · N/Media:191 | [A35](#s16) | communication_media | C01 API missing on LAN |
| F239 | Media | Upload bytes | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | communication_media and private filesystem | §22 |
| F240 | Media | Verify hash | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | communication_media and private filesystem | §22 |
| F241 | Media | Check MIME and extension | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | communication_media and private filesystem | §22 |
| F242 | Media | Quarantine | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | communication_media and private filesystem | §22 |
| F243 | Media | Retry by stage | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | communication_media and private filesystem | §22 |
| F244 | Media | Upload progress indicator | Partially implemented | Unable to test | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | communication_media and private filesystem | Stage progress |
| F245 | Media | Resumable chunk upload | Not implemented | Not tested | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | — | No flow found |
| F246 | Media | Background transfer queue | Not implemented | Not tested | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | — | No flow found |
| F247 | Media | Automatic server compression | Not implemented | Not tested | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | — | No flow found |
| F248 | Media | Object storage adapter | Not implemented | Not tested | W/MediaComposer:93 · N/Media:191 · N/client:434 | [A36](#s16) | — | No flow found |
| F249 | Media | Demo malware scan | Disabled by configuration | Unable to test | W/MediaComposer:93 · N/Media:191 | [A37](#s16) | communication_media | C02 |
| F250 | Media | Scan and finalize | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 | [A37](#s16) | communication_media | Scanner required |
| F251 | Media | Reject unsafe media | Fully implemented | Unable to test | W/MediaComposer:93 · N/Media:191 | [A37](#s16) | communication_media | Scanner required |
| F252 | Media | Download file | Fully implemented | Unable to test | W/Connect:462 · N/Media:37 | [A38](#s16) | communication_media, messages and private file | Access rechecked |
| F253 | Media | Share downloaded native file | Fully implemented | Unable to test | W/Connect:462 · N/Media:37 | [A38](#s16) | communication_media, messages and private file | Access rechecked |
| F254 | Media | Expiry gating | Fully implemented | Unable to test | W/Connect:462 · N/Media:37 | [A38](#s16) | communication_media, messages and private file | Access rechecked |
| F255 | Media | Purge expired media | Fully implemented | Unable to test | W/Connect:462 · N/Media:37 | [A38](#s16) | communication_media, messages and private file | Access rechecked |
| F256 | Media | Image thumbnail | Fully implemented | Unable to test | W/Connect:455 · S/media:42 · N/NativeConversation:1084 | [A39](#s16) | communication_media, messages and private file | Codec dependent |
| F257 | Media | Open picture | Fully implemented | Unable to test | W/Connect:455 · S/media:42 · N/NativeConversation:1084 | [A39](#s16) | communication_media, messages and private file | Codec dependent |
| F258 | Media | Play audio inline | Fully implemented | Unable to test | W/Connect:455 · S/media:42 · N/NativeConversation:1084 | [A39](#s16) | communication_media, messages and private file | Codec dependent |
| F259 | Media | Voice waveform | Fully implemented | Unable to test | W/Connect:455 · S/media:42 · N/NativeConversation:1084 | [A39](#s16) | communication_media, messages and private file | Codec dependent |
| F260 | Media | Play video inline | Fully implemented | Unable to test | W/Connect:455 · S/media:42 · N/NativeConversation:1084 | [A39](#s16) | communication_media, messages and private file | Codec dependent |
| F261 | Media | Seek supported previews | Fully implemented | Unable to test | W/Connect:455 · S/media:42 · N/NativeConversation:1084 | [A39](#s16) | communication_media, messages and private file | Codec dependent |
| F262 | Alerts | Communication inbox | Fully implemented | Not tested | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | — |
| F263 | Alerts | Mention projection | Fully implemented | Not tested | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | — |
| F264 | Alerts | Web mention list | Fully implemented | Not tested | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | — |
| F265 | Alerts | Acknowledge individual event | Fully implemented | Not tested | W/ChatMentions:81 · N/AttentionInbox:552 | [A30](#s16) | communication_inboxes | — |
| F266 | Alerts | Attention list | Fully implemented | Not tested | W/attention:40 · N/AttentionInbox:144 | [A03](#s16) | attention_items | — |
| F267 | Alerts | Attention working hours | Fully implemented | Not tested | W/AttentionPreferences:58 · N/AttentionPreferences:37 | [A05](#s16) | attention_preferences | — |
| F268 | Alerts | Attention transitions | Fully implemented | Not tested | W/AttentionInbox:435 · N/AttentionInbox:810 | [A07](#s16) | attention_items, attention_retries | — |
| F269 | Alerts | Native device mute | Fully implemented | Not tested | N/AccountScreen:199 | [A29](#s16) | communication_preferences | — |
| F270 | Alerts | Mentions only | Fully implemented | Not tested | N/AccountScreen:199 | [A29](#s16) | communication_preferences | — |
| F271 | Alerts | Quiet hours | Fully implemented | Not tested | N/AccountScreen:199 | [A29](#s16) | communication_preferences | — |
| F272 | Alerts | Device timezone | Fully implemented | Not tested | N/AccountScreen:199 | [A29](#s16) | communication_preferences | — |
| F273 | Alerts | Per-chat mute | Not implemented | Not tested | N/AccountScreen:199 | [A29](#s16) | — | Device/company scope only |
| F274 | Alerts | Custom message tone | Not implemented | Not tested | N/AccountScreen:199 | [A29](#s16) | — | Device/company scope only |
| F275 | Alerts | Token rotation | Fully implemented | Unable to test | W/webDevice:33 · N/Workspace:582 | [A26](#s16) | communication_devices | §21 provider workers |
| F276 | Alerts | FCM dispatch path | Fully implemented | Unable to test | W/webDevice:33 · N/Workspace:582 | [A26](#s16) | communication_devices | §21 provider workers |
| F277 | Alerts | APNs dispatch path | Fully implemented | Unable to test | W/webDevice:33 · N/Workspace:582 | [A26](#s16) | communication_devices | §21 provider workers |
| F278 | Alerts | Deduplication | Fully implemented | Unable to test | W/webDevice:33 · N/Workspace:582 | [A26](#s16) | communication_devices | §21 provider workers |
| F279 | Alerts | Retry temporary failure | Fully implemented | Unable to test | W/webDevice:33 · N/Workspace:582 | [A26](#s16) | communication_devices | §21 provider workers |
| F280 | Alerts | Retire gone token | Fully implemented | Unable to test | W/webDevice:33 · N/Workspace:582 | [A26](#s16) | communication_devices | §21 provider workers |
| F281 | Alerts | Incoming call push category | Fully implemented | Unable to test | W/webDevice:33 · N/Workspace:582 | [A26](#s16) | communication_devices | §21 provider workers |
| F282 | Alerts | Local external push delivery | Disabled by configuration | Unable to test | W/webDevice:33 · N/Workspace:582 | [A26](#s16) | communication_devices | C02 |
| F283 | Alerts | Cold-start routing | Partially implemented | Unable to test | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | OS dependent |
| F284 | Alerts | Notification deep link | Partially implemented | Unable to test | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | OS dependent |
| F285 | Alerts | Background notification | Partially implemented | Unable to test | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | OS dependent |
| F286 | Alerts | Offline alert delivery | Partially implemented | Unable to test | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | OS dependent |
| F287 | Alerts | Cross-device acknowledgment visibility | Partially implemented | Unable to test | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | communication_inboxes, communication_events, messages | OS dependent |
| F288 | Alerts | Web Push | Not implemented | Not tested | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | — | No consumer identified |
| F289 | Alerts | Desktop background agent | Not implemented | Not tested | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | — | No consumer identified |
| F290 | Alerts | Chat email digest | Not implemented | Not tested | W/ChatMentions:28 · N/Workspace:476 | [A31](#s16) | — | No consumer identified |
| F291 | Work | Acknowledgement request | Fully implemented | Not tested | W/Structured:76 · N/Structured:78 | [A45](#s16) | communication_records, communication_record_revisions, communication_recipients | — |
| F292 | Work | Poll | Fully implemented | Not tested | W/Structured:76 · N/Structured:78 | [A45](#s16) | communication_records, communication_record_revisions, communication_recipients | — |
| F293 | Work | Event RSVP request | Fully implemented | Not tested | W/Structured:76 · N/Structured:78 | [A45](#s16) | communication_records, communication_record_revisions, communication_recipients | — |
| F294 | Work | Decision request | Fully implemented | Not tested | W/Structured:76 · N/Structured:78 | [A45](#s16) | communication_records, communication_record_revisions, communication_recipients | — |
| F295 | Work | Freeze recipient scope | Fully implemented | Not tested | W/Structured:76 · N/Structured:78 | [A45](#s16) | communication_records, communication_record_revisions, communication_recipients | — |
| F296 | Work | Revise structured item and invalidate dependent views | Partially implemented | Not tested | W/Structured:200 · N/Structured:238 | [A46](#s16) | communication_records, communication_record_revisions, communication_recipients | C07 |
| F297 | Work | List records | Fully implemented | Not tested | W/Structured:76 · N/Structured:78 | [A47](#s16) | communication_records, communication_recipients | — |
| F298 | Work | Vote | Fully implemented | Not tested | W/Structured:177 · N/Structured:226 | [A48](#s16) | communication_recipients, communication_records | — |
| F299 | Work | RSVP | Fully implemented | Not tested | W/Structured:177 · N/Structured:226 | [A48](#s16) | communication_recipients, communication_records | — |
| F300 | Work | Acknowledge record | Fully implemented | Not tested | W/Structured:177 · N/Structured:226 | [A48](#s16) | communication_recipients, communication_records | — |
| F301 | Work | Confirm or reject decision | Fully implemented | Not tested | W/Structured:177 · N/Structured:226 | [A48](#s16) | communication_recipients, communication_records | — |
| F302 | Work | Preview intake | Fully implemented | Not tested | W/WorkflowTools:194 · N/PublicationSheet:194 | [A41](#s16) | messages, memberships, departments | — |
| F303 | Work | Publish intake | Fully implemented | Not tested | W/WorkflowTools:208 · N/PublicationSheet:194 | [A40](#s16) | communication_requests | — |
| F304 | Work | List intake | Fully implemented | Not tested | W/WorkflowTools:92 · N/Intake:97 | [A42](#s16) | communication_requests | — |
| F305 | Work | Assign intake to work | Fully implemented | Not tested | W/WorkflowTools:229 · N/Intake:160 | [A43](#s16) | communication_requests, tasks, communication_actions | — |
| F306 | Work | Update intake | Fully implemented | Not tested | W/WorkflowTools:264 · N/Intake:216 | [A44](#s16) | communication_requests | — |
| F307 | Work | Gate resolution | Fully implemented | Not tested | W/WorkflowTools:264 · N/Intake:216 | [A44](#s16) | communication_requests | — |
| F308 | Work | Review work briefing | Fully implemented | Not tested | W/DailyTools:136 · N/Intake:243 | [A50](#s16) | tasks, communication_requests | — |
| F309 | Work | Review declared actions | Fully implemented | Not tested | W/MessageTaskConversion:40 · N/PublicationSheet:138 | [A51](#s16) | communication_bundle_actions, communication_bundles | — |
| F310 | Work | Split message actions | Fully implemented | Not tested | W/WorkflowTools:489 · N/WorkActionDeclaration:46 | [A52](#s16) | communication_bundles, communication_bundle_actions | — |
| F311 | Work | Inspect task sources | Fully implemented | Not tested | W/WorkflowTools:119 · N/LinkedWork:36 | [A53](#s16) | communication_work_sources, messages, tasks | — |
| F312 | Work | Preview task conversion | Fully implemented | Not tested | W/MessageTaskConversion:109 · N/PublicationSheet:228 | [A54](#s16) | messages, communication_actions, memberships | — |
| F313 | Work | Create task from chat | Fully implemented | Not tested | W/MessageTaskConversion:109 · N/PublicationSheet:228 | [A55](#s16) | tasks, attachments, communication_actions, communication_retries, communication_work_sources | — |
| F314 | Work | Copy selected evidence | Fully implemented | Not tested | W/MessageTaskConversion:109 · N/PublicationSheet:228 | [A55](#s16) | tasks, attachments, communication_actions, communication_retries, communication_work_sources | — |
| F315 | Work | Retry publication | Fully implemented | Not tested | W/MessageTaskConversion:109 · N/PublicationSheet:228 | [A55](#s16) | tasks, attachments, communication_actions, communication_retries, communication_work_sources | — |
| F316 | Work | Linked tasks | Fully implemented | Not tested | W/WorkflowTools:95 · N/LinkedWork:31 | [A56](#s16) | communication_work_sources, tasks | — |
| F317 | Work | Preview expense | Fully implemented | Not tested | W/WorkflowTools:183 · N/PublicationSheet:207 | [A32](#s16) | messages, memberships, expenses | — |
| F318 | Work | Create expense draft | Fully implemented | Not tested | W/WorkflowTools:183 · N/PublicationSheet:207 | [A33](#s16) | expenses, expense_receipts, communication_expense_retries, communication_expense_links | — |
| F319 | Work | Inspect linked expenses | Partially implemented | Not tested | W/WorkflowTools:102 | [A34](#s16) | communication_expense_links, expenses | Web caller only |
| F320 | Work | Native reviewed export | Fully implemented | Not tested | W/Connect:1420 · N/ConversationExport:79 | [A49](#s16) | communication_export_audits | — |
| F321 | Work | Audit selected export | Fully implemented | Not tested | W/Connect:1420 · N/ConversationExport:79 | [A49](#s16) | communication_export_audits | — |
| F322 | Work | Browser export of loaded messages | Partially implemented | Not tested | W/Connect:1420 · N/ConversationExport:79 | [A49](#s16) | communication_export_audits | C08 |
| F323 | Assistance | Preview selected sources | Fully implemented | Not tested | W/IntelligencePanel:78 · N/IntelligenceScreen:139 | [A76](#s16) | messages, communication_media, communication_records | — |
| F324 | Assistance | Read capabilities | Fully implemented | Not tested | W/IntelligencePanel:67 · N/IntelligenceScreen:121 | [A79](#s16) | intelligence_jobs domain | — |
| F325 | Assistance | Submit local assistance job | Fully implemented | Not tested | W/IntelligencePanel:227 · N/IntelligenceScreen:302 | [A80](#s16) | intelligence_jobs, intelligence_sources | — |
| F326 | Assistance | List authorized jobs | Fully implemented | Not tested | W/IntelligencePanel:73 · N/IntelligenceScreen:49 | [A81](#s16) | intelligence_jobs | — |
| F327 | Assistance | Read job result | Fully implemented | Not tested | W/useIntelligence:6 · N/intelligenceClient:20 | [A82](#s16) | intelligence_jobs, intelligence_sources | — |
| F328 | Assistance | Cancel job | Fully implemented | Not tested | W/IntelligencePanel:270 · N/IntelligenceScreen:343 | [A83](#s16) | intelligence_jobs | — |
| F329 | Assistance | Review generated task | Fully implemented | Not tested | S/publication:80 | [A77](#s16) | intelligence_jobs, memberships | — |
| F330 | Assistance | Check publication access | Fully implemented | Not tested | W/IntelligenceDraftReview:50 · N/IntelligenceDraftReview:66 | [A78](#s16) | intelligence_jobs, intelligence_publications | — |

<a id="s33"></a>

## 33. Issues and technical debt register

### Confirmed observations

12 findings. P0 critical 0, P1 high 3, P2 medium 7, P3 low 2, P4 improvement 0. Severity is a triage judgment for this scope. C01 and C02 concern the local environment. C03–C11 identify implementation mismatches or limits. Their possible consequences are not claims of observed incidents. C12 records an observed test result.

| Issue ID | Severity | Module | Issue | Evidence | Root cause | Impact | Affected files | Recommended resolution |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C01 | P1 | LAN demo | Browser capture and attachment digest unavailable | Runtime §28, same browser exposes both on loopback | HTTP LAN origin reports insecure context | Shared demo cannot exercise those paths | [W/MediaComposer.tsx:96](frontend/src/communication/MediaComposer.tsx#L96) · [W/Calls.tsx:172](frontend/src/communication/Calls.tsx#L172) | Use an isolated trusted HTTPS demo and show capability checks before capture |
| C02 | P1 | Local services | Calling, file scanning and external alerts lack local dependencies | Configuration §25 and §28, endpoint guards | Demo lacks provider and scanner keys | Green health cannot certify these workflows | [communication_runtime.go:13](backend/platform/communication_runtime.go#L13) · [communication_calls.go:45](backend/platform/communication_calls.go#L45) · [communication_media.go:240](backend/platform/communication_media.go#L240) · [push_providers.go:38](backend/platform/push_providers.go#L38) | Provide separate sandbox readiness checks, keep fail-closed behavior |
| C03 | P2 | Browser calling | Missing incoming prompt, decline and history parity | Source A08 A09 A13, browser filters active | Native-only invitation consumer and timeline | Web users must discover an active call manually | [W/Calls.tsx:272](frontend/src/communication/Calls.tsx#L272) · [N/IncomingCall.tsx:53](mobile/src/IncomingCall.tsx#L53) · [N/ChatCallHistory.tsx:19](mobile/src/ChatCallHistory.tsx#L19) | Surface invitation and history using the existing eligibility contract |
| C04 | P1 | Call lifecycle | Answered call lacks automatic last-leave reconciliation | Source A12 A14, sweeper excludes joined noncreator | Local Leave disconnects, only explicit End terminates normally after answer | A call can stay active with no parties. No stranded instance was measured | [call_jobs.go:130](backend/platform/call_jobs.go#L130) · [communication_calls.go:266](backend/platform/communication_calls.go#L266) · [W/Calls.tsx:221](frontend/src/communication/Calls.tsx#L221) · [N/Calls.tsx:433](mobile/src/Calls.tsx#L433) | Reconcile room occupancy with a reconnect grace period and idempotent termination |
| C05 | P2 | Web unread | Unscoped summaries stop at first 100 rooms | Source A16, fallback zero at filter | Web omits ID batches, server orders by ID and caps response | Unread filter may omit later rooms | [W/Connect.tsx:343](frontend/src/communication/Connect.tsx#L343) · [W/Connect.tsx:478](frontend/src/communication/Connect.tsx#L478) · [communication_controls.go:210](backend/platform/communication_controls.go#L210) · [N/ConnectList.tsx:75](mobile/src/ConnectList.tsx#L75) | Batch loaded IDs and distinguish unknown from zero |
| C06 | P2 | Web call refresh | Missed event omitted from call revision condition | Source §18, Calls reload keyed by revision | Only started and ended match changed hints | Stale active room until another refresh | [W/store.tsx:290](frontend/src/communication/store.tsx#L290) · [W/Calls.tsx:106](frontend/src/communication/Calls.tsx#L106) · [call_jobs.go:168](backend/platform/call_jobs.go#L168) | Handle all terminal hints and test missed transitions |
| C07 | P2 | Structured items | Revision event spelling differs across consumers | Source record_revised vs record_updated | Producer and invalidation/label lists diverged | Dedicated invalidation branch misses this kind and native label may fall back. No data disclosure established | [communication_record_revisions.go:125](backend/platform/communication_record_revisions.go#L125) · [communication_outbox.go:52](backend/platform/communication_outbox.go#L52) · [N/AttentionInbox.tsx:1022](mobile/src/AttentionInbox.tsx#L1022) | Unify event constants and test revision invalidation plus labels |
| C08 | P2 | Browser export | Loaded set can exceed 100, no revision map or retry key | Source A49 rejects more than 100 and conditionally checks revisions | Browser selects all nonremoved loaded IDs | Large selection rejected, retries lack stable audit identity | [W/Connect.tsx:1417](frontend/src/communication/Connect.tsx#L1417) · [communication_exports.go:32](backend/platform/communication_exports.go#L32) · [N/ConversationExport.tsx:79](mobile/src/ConversationExport.tsx#L79) | Add explicit selection, bound it, bind reviewed revisions and reuse a retry key |
| C09 | P2 | Threads | Only newest 100 direct replies returned | Source A19 has no reply cursor | Descending query with hard cap | Older replies unavailable in thread view even when history exists | [communication_controls.go:128](backend/platform/communication_controls.go#L128) · [W/Connect.tsx:496](frontend/src/communication/Connect.tsx#L496) · [N/NativeConversation.tsx:563](mobile/src/NativeConversation.tsx#L563) | Expose bounded older-reply cursor and preserve reader position |
| C10 | P3 | Pins and reactions | No matching unpin control or full reaction results located | Source A17 A19 A23, seven accepted emoji, thumbs-up actions | Clients expose subset of server contract | Limited reversibility and feedback | [communication_controls.go:83](backend/platform/communication_controls.go#L83) · [communication_daily.go:135](backend/platform/communication_daily.go#L135) · [W/Connect.tsx:1255](frontend/src/communication/Connect.tsx#L1255) · [N/ChatControls.tsx:112](mobile/src/ChatControls.tsx#L112) | Expose removal, selected state and accessible counts |
| C11 | P2 | Media quota | Application accepts configured maximum above SQL ceiling | Source 100 MiB option vs 25 MiB constraint | Option validation and PostgreSQL schema diverge | Reservations can fail at insertion above 25 MiB when limit raised. Default aligns | [server.go:186](backend/platform/server.go#L186) · [communication_media.go:139](backend/platform/communication_media.go#L139) · [8_communication_media.up.sql:4](backend/migrations/8_communication_media.up.sql#L4) | Align limits and test boundaries against PostgreSQL |
| C12 | P3 | Test stability | Web conversion test timed out once | Test §31 66/67 then 67/67 | Cause unproven, concurrency differed | Unstable signal under parallel run | [W/MessageTaskConversion.test.tsx:9](frontend/src/components/MessageTaskConversion.test.tsx#L9) | Capture per-step timings and repeat worker matrix before changing timeout |

### Suspected risks · inferred from source, excluded from confirmed counts

| Issue ID | Severity | Module | Issue | Evidence | Root cause | Impact | Affected files | Recommended resolution |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R01 | P1 | Concurrency | Contention with many sockets | Lock and polling paths §28 | Per-room write lock, broad shared locks held during hint writes | Slow subscribers may affect send latency | [communication_access.go:98](backend/platform/communication_access.go#L98) · [communication_stream.go:75](backend/platform/communication_stream.go#L75) | Measure PostgreSQL lock waits before narrowing transactions |
| R02 | P2 | Delivery | Fan-out cost and backlog | §21 and §28 | Repeated candidate checks, provider I/O in transaction | Large companies may see delayed alerts | [communication_outbox.go:114](backend/platform/communication_outbox.go#L114) · [communication_notifications.go:222](backend/platform/communication_notifications.go#L222) | Measure query count and worker lag, preserve reauthorization |
| R03 | P2 | Files | Orphan bytes or inconsistent recovery | Separate SQL and filesystem operations | No cross-store transaction | Storage drift or missing restored files | [media_storage.go:49](backend/platform/media_storage.go#L49) · [media_jobs.go:9](backend/platform/media_jobs.go#L9) · [deploy.sh:169](scripts/deploy.sh#L169) | Reconcile inventory in isolation and exercise paired restores |
| R04 | P2 | Security | Possible signalling URL or metadata retention | Gateway credentials, external proxy unknown | Logging policies outside source boundary | Sensitive metadata exposure if unredacted | [communication_calls.go:232](backend/platform/communication_calls.go#L232) | Verify redaction and deletion policies with synthetic logs |
| R05 | P2 | Public access | Implicit membership becomes explicit on read | Different epoch checks §10 and §21 | Public read, ringing and event eligibility differ | Users may perceive missed alerts or unexpected access | [communication_daily.go:165](backend/platform/communication_daily.go#L165) · [communication_access.go:26](backend/platform/communication_access.go#L26) · [incoming_calls.go:28](backend/platform/incoming_calls.go#L28) | Test read, remove, rejoin and replay in isolated public channels |
| R06 | P3 | UI scale | Growing DOM and message cache | §14 and §28 | Prepending history without browser virtualization | Long sessions may stutter | [W/Connect.tsx:789](frontend/src/communication/Connect.tsx#L789) · [history.ts:153](shared/communication/history.ts#L153) | Profile scroll, anchor, image decode and heap after switching |

### Potential improvements · separate from defects

| Issue ID | Severity | Module | Issue | Evidence | Root cause | Impact | Affected files | Recommended resolution |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| I01 | P4 | Maintainability | Duplicate policies and compatibility paths | A62 alias and shared history legacy handling | Different client generations | Divergence and unclear ownership | [communication_stream.go:29](backend/platform/communication_stream.go#L29) · [history.ts:153](shared/communication/history.ts#L153) | Measure callers before deprecation. Keep compatibility unless proven unused |
| I02 | P4 | Coverage | No current cross-platform evidence for full RTC recovery | Test boundary §31 | Mocks and unavailable provider lab | Release uncertainty | [livekit-browser.mjs:1](verification/runtime/livekit-browser.mjs#L1) · [N/Calls.test.tsx:1](mobile/src/Calls.test.tsx#L1) | Add isolated two-peer desktop and physical-device acceptance runs |

<a id="s34"></a>

## 34. Existing limitations

- **Verification ceiling.** No signed-in browser state, production state, physical phone session, actual file scan, push or two-peer media exchange was observed. Browser and mobile component suites validate selected logic. The supplied HTTP demo cannot exercise the whole stack (§28).
- **Messaging.** Realtime is a hint plus authorized HTTP reconciliation. Read position, inbox acknowledgement and delivery are separate. Memory drafts, bounded threads, limited reactions and partial control parity constrain recovery and feedback (§§8,18,33).
- **Rooms.** Private history, public discovery and explicit invitation eligibility are different. Archive does not erase. No self-service leave or company department-bound channel model was identified (§§9–10).
- **Calls.** An application room is neither proof of current occupancy nor a meeting scheduler. Mobile foreground controls, browser active-room discovery and OS notification hints have different lifetimes. Screen sharing and recovery depend on the client (§§11–13).
- **Operations.** SQL and private media require coordinated storage and recovery. The supplied configurations and a health response cannot establish service redundancy, production capacity, encryption at rest or actual provider delivery (§§20,25,28).
- **Scope.** The negative findings apply to the checked-out product code. External enterprise clients, independently configured infrastructure, runtime-only flags and unpublished deployments are outside the evidence.

<a id="s35"></a>

## 35. Recommendations

These are proposed actions only. None was applied.

| Order | Decision or action | Acceptance evidence to require |
|---|---|---|
| 1 | Separate a trusted HTTPS test origin with synthetic company identities, scanner, private LiveKit, test TURN and isolated notification providers. Keep demo mode identifiable. | Browser capability checks on a second machine, clean and rejected fixture uploads, two-peer audio and video with actual tracks, authorized delivery to lab devices and no production destinations. |
| 2 | Establish a definitive call lifecycle. Agree when a reconnecting, unanswered, declined or empty room ends. | Two browsers plus signed Android and iOS builds. Cover simultaneous rings, answer elsewhere, decline, drop, reconnect, crash, leave, timeout and end. Assert provider roster, device grants, history, UI and no duplicate alerts. |
| 3 | Correct bounded retrieval and revision contracts before styling. | Fixtures with 101+ rooms, replies and loaded export candidates. Assert accurate badges, thread continuity, explicit reviewed selections, duplicate-free retries, revision labels and invalidation. |
| 4 | Test authorization boundaries and recovery. Align media limits. | PostgreSQL permission tests for two companies, public/private transitions, revoked sessions, changed policy during share, scan failure and storage cleanup. Restore into isolation and reconcile metadata and bytes. |
| 5 | Measure contention, worker age, retries and UI cost before changing topology. | Report latency percentiles, query count, lock waits, open subscriptions, slow writes, backlog, memory, dropped frames and provider load with repeatable workloads. Test the initial flaky web case under parallelism. |
| 6 | Consolidate client semantics where appropriate. | Shared fixtures for events, history, roles, controls, inbox state and export. Verify keyboard, screen reader, large text and touch flows separately from SDK logic. |

Preserve the existing API and Go business rules while addressing contract gaps. A new broker, microservice split or replacement call provider would require measured evidence and a separate decision.

<a id="s36"></a>

## 36. Investigation coverage and unverified areas

### Investigation checklist

- [x] 1. Determine checkout, entry points, shared dependencies, manifests and operational scope (§§2–6).
- [x] 2. Trace browser, Android and iOS component paths and inventory controls (§§7–14,24,30,32).
- [x] 3. Map route registrations, schemas, SQL declarations and migration parity (§§15–17).
- [x] 4. Trace messages, hints, replay, calls, gateway and provider boundaries (§§8–13,18,26–27).
- [x] 5. Inspect session, role, membership, media, delivery and revocation paths (§§19–22).
- [x] 6. Map adjacent work modules, clients, infrastructure and deployment dependencies (§§23–25).
- [x] 7. Execute safe anonymous probes and existing isolated tests, separate discovery-only cases (§§28,31).
- [x] 8. Assess failure paths, evidence confidence, performance and limitations (§§28–35).
- [x] 9. Consolidate the report, diagrams and traceability into one document.
- [x] 10. Repeat discovery and check registers, references and working-tree scope.

The first pass selected 390 source, configuration and verification paths. A follow-up search traced relative imports and related UI, lifecycle, provider and event terms. It added 25 paths, including captureOwner, IntelligenceLauncher, shell styles, confirmation, keyboard and feedback components. A final filename check added AttentionInbox.filter.test.tsx. The 40 contributing forward migrations are counted separately. Tests touching adjacent workflows are indexed without assuming a Connect assertion. Historical operator documents, duplicate SQL mirrors, generated assets and installed library files are excluded from the indexed count.

### Open validation gates

- [ ] Authenticated desktop and phone-width website walkthrough against isolated accounts. Opening chat may advance read state, so anonymous probing stopped at login.
- [ ] Android and iOS sign-in, permissions, deep links, hardware, accessibility and app lifecycle. Physical connection was skipped at the user's request.
- [ ] RTC media, gateway expiry, NAT/relay, participant cleanup, cross-device invitation behavior and provider recovery.
- [ ] External push receipt, OS alerts, scanner, retention, storage recovery and authorized file handling.
- [ ] PostgreSQL transactions, load, concurrency, proxy, certificate, logging, failover and restore checks on an isolated stack. No migration, deployment or production access.
- [ ] Repeated parallel browser test stability, long sessions and end-to-end acceptance flows. No coverage percentage derived from the subset.

<a id="s37"></a>

## 37. Final technical assessment

**Retain the core and verify the operational boundaries before relying on full parity.** The two clients can share the current Go application, database and provider gateway. The strongest reusable parts are the private history boundary, idempotent send, ordered replay, revision-aware work conversion and explicit publication policy. They support a redesigned frontend. The shared engine already limits divergence in history and drafts.

Call media is independent of ordinary chat delivery. Call eligibility, lifecycle, signals, identity, notifications and history depend on conversation state. A message can succeed while a call, file or push path fails. The highest-priority checks are trusted browser access, service readiness and last-participant reconciliation. The first two are local environment findings. The third is a lifecycle gap in source.

Parallel presentation code, event-name lists and transactional fan-out deserve focused review. Existing evidence supports continued development on this architecture. It cannot certify capacity, reliable live audio/video, production readiness or complete Android and iOS parity. [Issue evidence](#s33) · [Next checks](#s35)

<a id="s38"></a>

## 38. Source-code reference index

**456 distinct repository paths** in the investigation register. This section indexes 265 source, configuration and script files (249 Go, JS, TS and CSS paths plus 16 supporting files). [§31](#s31) indexes 151 test and verification files. [§17](#s17) indexes 40 contributing forward SQL files. These counts describe dependency and symbol discovery, with targeted line inspection of relevant code. They do not imply every line in every adjacent module was audited.

The file links target the first listed symbol or file start. Numbers after symbols are declaration lines at the recorded commit. Includes top-level functions, types and selected exports. Anonymous components, closures, methods inside TypeScript objects and generated code are not independently indexed. Use [§6](#s6) for responsibilities, [§16](#s16) for exact caller → handler pairs and [§18](#s18) for event writers.

### Go service and platform

| Path | Responsibility | Symbols and lines |
| --- | --- | --- |
| [backend/cmd/migrate/main.go:16](backend/cmd/migrate/main.go#L16) | Process entry | main:16 |
| [backend/cmd/server/main.go:27](backend/cmd/server/main.go#L27) | Process entry | envBool:27, fatal:38, main:39, run:44, schedule:213, spa:232 |
| [backend/go.mod:1](backend/go.mod#L1) | Go dependencies | See file entry |
| [backend/platform/attempt_limits.go:23](backend/platform/attempt_limits.go#L23) | Go platform | loginAttempt:23, attemptLimiter:28, newAttemptLimiter:34, current:38, take:49, blocked:70, refund:77, reset:86, tooManyAttempts:92, clientAddress:99, trustedProxy:126, ParseTrustedProxies:137 |
| [backend/platform/attention.go:10](backend/platform/attention.go#L10) | Go platform | attentionRoutes:10, attentionMissing:19, listAttention:23, getAttention:130 |
| [backend/platform/attention_access.go:14](backend/platform/attention_access.go#L14) | Go platform | currentAttentionActorLocked:14, taskAttentionReviewAuthority:43, taskAttentionReviewer:46, attentionSource:49, attentionSourceForReplay:54, projectAttentionSource:57, attentionCanRoute:215, checkAttentionRoute:218, getPublishedIntake:262, getAttentionRecord:287, openAttentionTarget:321 |
| [backend/platform/attention_jobs.go:11](backend/platform/attention_jobs.go#L11) | Go platform | attentionClock:11, attentionAllowed:18, nextAttentionWindow:63, RunAttention:125, scheduleAttentionReminder:358, cancelAttentionStage:376, deferAttentionAttempt:382 |
| [backend/platform/attention_models.go:6](backend/platform/attention_models.go#L6) | Go platform | AttentionItem:6, AttentionRetry:36, AttentionPreference:47, AttentionReminder:61, AttentionView:77, AttentionTransitionInput:99, AttentionDelivery:109 |
| [backend/platform/attention_preferences.go:10](backend/platform/attention_preferences.go#L10) | Go platform | attentionPreference:10, getAttentionPreferences:18, patchAttentionPreferences:34 |
| [backend/platform/attention_producers.go:10](backend/platform/attention_producers.go#L10) | Go platform | attentionForMember:10, supersedeAttention:13, syncTaskAttention:23, syncExpenseAttention:76, syncRecordAttention:102, syncIntakeAttention:156, bookmarkOccurrence:177, syncBookmarkAttention:180, deadlineFingerprint:206, ensureDeadlineAttention:209, rootAttentionOccurrence:214 |
| [backend/platform/attention_push.go:16](backend/platform/attention_push.go#L16) | Go platform | AttentionPush:16, RunAttentionPush:40, authorizeAttentionPush:132, finishAttentionPush:248 |
| [backend/platform/attention_reconcile.go:12](backend/platform/attention_reconcile.go#L12) | Go platform | ReconcileAttention:12 |
| [backend/platform/attention_scopes.go:10](backend/platform/attention_scopes.go#L10) | Go platform | attentionCandidates:10 |
| [backend/platform/attention_transitions.go:13](backend/platform/attention_transitions.go#L13) | Go platform | ensureAttentionItem:13, decodeAttentionTransition:49, transitionAttention:94, attentionCanRouteReplay:188, prepareAttentionRouteTarget:197 |
| [backend/platform/auth.go:24](backend/platform/auth.go#L24) | Go platform | passwordHash:24, passwordMatches:35, validatePassword:55, validEmail:61, hashToken:65, authenticate:66, sessionFor:85, login:90, session:191, logout:216, changePassword:246, Bootstrap:306, ResetPassword:350, RecoverAccount:356, auditName:417 |
| [backend/platform/call_jobs.go:11](backend/platform/call_jobs.go#L11) | Go platform | CommunicationCallJob:11, enqueueCallJob:23, RunCallCleanup:26, RunCallRevocations:74, RunMissedCalls:128 |
| [backend/platform/call_provider.go:17](backend/platform/call_provider.go#L17) | Go platform | liveKitClaims:17, signCallToken:27, parseCallToken:38, liveKitAdmin:69 |
| [backend/platform/chat_collections.go:10](backend/platform/chat_collections.go#L10) | Go platform | chatCollectionState:10, chatCollection:45, chatNamedOwnerIntent:75, chatMatchWorkingOwner:122, chatMatchOwnerTasks:139, chatCollectionIntent:168, chatCollectionSubject:241, chatCollectionStateFor:317, ownerTasks:331, chatProjectStatusLabel:395, chatUnsupportedProjectCount:410 |
| [backend/platform/collaboration.go:17](backend/platform/collaboration.go#L17) | Go platform | addComment:17, addTime:69, nudge:132, safeFileName:170, uploadType:185, upload:215, download:275, readNotifications:298 |
| [backend/platform/communication_access.go:11](backend/platform/communication_access.go#L11) | Go platform | conversationScope:11, conversationAccess:26, lockCommunicationRow:76, withCommunicationTransaction:85, canPost:159, canManage:162, revokeCompanyConversations:166 |
| [backend/platform/communication_bundles.go:8](backend/platform/communication_bundles.go#L8) | Go platform | CommunicationBundle:8, CommunicationBundleAction:19, createCommunicationBundle:29, listCommunicationActions:96 |
| [backend/platform/communication_calls.go:13](backend/platform/communication_calls.go#L13) | Go platform | CommunicationCall:13, CommunicationCallGrant:26, callsConfigured:42, createCall:45, callScope:88, callToken:97, authorizeCallGrant:169, withAuthorizedCallGrant:172, callGateway:232, endCall:295, callRoutes:338, listCalls:348 |
| [backend/platform/communication_controls.go:12](backend/platform/communication_controls.go#L12) | Go platform | CommunicationBlock:12, CommunicationPin:17, blockCommunicationUser:25, pinCommunicationMessage:61, listCommunicationPins:99, communicationThread:115, verifyMentions:141, communicationAttention:170, communicationControlRoutes:235 |
| [backend/platform/communication_conversion.go:10](backend/platform/communication_conversion.go#L10) | Go platform | CommunicationAction:10, CommunicationRetry:19, CommunicationWorkSource:27, ConversionInput:36, conversionTransaction:55, verifyConversionSources:82, taskAudience:160, previewTaskConversion:175, convertMessageToTask:240, conversationWorkLinks:382 |
| [backend/platform/communication_daily.go:11](backend/platform/communication_daily.go#L11) | Go platform | CommunicationBookmark:11, CommunicationReaction:19, searchCommunication:27, saveCommunicationMessage:59, listSavedCommunication:99, reactCommunication:127, readCommunication:165, dailyCommunicationRoutes:199 |
| [backend/platform/communication_devices.go:13](backend/platform/communication_devices.go#L13) | Go platform | CommunicationDevice:13, CommunicationPreference:25, sessionToken:35, registerDevice:44, devicePreferences:97, communicationInbox:134, nativeLoginCapture:177, Header:183, WriteHeader:184, Write:185, mobileLogin:191, deviceRoutes:212, listDevices:224, revokeDevice:248 |
| [backend/platform/communication_exports.go:10](backend/platform/communication_exports.go#L10) | Go platform | CommunicationExportAudit:10, exportSelectedCommunication:20, publishedWorkBriefing:94 |
| [backend/platform/communication_finance.go:11](backend/platform/communication_finance.go#L11) | Go platform | CommunicationExpenseLink:11, CommunicationExpenseRetry:19, expenseConversionInput:26, makeCommunicationExpense:31, previewExpenseConversion:52, convertMessageToExpense:92, conversationExpenseLinks:207, communicationFinanceRoutes:251 |
| [backend/platform/communication_media.go:21](backend/platform/communication_media.go#L21) | Go platform | MessageImage:21, MessageRecording:26, CommunicationMedia:33, mediaType:51, recordingType:75, media:98, eligibleCommunicationMedia:102, reserveMedia:125, uploadMedia:193, finalizeMedia:239, downloadMedia:308, previewCommunicationMedia:312, serveCommunicationMedia:316, mediaRoutes:366 |
| [backend/platform/communication_models.go:4](backend/platform/communication_models.go#L4) | Go platform | Conversation:4, ConversationMember:23, ConversationInterval:34 |
| [backend/platform/communication_notifications.go:15](backend/platform/communication_notifications.go#L15) | Go platform | PushHint:15, PushSender:24, retirePushRegistration:34, CommunicationPush:41, quietAttention:52, RunCommunicationPush:72, finishPush:265, ackCommunicationInbox:268, collapseClaimedPushes:300 |
| [backend/platform/communication_outbox.go:10](backend/platform/communication_outbox.go#L10) | Go platform | CommunicationEvent:10, CommunicationOutbox:22, CommunicationAudience:31, CommunicationInbox:37, appendCommunicationEvent:47, appendCommunicationEventWithCall:51, RunCommunicationOutbox:80, captureCommunicationAudience:188, migrateCommunicationAudience:211 |
| [backend/platform/communication_projection.go:8](backend/platform/communication_projection.go#L8) | Go platform | communicationWorkAccess:8, conversationTaskSources:35 |
| [backend/platform/communication_record_revisions.go:9](backend/platform/communication_record_revisions.go#L9) | Go platform | CommunicationRecordRevision:9, recordSnapshot:21, editCommunicationRecord:24 |
| [backend/platform/communication_requests.go:9](backend/platform/communication_requests.go#L9) | Go platform | CommunicationRequest:9, canReadIntake:28, canTriageIntake:31, communicationRequestInput:35, previewCommunicationRequest:46, createCommunicationRequest:102, listCommunicationRequests:170, assignCommunicationRequest:196, patchCommunicationRequest:285, intakeRoutes:343 |
| [backend/platform/communication_retention.go:9](backend/platform/communication_retention.go#L9) | Go platform | RunMessageRetention:9 |
| [backend/platform/communication_runtime.go:13](backend/platform/communication_runtime.go#L13) | Go platform | ConfigureCommunication:13, RunCommunicationWorker:65 |
| [backend/platform/communication_stream.go:13](backend/platform/communication_stream.go#L13) | Go platform | communicationOriginAllowed:13, streamCommunication:29 |
| [backend/platform/communication_structured.go:9](backend/platform/communication_structured.go#L9) | Go platform | CommunicationRecord:9, CommunicationRecipient:28, createCommunicationRecord:38, record:162, respondCommunicationRecord:173, listCommunicationRecords:242, structuredRoutes:263 |
| [backend/platform/communication_sync.go:10](backend/platform/communication_sync.go#L10) | Go platform | communicationCursor:10, makeCommunicationCursor:20, parseCommunicationCursor:24, listMessages:41, syncCommunication:79 |
| [backend/platform/conversations.go:12](backend/platform/conversations.go#L12) | Go platform | createConversation:12, conversationListCursor:117, conversationListQuery:119, projectDMPeer:125, listConversations:132, getConversation:205, patchConversation:235, changeConversationMember:282, communicationRoutes:365, messageRoutes:391, reopenDepartedDM:404 |
| [backend/platform/development_models.go:3](backend/platform/development_models.go#L3) | Go platform | DevelopmentFields:3, DevelopmentPlan:15, DevelopmentReview:24, DevelopmentCompetency:34, DevelopmentPilot:38, developmentCatalog:48 |
| [backend/platform/email.go:24](backend/platform/email.go#L24) | Go platform | EmailMessage:24, Mailer:31, EmailOutbox:38, TableName:52, enqueueEmail:58, openEmailBody:77, RunEmailOutbox:94, smtpMailer:147, Send:151, envelopeAddress:205, renderEmail:212, logMailer:231, Send:233, ConfigureEmail:240 |
| [backend/platform/finance_mutations.go:9](backend/platform/finance_mutations.go#L9) | Go platform | authorizeExpenseCreation:9, authorizeExpenseResults:47, prepareExpenseCreate:66, prepareExpenseReviewedFields:69, insertExpenseDraft:83, prepareExpenseDraftPatch:97, commitExpenseDraftPatch:119 |
| [backend/platform/goal_evidence.go:15](backend/platform/goal_evidence.go#L15) | Go platform | goalEvidenceSource:15, lockGoalEvidenceSources:22, loadGoalEvidenceSource:40, goalEvidenceAuthority:127, bindGoalEvidence:149, authorizeStoredGoalEvidence:166, projectGoalEvidence:184, goalEvidencePreview:200, goalEvidenceOptions:230, goalOtherEvidenceOptions:302 |
| [backend/platform/incoming_calls.go:13](backend/platform/incoming_calls.go#L13) | Go platform | CommunicationCallDecline:13, callRingRemaining:18, incomingCallEligible:28, incomingCalls:44, declineCall:95 |
| [backend/platform/intelligence_invalidation.go:10](backend/platform/intelligence_invalidation.go#L10) | Go platform | invalidateIntelligenceOwner:10, invalidateIntelligenceConversation:17, invalidateIntelligenceBusinessSource:59 |
| [backend/platform/intelligence_jobs.go:11](backend/platform/intelligence_jobs.go#L11) | Go platform | intelligenceOriginalAuthority:11, loadIntelligenceManifest:17, intelligenceAvailable:32, intelligenceEnqueue:42, retireIntelligenceJob:143 |
| [backend/platform/intelligence_models.go:8](backend/platform/intelligence_models.go#L8) | Go platform | IntelligenceOperation:8, IntelligenceSourceRequest:12, IntelligenceSelection:23, IntelligenceOptIn:28, IntelligenceEnqueue:32, ProviderIdentity:38, BoundIntelligenceSource:44, IntelligenceRoot:63, SourceManifest:70, SourceCheckMode:75, IntelligenceJob:82, IntelligenceSource:110, IntelligencePublication:118, IntelligenceResult:132, IntelligenceSegment:145, IntelligenceClaim:151, IntelligenceCandidate:156, IntelligenceExplanation:168, IntelligenceJobView:175 |
| [backend/platform/intelligence_publication.go:11](backend/platform/intelligence_publication.go#L11) | Go platform | IntelligenceBasis:11, flattenIntelligenceManifest:18, intelligencePublicationManifest:48, intelligencePublicationScope:87, intelligenceReviewedHash:128, intelligencePublicationAccess:144, intelligencePublicationFirstWrite:154, recordIntelligencePublication:170, conversionIntelligenceMessages:188, intelligenceTaskPreview:195, intelligenceExpenseAudience:250, intelligenceIntakeAudience:262, intelligencePublicationView:274, intelligencePublicationCurrent:306 |
| [backend/platform/intelligence_runtime.go:15](backend/platform/intelligence_runtime.go#L15) | Go platform | IntelligenceLease:15, withIntelligenceWorkerFence:21, claimIntelligence:33, checkIntelligenceLease:81, runIntelligenceLease:99, runIntelligenceLeaseAdmitted:107, commitIntelligenceResult:207, failIntelligenceLease:234, RunIntelligenceWorker:268, RunIntelligenceMaintenance:323, lockIntelligenceCompany:394, withIntelligenceAccessTransaction:401 |
| [backend/platform/intelligence_sources.go:17](backend/platform/intelligence_sources.go#L17) | Go platform | intelligenceError:17, intelligenceHash:20, intelligenceSourceKey:39, normalizedIntelligenceSelection:43, inOperation:94, inString:97, containsString:98, hashIntelligenceIntent:106, earlierIntelligenceExpiry:119, captureIntelligenceSources:126, captureIntelligenceSource:196, intelligenceReportRoots:508, authorizeIntelligenceSources:525, intelligencePublicSources:580, intelligenceSelectionPreview:587 |
| [backend/platform/intelligence_whisper.go:19](backend/platform/intelligence_whisper.go#L19) | Go platform | LocalWhisper:19, intelligenceCommand:24, Transcribe:46, transcribeIntelligence:68, sweepIntelligenceScratch:193 |
| [backend/platform/media_jobs.go:9](backend/platform/media_jobs.go#L9) | Go platform | RunMediaCleanup:9 |
| [backend/platform/media_storage.go:16](backend/platform/media_storage.go#L16) | Go platform | MediaStore:16, MediaScanner:25, FileMediaStore:28, NewFileMediaStore:32, path:49, Put:55, Open:88, Delete:102, ClamAVScanner:115, Scan:117 |
| [backend/platform/messages.go:14](backend/platform/messages.go#L14) | Go platform | Message:14, MessageRevision:35, SendMessageInput:44, payloadHash:53, validateMessageBody:58, scopedMessage:64, projectMessage:72, addInlineMedia:102, sendMessage:109, editMessage:200 |
| [backend/platform/mfa.go:22](backend/platform/mfa.go#L22) | Go platform | UserMFA:22, MFARecovery:29, totpCode:35, mfaCipher:49, encryptMFA:59, decryptMFA:70, consumeMFACode:80, withMFAAccount:110, mfaStatus:123, mfaSetup:135, mfaConfirm:178, mfaDisable:222, mfaRoutes:263 |
| [backend/platform/models.go:5](backend/platform/models.go#L5) | Go platform | Company:5, User:20, Membership:29, Person:43, Department:59, Project:68, ChecklistItem:85, Task:90, Comment:132, TimeEntry:140, Attachment:150, Goal:161, Activity:180, Notification:189, SessionRecord:201, TableName:209, AutomationRecord:211, Session:216, WorkspaceData:220 |
| [backend/platform/notification_history.go:11](backend/platform/notification_history.go#L11) | Go platform | notificationHistoryRoutes:11, notificationReadQuery:15, notificationCounts:22, countNotifications:27, notificationSnapshotBasis:38, notificationSnapshot:42, notificationHistory:54 |
| [backend/platform/offboarding.go:12](backend/platform/offboarding.go#L12) | Go platform | globalOffboard:12 |
| [backend/platform/organization.go:19](backend/platform/organization.go#L19) | Go platform | readFields:19, applyFields:37, finite:47, validateCompany:48, createCompany:69, patchCompany:129, departmentExists:178, validateDepartmentDetails:186, saveDepartment:196, validateMember:267, addPerson:300, lockCompany:394, patchPerson:401, saveProject:447, validateProjectTeam:558, validateProject:572, commitProjectRevision:605, commitDepartmentRevision:615 |
| [backend/platform/people_departure.go:12](backend/platform/people_departure.go#L12) | Go platform | DepartureReplacement:12, DepartureCandidate:19, DepartureItemView:26, DepartureRequirement:36, DeparturePreviewView:42, departureSource:59, departureManifest:65, CompanyDeparture:71, DepartureTransfer:87, departureAuthority:100, departureCandidateScope:119, departureField:125, departureEligible:138, departureInventory:202, peopleDeparturePreview:448, peopleDeparturePreviewRead:518 |
| [backend/platform/people_handover.go:11](backend/platform/people_handover.go#L11) | Go platform | preparedTaskHandover:11, preparedGoalHandover:15, preparedProjectHandover:16, preparedMilestoneHandover:17, preparedDepartmentHandover:18, preparedDeparture:19, prepareDeparture:30, commitDeparture:212, commitDepartureExpenseRoute:305, authorizeDepartureResult:327, peopleDepartureApply:372 |
| [backend/platform/people_onboarding.go:15](backend/platform/people_onboarding.go#L15) | Go platform | peopleSessionEffect:15, peopleGrants:18, authorizeOnboardingSources:43, scopedPeoplePreview:71, loadOnboardingManifest:81, onboardingPreviewView:88, peopleOnboardingPreview:101, proposedOnboardingMember:213, authorizeOnboardingApplication:217, peopleOnboardingApply:246 |
| [backend/platform/permission_revocation.go:9](backend/platform/permission_revocation.go#L9) | Go platform | SessionRevocationScope:9, revokePrincipalSessionsLocked:19, revokeSessionCapabilitiesLocked:59, lockAccountWriter:111, fenceSessionUser:133, invalidatePeopleOutputs:146, prelockPeopleRevocationSources:208, prelockPrincipalCalls:215, cleanExpiredSessions:222 |
| [backend/platform/permissions.go:12](backend/platform/permissions.go#L12) | Go platform | access:12, leadership:21, rank:22, access:43, ownsScope:77, inDepartment:107, canReadProjectByMembership:110, canRead:113, canWrite:125, canStructure:140, canEditTaskDefinition:143, canCreate:146, activeUser:160, scopedTask:164, withAccessTransaction:181, withPeopleAccessTransaction:197, withCompanyAccessFence:200, withCompanyAccessFenceUsing:205, unauthenticated:286, validCurrentSession:287 |
| [backend/platform/project_chat.go:49](backend/platform/project_chat.go#L49) | Go platform | projectChatSource:49, projectChatResponse:55, projectChatSnapshot:63, projectChatRouter:72, projectChat:76, chatQuestion:126, readChatQuestion:132, loadProjectChat:148, normalizeChatQuestion:178, projectChatIntent:189, routeProjectChat:254, projectChatModeAllowed:262, chatOwnerRouter:274, chatOwnerSelectionAllowed:278, routeChatOwner:282, routeChat:322, answer:355, peopleAnswer:428, matches:474, sources:511, source:519, projectChatDate:539, projectChatOwner:546, projectChatStatus:553, projectChatNoun:560 |
| [backend/platform/push_providers.go:27](backend/platform/push_providers.go#L27) | Go platform | NativePushProviders:27, nativePushFromEnvironment:38, nativePushData:96, nativePushTitle:108, Send:153 |
| [backend/platform/report_question_ollama.go:23](backend/platform/report_question_ollama.go#L23) | Go platform | ReportOllamaProfile:23, reportOllama:31, NewReportOllama:44, reportOllamaAddress:84, call:91, ProposeReportQuestion:122, ProposeProjectQuestion:127, ProposeChatOwnerQuestion:136, ProposeWorkspaceQuestion:142, propose:156 |
| [backend/platform/report_runtime.go:18](backend/platform/report_runtime.go#L18) | Go platform | ConfigureReports:18, RunReportDelivery:39, RunReportCleanup:94, sweepReportOrphans:142, RunReportWorker:195, WorkerLifecycle:255, StartBackgroundWorkers:260, Stop:272 |
| [backend/platform/reports.go:10](backend/platform/reports.go#L10) | Go platform | taskReport:10 |
| [backend/platform/server.go:24](backend/platform/server.go#L24) | Go platform | Options:24, Server:70, apiError:92, RowError:98, Error:103, invalid:104, denied:105, missing:108, conflict:111, newID:114, nowString:121, Migrate:122, New:146, endpoint:222, route:224, routes:251, ServeHTTP:365, writeError:404, respond:420, ok:425, decode:432, audit:445, notification:448, validDate:454, in:461, clean:469, person:470 |
| [backend/platform/tasks.go:17](backend/platform/tasks.go#L17) | Go platform | makeTask:17, validateTask:34, validateTaskWithGraph:35, validateTaskGraph:159, completionReady:209, setWorkflow:226, nextCode:252, insertTask:266, createTask:292, structuralChanged:371, patchTask:374, importTasks:411, reviewTask:503 |
| [backend/platform/workspace.go:8](backend/platform/workspace.go#L8) | Go platform | companies:8, bootstrap:19, workspace:22, readWorkspace:25 |
| [backend/platform/workspace_chat.go:17](backend/platform/workspace_chat.go#L17) | Go platform | workspaceChatDestination:17, workspaceChatRouter:61, workspaceChat:65, workspaceChatModeAllowed:131, workspaceChatIntent:141, workspaceChatView:223, workspaceChatAnswer:232, workspaceChatTasks:321, personalOrToday:340, chatDestination:408, chatAnswer:412, chatClarify:416, chatResultCaption:420, chatList:427, chatProjects:437, chatPeople:504 |
| [backend/platform/workspace_chat_domains.go:11](backend/platform/workspace_chat_domains.go#L11) | Go platform | chatFinance:11, chatBudgets:61, chatGoals:81, chatRequests:97, chatWorkload:110, chatInbox:137, chatConnect:173 |

### Website

| Path | Responsibility | Symbols and lines |
| --- | --- | --- |
| [frontend/package.json:1](frontend/package.json#L1) | Runtime and test packages | See file entry |
| [frontend/public/sw.js:1](frontend/public/sw.js#L1) | Build, configuration or operations | See file entry |
| [frontend/scripts/lanReload.ts:7](frontend/scripts/lanReload.ts#L7) | Build, configuration or operations | isInside:7, lanReload:12 |
| [frontend/scripts/verify-preview.mjs:14](frontend/scripts/verify-preview.mjs#L14) | Build, configuration or operations | check:14, until:32 |
| [frontend/src/App.tsx:176](frontend/src/App.tsx#L176) | Browser interface or adapter | readSignInEmail:176, rememberSignInEmail:184, hashView:193, Login:199, App:537, WorkspaceApp:549 |
| [frontend/src/communication/Calls.tsx:29](frontend/src/communication/Calls.tsx#L29) | Browser interface or adapter | VideoStage:29, CallVideoTile:41, Calls:58 |
| [frontend/src/communication/ChatPicture.tsx:3](frontend/src/communication/ChatPicture.tsx#L3) | Browser interface or adapter | ChatPicture:3 |
| [frontend/src/communication/ChatRecording.tsx:6](frontend/src/communication/ChatRecording.tsx#L6) | Browser interface or adapter | RecordingProps:6, ChatRecording:13, ChatVideo:17 |
| [frontend/src/communication/ChatVoiceNote.tsx:13](frontend/src/communication/ChatVoiceNote.tsx#L13) | Browser interface or adapter | readWaveform:13, ChatVoiceNote:26 |
| [frontend/src/communication/Composer.tsx:25](frontend/src/communication/Composer.tsx#L25) | Browser interface or adapter | Composer:25 |
| [frontend/src/communication/Connect.css:1](frontend/src/communication/Connect.css#L1) | Layout and visual states | See file entry |
| [frontend/src/communication/Connect.tsx:75](frontend/src/communication/Connect.tsx#L75) | Browser interface or adapter | Panel:75, messageText:76, Connect:80, ConnectView:123, TextAction:1461 |
| [frontend/src/communication/ConversationSettings.tsx:13](frontend/src/communication/ConversationSettings.tsx#L13) | Browser interface or adapter | ConversationSettings:13 |
| [frontend/src/communication/DailyTools.tsx:11](frontend/src/communication/DailyTools.tsx#L11) | Browser interface or adapter | DailyTools:11 |
| [frontend/src/communication/MediaComposer.tsx:21](frontend/src/communication/MediaComposer.tsx#L21) | Browser interface or adapter | MediaComposer:21 |
| [frontend/src/communication/NewConversation.tsx:8](frontend/src/communication/NewConversation.tsx#L8) | Browser interface or adapter | NewConversation:8 |
| [frontend/src/communication/Structured.tsx:38](frontend/src/communication/Structured.tsx#L38) | Browser interface or adapter | Structured:38 |
| [frontend/src/communication/WorkflowTools.tsx:28](frontend/src/communication/WorkflowTools.tsx#L28) | Browser interface or adapter | WorkflowTools:28 |
| [frontend/src/communication/api.ts:3](frontend/src/communication/api.ts#L3) | Browser interface or adapter | communicationRequest:3, streamURL:11 |
| [frontend/src/communication/drafts.ts:1](frontend/src/communication/drafts.ts#L1) | Browser interface or adapter | See file entry |
| [frontend/src/communication/history.ts:1](frontend/src/communication/history.ts#L1) | Browser interface or adapter | See file entry |
| [frontend/src/communication/store.tsx:12](frontend/src/communication/store.tsx#L12) | Browser interface or adapter | useCommunication:12 |
| [frontend/src/communication/types.ts:3](frontend/src/communication/types.ts#L3) | Browser interface or adapter | Conversation:3, Message:19, Member:37 |
| [frontend/src/communication/webDevice.ts:10](frontend/src/communication/webDevice.ts#L10) | Browser interface or adapter | storedWebDevice:10, remember:19, registerWebDevice:29, useSignedInUserId:50 |
| [frontend/src/components/AttentionInbox.tsx:45](frontend/src/components/AttentionInbox.tsx#L45) | Browser interface or adapter | kindTone:45, formatInstant:51, AttentionInbox:58, AttentionAction:346 |
| [frontend/src/components/AttentionPreferences.tsx:16](frontend/src/components/AttentionPreferences.tsx#L16) | Browser interface or adapter | AttentionPreferences:16 |
| [frontend/src/components/AttentionSource.tsx:10](frontend/src/components/AttentionSource.tsx#L10) | Browser interface or adapter | AttentionSource:10 |
| [frontend/src/components/ChatMentions.tsx:7](frontend/src/components/ChatMentions.tsx#L7) | Browser interface or adapter | ChatUpdate:7, ChatMentions:16 |
| [frontend/src/components/ConfirmationDialog.tsx:16](frontend/src/components/ConfirmationDialog.tsx#L16) | Browser interface or adapter | Confirm:16, Pending:17, useConfirmation:21, ConfirmationProvider:25 |
| [frontend/src/components/DeviceSessions.tsx:18](frontend/src/components/DeviceSessions.tsx#L18) | Browser interface or adapter | DeviceSessions:18 |
| [frontend/src/components/GlobalOffboarding.tsx:14](frontend/src/components/GlobalOffboarding.tsx#L14) | Browser interface or adapter | GlobalOffboarding:14 |
| [frontend/src/components/GoalEvidencePicker.tsx:6](frontend/src/components/GoalEvidencePicker.tsx#L6) | Browser interface or adapter | Option:6, GoalEvidencePicker:7, BoundEvidence:204 |
| [frontend/src/components/GoalHistory.tsx:4](frontend/src/components/GoalHistory.tsx#L4) | Browser interface or adapter | GoalHistory:4 |
| [frontend/src/components/GrowthHub.tsx:29](frontend/src/components/GrowthHub.tsx#L29) | Browser interface or adapter | GrowthHub:29, Home:33, Detail:133, Editor:254, Review:530 |
| [frontend/src/components/HistoricalReports.tsx:35](frontend/src/components/HistoricalReports.tsx#L35) | Browser interface or adapter | HistoricalReports:35 |
| [frontend/src/components/IntelligenceDraftReview.tsx:25](frontend/src/components/IntelligenceDraftReview.tsx#L25) | Browser interface or adapter | IntelligenceDraftReview:25 |
| [frontend/src/components/IntelligenceLauncher.tsx:10](frontend/src/components/IntelligenceLauncher.tsx#L10) | Browser interface or adapter | IntelligenceLauncher:10 |
| [frontend/src/components/IntelligencePanel.tsx:37](frontend/src/components/IntelligencePanel.tsx#L37) | Browser interface or adapter | IntelligencePanel:37 |
| [frontend/src/components/IntelligenceResult.tsx:8](frontend/src/components/IntelligenceResult.tsx#L8) | Browser interface or adapter | IntelligenceResult:8 |
| [frontend/src/components/IntelligenceSelection.tsx:9](frontend/src/components/IntelligenceSelection.tsx#L9) | Browser interface or adapter | IntelligenceChoice:9, IntelligenceSelection:13 |
| [frontend/src/components/MeasuredGoals.tsx:38](frontend/src/components/MeasuredGoals.tsx#L38) | Browser interface or adapter | MeasuredGoals:38, GoalStatus:159, goalStatus:160, formatValue:170, GoalMeter:173, GoalCard:203, GoalPanel:245, StableMetadata:460 |
| [frontend/src/components/MessageTaskConversion.tsx:21](frontend/src/components/MessageTaskConversion.tsx#L21) | Browser interface or adapter | MessageTaskConversion:21 |
| [frontend/src/components/ProjectChat.tsx:29](frontend/src/components/ProjectChat.tsx#L29) | Browser interface or adapter | Answer:29, ChatDestination:37, mentionAt:52, hasPersonMention:64, normalizedName:72, WorkspaceChatLauncher:76, ProjectChat:170, ProjectSelector:202, Conversation:230 |
| [frontend/src/components/ReportQuestions.tsx:41](frontend/src/components/ReportQuestions.tsx#L41) | Browser interface or adapter | ownerText:41, dueText:46, visibleDate:58, TaskReportTable:66, TaskReportDetail:110, TaskSourceDialog:177, ReportQuestionSummary:214, ReportQuestions:332 |
| [frontend/src/components/SavedReports.tsx:24](frontend/src/components/SavedReports.tsx#L24) | Browser interface or adapter | SavedReports:24, DefinitionForm:120 |
| [frontend/src/components/TaskDrawer.tsx:84](frontend/src/components/TaskDrawer.tsx#L84) | Browser interface or adapter | Draft:84, isTaskField:90, TaskDrawer:94, TaskDrawerBody:206 |
| [frontend/src/components/UI.tsx:30](frontend/src/components/UI.tsx#L30) | Browser interface or adapter | statuses:30, statusLabel:39, priorities:48, cx:49, isOpen:51, today:52, addDays:60, dateLabel:65, relativeTime:72, initials:78, isOverdue:87, canManage:98, canAdmin:101, ownsScope:104, canStructureTask:121, canEditTask:130, personName:139, projectName:142, departmentName:145, percent:148, goalPercent:151, Avatar:156, StatusBadge:174, PriorityBadge:188, ProgressBar:207, EmptyState:225, SectionHeader:247, Field:266, Modal:285, SaveButton:348, ErrorMessage:368, LinkButton:375, downloadText:383, csvCell:391 |
| [frontend/src/data/api.ts:6](frontend/src/data/api.ts#L6) | Browser interface or adapter | companyLogoURL:6, ApiError:10, request:20, fetchAttachment:70, fetchExpenseReceipt:84, fetchReportCSV:98, fetchHistoricalCSV:117 |
| [frontend/src/data/attention.ts:8](frontend/src/data/attention.ts#L8) | Browser interface or adapter | useAttention:8, attentionDetail:60 |
| [frontend/src/data/attentionInput.ts:4](frontend/src/data/attentionInput.ts#L4) | Browser interface or adapter | AttentionDraft:4, useAttentionInput:22, purgeAttentionInput:46 |
| [frontend/src/data/businessAttempts.ts:9](frontend/src/data/businessAttempts.ts#L9) | Browser interface or adapter | useBusinessAttempt:9, businessKey:20 |
| [frontend/src/data/deadlines.ts:3](frontend/src/data/deadlines.ts#L3) | Browser interface or adapter | deadlineFormatter:3, formatLocalDeadline:15, localDeadline:21, deadlineCandidates:27, dateInZone:48, isTaskOverdue:49, originalDeadlineMet:54, deadlineChanged:58, validateDeadline:61 |
| [frontend/src/data/execution.ts:26](frontend/src/data/execution.ts#L26) | Browser interface or adapter | demoUnavailableMessage:26, downloadFinanceFile:39, executionRead:66, useExecutionRead:125, useExecutionMutation:289 |
| [frontend/src/data/executionInput.ts:11](frontend/src/data/executionInput.ts#L11) | Browser interface or adapter | useExecutionInput:11, useExecutionBasis:50, clearExecutionForm:54 |
| [frontend/src/data/readScopes.ts:3](frontend/src/data/readScopes.ts#L3) | Browser interface or adapter | readPages:3, affectedScopes:25, eventScopes:52, readDetail:74 |
| [frontend/src/data/reportQuestions.ts:8](frontend/src/data/reportQuestions.ts#L8) | Browser interface or adapter | TaskQuestionMode:8, ReportQuestionSelection:10, DimensionFilters:17, ReportDates:18, ReportQuestion:20, ReportQuestionCapabilities:27, RecordedPerson:39, ReportQuestionTask:40, ReportQuestionResult:53, questionOptions:106, questionIntent:121, supportedQuestionOptions:133, interpretReportQuestion:159, reportQuestionScope:191, reportQuestionsPath:203, useReportQuestionCapabilities:207, runReportQuestion:223, routeReportQuestion:235, reportQuestionError:243, reportQuestionCSV:252 |
| [frontend/src/data/useIntelligence.ts:4](frontend/src/data/useIntelligence.ts#L4) | Browser interface or adapter | useIntelligence:4 |
| [frontend/src/main.tsx:1](frontend/src/main.tsx#L1) | Browser interface or adapter | See file entry |
| [frontend/src/pages/GoalsReports.tsx:66](frontend/src/pages/GoalsReports.tsx#L66) | Browser interface or adapter | GoalsPage:66, CurrentReportsPage:104, ReportsPage:537 |
| [frontend/src/pages/InboxSettings.tsx:51](frontend/src/pages/InboxSettings.tsx#L51) | Browser interface or adapter | InboxPage:51, SettingsPage:259 |
| [frontend/src/pages/Overview.tsx:65](frontend/src/pages/Overview.tsx#L65) | Browser interface or adapter | activityTarget:65, Overview:69, todayOf:556 |
| [frontend/src/pages/Projects.tsx:41](frontend/src/pages/Projects.tsx#L41) | Browser interface or adapter | Projects:41 |
| [frontend/src/registerServiceWorker.ts:2](frontend/src/registerServiceWorker.ts#L2) | Browser interface or adapter | registerServiceWorker:2 |
| [frontend/src/store.tsx:53](frontend/src/store.tsx#L53) | Browser interface or adapter | readPreference:53, rememberCompany:60, Store:68, WorkspaceProvider:704, useWorkspace:711, useTaskDetail:719, useExpenseDetail:774 |
| [frontend/src/styles/connect-dialogs.css:1](frontend/src/styles/connect-dialogs.css#L1) | Layout and visual states | See file entry |
| [frontend/src/styles/project-chat.css:1](frontend/src/styles/project-chat.css#L1) | Layout and visual states | See file entry |
| [frontend/src/styles/shell.css:1](frontend/src/styles/shell.css#L1) | Layout and visual states | See file entry |
| [frontend/src/types.ts:1](frontend/src/types.ts#L1) | Browser interface or adapter | Role:1, TaskStatus:3, Priority:5, Recurrence:6, View:7, Company:22, User:35, Person:41, Department:57, Project:66, ChecklistItem:83, Comment:88, TimeEntry:94, Attachment:102, Task:110, Goal:152, Activity:166, Notification:175, Session:187, WorkspaceData:191, FinanceScope:211, BudgetStatus:212, ExpenseStatus:213, PaymentMethod:214, ExpenseCategory:215, Budget:224, Expense:240, FinanceEvent:273, CreateTaskInput:284, TaskPatch:308, TaskFilters:314, MutationResult:323, WorkspaceStore:330 |
| [frontend/vite.config.ts:11](frontend/vite.config.ts#L11) | Build, configuration or operations | excludeDemoData:11 |

### Android and iOS

| Path | Responsibility | Symbols and lines |
| --- | --- | --- |
| [mobile/app.config.ts:18](mobile/app.config.ts#L18) | Build, configuration or operations | installed:18 |
| [mobile/package.json:1](mobile/package.json#L1) | Runtime and test packages | See file entry |
| [mobile/plugins/withCallService.js:1](mobile/plugins/withCallService.js#L1) | Build, configuration or operations | See file entry |
| [mobile/src/AccountScreen.tsx:22](mobile/src/AccountScreen.tsx#L22) | Native interface or adapter | AuthenticatorStatus:22, AccountScreen:24 |
| [mobile/src/AiChatScreen.tsx:75](mobile/src/AiChatScreen.tsx#L75) | Native interface or adapter | destinationHref:75, normalizedName:98, mentionAt:102, includesMention:115, AiChatScreen:123, ChatHeader:224, Conversation:252 |
| [mobile/src/AttentionInbox.tsx:55](mobile/src/AttentionInbox.tsx#L55) | Native interface or adapter | Draft:55, AttentionInbox:75, WorkspaceUpdates:346, ChatUpdates:528, InboxUpdateRow:614, AttentionAction:687, updateLabel:1028, updateTime:1032 |
| [mobile/src/AttentionPreferences.tsx:21](mobile/src/AttentionPreferences.tsx#L21) | Native interface or adapter | AttentionPreferences:21 |
| [mobile/src/ButtonCompat.tsx:5](mobile/src/ButtonCompat.tsx#L5) | Native interface or adapter | Button:5 |
| [mobile/src/CallRuntime.tsx:11](mobile/src/CallRuntime.tsx#L11) | Native interface or adapter | CallScreenProps:11, NativeCallRuntime:12, loadNativeCalls:19, MissingNativeCalls:31, nativePlatform:43, supportsNativeCalls:46, answerNativeCall:50, startChatCall:56, ActiveCall:66, Calls:76 |
| [mobile/src/Calls.tsx:48](mobile/src/Calls.tsx#L48) | Native interface or adapter | CallKind:48, PendingCall:55, callScope:65, createPendingCall:74, pendingInScope:91, CallStartPlan:95, planCallStart:105, requestCallPermissions:118, stopNativeCall:136, connectNativeCall:141, startNativeChatCall:180, message:193, CameraFacing:197, CallVideoFeeds:199, CallControls:240, PrivacyCallState:401, ActiveCall:417, conversationType:491, CallConversationPicker:498, ACTIVE_CALL_REFRESH_MS:600, Calls:602 |
| [mobile/src/ChatCallHistory.tsx:9](mobile/src/ChatCallHistory.tsx#L9) | Native interface or adapter | ChatCall:9, ChatEntry:19, isChatCall:20, chatEntries:22, ChatCallHistory:36 |
| [mobile/src/ChatControls.tsx:14](mobile/src/ChatControls.tsx#L14) | Native interface or adapter | Member:14, ChatControls:23 |
| [mobile/src/ChatPicture.tsx:10](mobile/src/ChatPicture.tsx#L10) | Native interface or adapter | ChatPicture:10 |
| [mobile/src/ChatRecording.tsx:11](mobile/src/ChatRecording.tsx#L11) | Native interface or adapter | ChatRecording:11 |
| [mobile/src/ChatVoiceNote.tsx:10](mobile/src/ChatVoiceNote.tsx#L10) | Native interface or adapter | VoiceNoteProps:10, ChatVoiceNote:20, VoiceCardProps:30, PlayingVoiceNote:43, VoiceCard:91 |
| [mobile/src/ConnectList.tsx:21](mobile/src/ConnectList.tsx#L21) | Native interface or adapter | ConversationSummary:21, ConnectList:29, List:45, NewChat:330, SearchSheet:525 |
| [mobile/src/ConnectPresentation.tsx:13](mobile/src/ConnectPresentation.tsx#L13) | Native interface or adapter | conversationType:13, ChatCallControls:20, CallIconButton:29, ConversationTools:72, connectStyle:154 |
| [mobile/src/ConnectUI.tsx:17](mobile/src/ConnectUI.tsx#L17) | Native interface or adapter | isQuietAction:17, Action:20, PersonAvatar:87, Sheet:94, ui:184 |
| [mobile/src/ConversationExport.tsx:23](mobile/src/ConversationExport.tsx#L23) | Native interface or adapter | ConversationExport:23 |
| [mobile/src/DecodeVoiceWaveform.tsx:5](mobile/src/DecodeVoiceWaveform.tsx#L5) | Native interface or adapter | decodePage:5, DecodeVoiceWaveform:35 |
| [mobile/src/ExecutionControls.tsx:48](mobile/src/ExecutionControls.tsx#L48) | Native interface or adapter | ExecutionField:48, ExecutionStatus:76, ExecutionAttempt:95, NativeDeadline:119, NativeProjects:191, NewProject:310, NativeImpact:502, NativeSchedule:536, ScheduleDeadline:913, NativeTemplates:959, NativeTemplateForm:1249, NativeProjectChoice:1624 |
| [mobile/src/FeedbackBanner.tsx:18](mobile/src/FeedbackBanner.tsx#L18) | Native interface or adapter | Feedback:18, FeedbackProvider:35, FeedbackLayer:95, Banner:106 |
| [mobile/src/GlobalAccountOffboarding.tsx:9](mobile/src/GlobalAccountOffboarding.tsx#L9) | Native interface or adapter | GlobalAccountOffboarding:9 |
| [mobile/src/GluestackUI.tsx:42](mobile/src/GluestackUI.tsx#L42) | Native interface or adapter | Box:42, Text:49, Pressable:56, Button:57, Avatar:64, Alert:71, Toast:72, Progress:73, Checkbox:74, Dialog:81, ProgressBar:91, TextInput:120, Image:144, Spinner:156, GluestackUIProvider:160 |
| [mobile/src/GoalEvidencePicker.tsx:9](mobile/src/GoalEvidencePicker.tsx#L9) | Native interface or adapter | Option:9, Preview:10, GoalEvidencePicker:15, Bound:236 |
| [mobile/src/GoalScreen.tsx:27](mobile/src/GoalScreen.tsx#L27) | Native interface or adapter | GoalScreen:27 |
| [mobile/src/GrowthScreen.tsx:35](mobile/src/GrowthScreen.tsx#L35) | Native interface or adapter | GrowthScreen:35, GrowthHome:48, GrowthDetail:162, Field:279, PlanEditor:307, MentorReview:572 |
| [mobile/src/IncomingCall.tsx:24](mobile/src/IncomingCall.tsx#L24) | Native interface or adapter | IncomingCall:24, IncomingCallHost:30 |
| [mobile/src/Intake.tsx:34](mobile/src/Intake.tsx#L34) | Native interface or adapter | IntakeQueue:34 |
| [mobile/src/IntelligenceDraftReview.tsx:39](mobile/src/IntelligenceDraftReview.tsx#L39) | Native interface or adapter | IntelligenceDraftReview:39 |
| [mobile/src/IntelligenceLauncher.tsx:7](mobile/src/IntelligenceLauncher.tsx#L7) | Native interface or adapter | IntelligenceLauncher:7, IntelligenceSheet:29 |
| [mobile/src/IntelligenceResult.tsx:12](mobile/src/IntelligenceResult.tsx#L12) | Native interface or adapter | IntelligenceResult:12 |
| [mobile/src/IntelligenceScreen.tsx:47](mobile/src/IntelligenceScreen.tsx#L47) | Native interface or adapter | IntelligenceHistory:47, IntelligenceScreen:88 |
| [mobile/src/IntelligenceSelection.tsx:9](mobile/src/IntelligenceSelection.tsx#L9) | Native interface or adapter | IntelligenceChoice:9, IntelligenceSelection:13 |
| [mobile/src/KeyboardFrame.tsx:12](mobile/src/KeyboardFrame.tsx#L12) | Native interface or adapter | KeyboardFrame:12 |
| [mobile/src/KnowledgeScreen.tsx:39](mobile/src/KnowledgeScreen.tsx#L39) | Native interface or adapter | KnowledgeScreen:39, Home:52, Answer:270, Detail:314, Field:435, Editor:463, Review:690 |
| [mobile/src/LinkedWork.tsx:14](mobile/src/LinkedWork.tsx#L14) | Native interface or adapter | LinkedWork:14 |
| [mobile/src/Media.tsx:23](mobile/src/Media.tsx#L23) | Native interface or adapter | AttachmentProgress:23, download:35, downloadPath:41, Media:69 |
| [mobile/src/MobileUI.tsx:7](mobile/src/MobileUI.tsx#L7) | Native interface or adapter | ScreenHeading:7, Surface:31, SectionHeading:44, FilterBar:60, RecordCard:112, StatusTone:166, StatusBadge:174, EmptyState:185, StatusNotice:204, mobileUI:237 |
| [mobile/src/ModuleDirectory.tsx:9](mobile/src/ModuleDirectory.tsx#L9) | Native interface or adapter | ModulePath:9, ModuleDirectory:167 |
| [mobile/src/NativeComposer.tsx:37](mobile/src/NativeComposer.tsx#L37) | Native interface or adapter | NativeComposer:37 |
| [mobile/src/NativeConversation.tsx:53](mobile/src/NativeConversation.tsx#L53) | Native interface or adapter | NativeConversation:53, displayBody:57, ConversationContent:62 |
| [mobile/src/PeopleMembershipEditor.tsx:13](mobile/src/PeopleMembershipEditor.tsx#L13) | Native interface or adapter | PeopleMembershipEditor:13 |
| [mobile/src/ProjectScreen.tsx:55](mobile/src/ProjectScreen.tsx#L55) | Native interface or adapter | ProjectScreen:55, ProjectDelivery:155, ProjectFact:208, ProjectDefaults:227, NativeMilestones:424, MilestoneForm:512, MilestoneDetail:774 |
| [mobile/src/PublicationSheet.tsx:35](mobile/src/PublicationSheet.tsx#L35) | Native interface or adapter | Publication:35 |
| [mobile/src/RecordingVideo.tsx:5](mobile/src/RecordingVideo.tsx#L5) | Native interface or adapter | RecordingVideoProps:5, RecordingVideo:14 |
| [mobile/src/RecordingVideoPlayer.tsx:10](mobile/src/RecordingVideoPlayer.tsx#L10) | Native interface or adapter | RecordingVideoPlayer:10 |
| [mobile/src/ReportControls.tsx:8](mobile/src/ReportControls.tsx#L8) | Native interface or adapter | ReportField:8, ReportChoice:68 |
| [mobile/src/ReportQuestionResultView.tsx:32](mobile/src/ReportQuestionResultView.tsx#L32) | Native interface or adapter | personName:32, taskDeadline:39, Fact:48, Summary:57, ReportQuestionResultView:148 |
| [mobile/src/SavedReports.tsx:26](mobile/src/SavedReports.tsx#L26) | Native interface or adapter | SavedReports:26, DefinitionForm:172 |
| [mobile/src/Structured.tsx:41](mobile/src/Structured.tsx#L41) | Native interface or adapter | Structured:41 |
| [mobile/src/TaskCollaborationPanel.tsx:22](mobile/src/TaskCollaborationPanel.tsx#L22) | Native interface or adapter | CollaborationDetail:22, TaskCollaboration:38 |
| [mobile/src/VoiceWaveforms.tsx:11](mobile/src/VoiceWaveforms.tsx#L11) | Native interface or adapter | Job:11, VoiceWaveforms:20, useVoiceWaveform:37, WaveformDecoder:47 |
| [mobile/src/WorkActionDeclaration.tsx:9](mobile/src/WorkActionDeclaration.tsx#L9) | Native interface or adapter | WorkActionDeclaration:9 |
| [mobile/src/Workspace.tsx:42](mobile/src/Workspace.tsx#L42) | Native interface or adapter | Conversation:42, Message:55, Person:72, NativeExpense:87, WorkTask:115, TaskActivity:155, WorkCompany:163, WorkDepartment:174, WorkData:182, NativeExpenseCategory:208, NativeBudget:216, CallConnection:228, useController:234, WorkspaceProvider:919, useWorkspace:923, Page:928, styles:1008 |
| [mobile/src/WorkspaceFrame.tsx:12](mobile/src/WorkspaceFrame.tsx#L12) | Native interface or adapter | WorkspaceFrameProps:12, WorkspaceFrame:36, HeaderButton:257 |
| [mobile/src/WorkspaceNextAction.tsx:10](mobile/src/WorkspaceNextAction.tsx#L10) | Native interface or adapter | WorkspaceNextAction:10 |
| [mobile/src/WorkspaceTaskSearch.tsx:9](mobile/src/WorkspaceTaskSearch.tsx#L9) | Native interface or adapter | WorkspaceTaskSearch:9 |
| [mobile/src/app/(tabs)/_layout.tsx:15](mobile/src/app/%28tabs%29/_layout.tsx#L15) | Native route or layout | unstable_settings:15, tabIcon:17, tabLabel:57, Layout:65 |
| [mobile/src/app/(tabs)/chats.tsx:1](mobile/src/app/%28tabs%29/chats.tsx#L1) | Native route or layout | See file entry |
| [mobile/src/app/(tabs)/inbox.tsx:7](mobile/src/app/%28tabs%29/inbox.tsx#L7) | Native route or layout | Inbox:7 |
| [mobile/src/app/_layout.tsx:16](mobile/src/app/_layout.tsx#L16) | Native route or layout | unstable_settings:16, readWelcomeCompletion:21, saveWelcomeCompletion:27, Layout:32, WorkspaceRoutes:45 |
| [mobile/src/app/ai-chat.tsx:10](mobile/src/app/ai-chat.tsx#L10) | Native route or layout | AiChatRoute:10 |
| [mobile/src/app/calls.tsx:5](mobile/src/app/calls.tsx#L5) | Native route or layout | CallScreen:5 |
| [mobile/src/app/chat/\[id\].tsx:11](mobile/src/app/chat/%5Bid%5D.tsx#L11) | Native route or layout | ConversationRoute:11 |
| [mobile/src/app/task/\[id\].tsx:7](mobile/src/app/task/%5Bid%5D.tsx#L7) | Native route or layout | TaskRoute:7 |
| [mobile/src/attentionRoute.ts:2](mobile/src/attentionRoute.ts#L2) | Native interface or adapter | attentionRoute:2, AttentionRoute:41 |
| [mobile/src/capture.ts:27](mobile/src/capture.ts#L27) | Native interface or adapter | setCaptureContext:27, clearCaptures:31, captureOwner:39, chatCaptureScope:48, ready:61, authorizeCapture:79, adopt:89, captureImage:165, chooseCapture:199, chooseChatGallery:227, recoverCamera:245, appendCapture:256, companyFileIntent:269, financeFileIntent:283, authorizeCompanyLogoFile:285, authorizeFinanceFile:295, chooseFinanceFile:330 |
| [mobile/src/captureOwner.ts:1](mobile/src/captureOwner.ts#L1) | Native interface or adapter | CaptureScope:1, PreviewFile:8, CaptureOwner:15 |
| [mobile/src/client.ts:7](mobile/src/client.ts#L7) | Native interface or adapter | logoutWaitMs:7, companyNetworkMessage:8, Session:10, NativeApiError:14, NativeClient:28, client:451 |
| [mobile/src/confirmAction.ts:6](mobile/src/confirmAction.ts#L6) | Native interface or adapter | confirmAction:6 |
| [mobile/src/conversationDrafts.ts:1](mobile/src/conversationDrafts.ts#L1) | Native interface or adapter | See file entry |
| [mobile/src/conversationSync.ts:1](mobile/src/conversationSync.ts#L1) | Native interface or adapter | See file entry |
| [mobile/src/copy.ts:6](mobile/src/copy.ts#L6) | Native interface or adapter | copy:6 |
| [mobile/src/execution.ts:28](mobile/src/execution.ts#L28) | Native interface or adapter | useExecutionRead:28, useExecutionMutation:249, useExecutionGuard:409, useAuthoredRetirement:436, useExecutionBasis:452 |
| [mobile/src/intelligenceClient.ts:7](mobile/src/intelligenceClient.ts#L7) | Native interface or adapter | intelligenceRequest:7, useIntelligence:17 |
| [mobile/src/mobileTheme.ts:2](mobile/src/mobileTheme.ts#L2) | Native interface or adapter | colors:2, space:23, metrics:24, typeScale:33, leading:41 |
| [mobile/src/notificationTarget.ts:15](mobile/src/notificationTarget.ts#L15) | Native interface or adapter | NotificationDestination:15, AttentionTarget:22, AuthorizedNotificationTarget:31 |
| [mobile/src/ramInput.ts:11](mobile/src/ramInput.ts#L11) | Native interface or adapter | useRamInput:11 |
| [mobile/src/readScopes.ts:9](mobile/src/readScopes.ts#L9) | Native interface or adapter | sameNativeReadBasis:9, confirmedNativeWork:22, readWorkPages:34, nativeEventScope:55, readNativeDetail:70 |
| [mobile/src/reportQuestions.ts:4](mobile/src/reportQuestions.ts#L4) | Native interface or adapter | TaskQuestionMode:4, ReportQuestionSelection:12, DimensionFilters:19, ReportDates:24, ReportQuestion:26, ReportQuestionCapabilities:39, RecordedPerson:51, ReportQuestionTask:56, ReportQuestionResult:72, questionOptions:129, questionIntent:147, supportedQuestionOptions:161, interpretReportQuestion:193, quoteCell:230, reportQuestionCSV:234 |
| [mobile/src/serverConfig.ts:5](mobile/src/serverConfig.ts#L5) | Native interface or adapter | configuredServer:5, expoGoServerPinned:9 |
| [mobile/src/shareDocument.ts:4](mobile/src/shareDocument.ts#L4) | Native interface or adapter | shareDocument:4 |
| [mobile/src/tabBadges.ts:1](mobile/src/tabBadges.ts#L1) | Native interface or adapter | See file entry |
| [mobile/src/testSetup.ts:1](mobile/src/testSetup.ts#L1) | Native interface or adapter | See file entry |
| [mobile/src/useDeviceOffline.ts:3](mobile/src/useDeviceOffline.ts#L3) | Native interface or adapter | useDeviceOffline:3 |
| [mobile/src/useReportQuestionCapabilities.ts:6](mobile/src/useReportQuestionCapabilities.ts#L6) | Native interface or adapter | useReportQuestionCapabilities:6 |
| [mobile/vitest.config.mts:1](mobile/vitest.config.mts#L1) | Build, configuration or operations | See file entry |

### Shared client modules

| Path | Responsibility | Symbols and lines |
| --- | --- | --- |
| [shared/attention/types.ts:1](shared/attention/types.ts#L1) | Shared contract or algorithm | AttentionPerson:1, AttentionView:8, AttentionTransitionInput:52, AttentionPreference:60, defaultAttentionPreference:72, attentionIntent:84 |
| [shared/business/attempts.ts:1](shared/business/attempts.ts#L1) | Shared contract or algorithm | BusinessAttemptScope:1, BusinessActorBasis:7, BusinessAttemptTarget:13, FrozenBusinessAttempt:19, businessAttemptGeneration:30, canonical:38, freeze:56, subscribeAttempts:64, beginAttempt:70, readAttempt:109, markAttemptCommitted:112, retireAttempt:131, clearAttemptScope:140, clearAttemptsForPrincipal:144, clearAttemptsForSource:157, clearAllBusinessAttempts:178, validBusinessActorBasis:184, sameBusinessActorBasis:198, canonicalBusinessTarget:210, filterBusinessAttemptsForGraph:245 |
| [shared/business/pagination.ts:2](shared/business/pagination.ts#L2) | Shared contract or algorithm | mergeExecutionPage:2 |
| [shared/communication/drafts.ts:1](shared/communication/drafts.ts#L1) | Shared contract or algorithm | DraftScope:1, SendInput:8, Draft:15, HistoryPosition:42, readHistoryPosition:53, writeHistoryPosition:56, subscribeDraft:81, readDraft:88, writeDraft:91, clearDraft:95, clearAllDrafts:99, clearCompanyDrafts:104, clearConversationDrafts:112, clearDraftSources:130, clearFormPrefix:162 |
| [shared/communication/history.ts:4](shared/communication/history.ts#L4) | Shared contract or algorithm | HistoryMessage:4, scrollingTowardOlderMessages:24, MissingSourceError:36, authorizedSource:40, mergeMessages:53, ConversationHistory:69 |
| [shared/communication/identity.ts:1](shared/communication/identity.ts#L1) | Shared contract or algorithm | ConversationIdentity:1, NamedPerson:7, conversationDisplayName:9, conversationParticipantNames:22 |
| [shared/communication/media.ts:1](shared/communication/media.ts#L1) | Shared contract or algorithm | MessageImage:1, MessageRecording:2, chatMediaBody:4, AttachmentTransfer:13, attachmentKind:19, attachmentTransferLabel:26, chatMediaPath:36 |
| [shared/communication/mentions.ts:1](shared/communication/mentions.ts#L1) | Shared contract or algorithm | Participant:1, MentionQuery:2, readMentionQuery:4, suggestedMentions:13, insertMention:32, editedMentions:38, editedMentionAll:50, hasMention:54 |
| [shared/communication/structuredPeople.ts:7](shared/communication/structuredPeople.ts#L7) | Shared contract or algorithm | StructuredMember:7, structuredPeople:14 |
| [shared/communication/waveform.ts:1](shared/communication/waveform.ts#L1) | Shared contract or algorithm | waveformLimit:1, waveformBarCount:2, VoiceWaveform:4, waveformPeaks:9, recordingTime:25 |
| [shared/companySettings.ts:1](shared/companySettings.ts#L1) | Shared contract or algorithm | COMPANY_TIMEZONES:1, fiscalMonthLabel:12, companyLogoPath:19 |
| [shared/intelligence/publication.ts:2](shared/intelligence/publication.ts#L2) | Shared contract or algorithm | IntelligenceAuthored:2, emptyIntelligenceAuthored:17, intelligenceReviewRequest:32, intelligencePublicationOperation:160, intelligenceReviewIdentity:173 |
| [shared/intelligence/rawExpiry.ts:3](shared/intelligence/rawExpiry.ts#L3) | Shared contract or algorithm | isIntelligenceRawExpiry:3 |
| [shared/intelligence/resultLifecycle.ts:2](shared/intelligence/resultLifecycle.ts#L2) | Shared contract or algorithm | intelligenceCanDisclose:2, intelligenceSourcePath:8 |
| [shared/intelligence/selection.ts:2](shared/intelligence/selection.ts#L2) | Shared contract or algorithm | selectionIdentity:2, canonicalSelection:3, toggleIntelligenceSource:14 |
| [shared/intelligence/types.ts:1](shared/intelligence/types.ts#L1) | Shared contract or algorithm | IntelligenceOperation:1, IntelligenceSourceKind:3, IntelligenceSourceRequest:16, IntelligenceSelection:33, IntelligenceSource:38, IntelligencePreview:45, IntelligenceEnqueue:52, IntelligenceProvider:57, IntelligenceCandidate:63, IntelligenceResult:81, IntelligencePublication:114, IntelligenceBasis:120, IntelligenceJob:126, IntelligenceCapabilities:146 |
| [shared/notificationHistory.ts:1](shared/notificationHistory.ts#L1) | Shared contract or algorithm | NotificationFilter:1, NotificationPosition:3, NotificationPage:8, notificationHistoryPath:14, unreadNotificationCount:26 |
| [shared/people/flow.ts:7](shared/people/flow.ts#L7) | Shared contract or algorithm | onboardingStages:7, departureStages:14, sessionEffectCopy:20, privateInviteCopy:22, directRevocationCopy:24, emptyMembership:27, emptyOnboarding:34, initialDecisions:40, replacementLabel:46 |
| [shared/workspaceNavigation.ts:1](shared/workspaceNavigation.ts#L1) | Shared contract or algorithm | mobileQuickNavigation:1, workspaceRoleLabels:9, inboxIndicator:20, workspaceHomeView:29, taskSections:35, TaskSection:41 |

### Deployment, adapter and tooling

| Path | Responsibility | Symbols and lines |
| --- | --- | --- |
| [.env.example:1](.env.example#L1) | Build, configuration or operations | See file entry |
| [.github/workflows/ci.yml:1](.github/workflows/ci.yml#L1) | Build, configuration or operations | See file entry |
| [Dockerfile:1](Dockerfile#L1) | Build, configuration or operations | See file entry |
| [compose.development.yaml:1](compose.development.yaml#L1) | Container service definition | See file entry |
| [compose.production.yaml:1](compose.production.yaml#L1) | Container service definition | See file entry |
| [compose.yaml:1](compose.yaml#L1) | Container service definition | See file entry |
| [deploy/compose.livekit.yaml:1](deploy/compose.livekit.yaml#L1) | Container service definition | See file entry |
| [deploy/livekit.example.yaml:1](deploy/livekit.example.yaml#L1) | Build, configuration or operations | See file entry |
| [encore/api/api.go:27](encore/api/api.go#L27) | Build, configuration or operations | Config:27, Service:40, Shutdown:47, initService:67, HTTP:146, RunScheduled:156 |
| [encore/go.mod:1](encore/go.mod#L1) | Go dependencies | See file entry |
| [scripts/deploy.sh:1](scripts/deploy.sh#L1) | Build, configuration or operations | See file entry |
| [start-demo.ps1:1](start-demo.ps1#L1) | Build, configuration or operations | See file entry |
| [start-demo.sh:1](start-demo.sh#L1) | Build, configuration or operations | See file entry |

<a id="s39"></a>

## 39. Technical glossary

| Term | Meaning in this report |
|---|---|
| Axx / Fxxx / Cxx / Rxx / Ixx | Route, feature, confirmed finding, inferred risk and potential improvement IDs |
| DM / peer | Two-person company conversation and the other participant |
| Scope / epoch | Effective authorized company and room context, and a version used to distinguish access periods |
| Interval / history floor | Membership time window and earliest eligible message sequence |
| Sequence / revision | Ordering within a conversation vs version of one mutable item |
| Cursor / hint | Continuation encoded for a particular read vs a notification that the client should check for changes |
| Tombstone | Removed-content marker preserving identity and ordering |
| Audience / outbox / inbox | Eligible recipients at mutation, durable pending work and subsequently materialized per-user events |
| Lease | Temporary worker claim allowing later recovery after interruption |
| Idempotency | Repeating an identical operation with its identity should avoid repeating its business effect |
| Publication | A deliberate copy or link to another business audience with its own access rules |
| GORM / FK / GIN | Go database mapping library, foreign key and PostgreSQL inverted index |
| WebSocket / WSS | Persistent bidirectional connection and its TLS-protected form |
| RTC / SFU | Real-time communication and the server forwarding subscribed audio/video tracks |
| ICE / STUN / TURN | Media connectivity negotiation, address discovery and relay fallback. Operational relay availability is unknown. |
| Grant / signalling / RTP | Session-bound permission, coordination of a media connection and the real-time media transport |
| FCM / APNs | Firebase Cloud Messaging and Apple Push Notification service |
| CSP / CSRF | Content Security Policy and cross-site request forgery |
| RPO / RTO | Recovery point and recovery time objectives |
| MiB / GiB | Binary units of 2²⁰ and 2³⁰ bytes |
