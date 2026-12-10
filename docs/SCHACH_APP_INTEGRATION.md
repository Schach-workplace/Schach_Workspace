# Workspace integration into the existing Schach app

Date: 2 November 2026. Status: agreed product boundaries and proposed engineering handoff. This document does not represent a completed embedded module or SDK.

## Agreed experience and ownership

Schach's developers own the startup toggle and existing application. Selecting Workspace opens Workspace inside the same installed application. Workspace has its own login, session, company memberships, permissions and backend authorization. The existing application continues to manage its own identity and session. Shared sign-in is not required.

The host keeps its existing iOS bundle ID, Android application ID, store listing and signing ownership. Standalone Workspace distribution instructions elsewhere in this repository remain applicable to standalone builds; they are not the embedded-app release instructions.

| Responsibility | Workspace delivery | Schach developers |
| --- | --- | --- |
| Startup toggle | Provide entry/exit contract | Build toggle and host navigation |
| Workspace UI | Adapt current screens and navigation for embedding | Present the module from native/Flutter code |
| Authentication | Own Workspace login, MFA, session expiry and logout | Own existing-app authentication |
| Backend | Supply API source, contract and deployment requirements | Coordinate hosting, networking and operations ownership |
| Notifications and links | Validate Workspace targets and current authorization | Dispatch host events to the correct module |
| Native configuration | Supply required permissions, services and dependency instructions | Merge into the existing app and own signing/provider credentials |
| Verification | Supply samples and acceptance cases | Supply host build configuration and run joint device acceptance |

No message, repository invitation or package has been sent to Schach developers by preparing this plan.

## Delivery decision

Start with a versioned source integration package and a small host prototype. Source delivery allows both teams to resolve native dependencies and lifecycle integration before fixing a binary SDK contract. Retain the current React Native/Expo UI as the initial reuse candidate; a Flutter rewrite is not currently authorized or necessary to begin the prototype.

After the prototype passes, choose the ongoing delivery format with the host team:

| Host | Initial integration | Possible packaged delivery after validation |
| --- | --- | --- |
| Native iOS | Swift-facing presenter around the Workspace React Native entry | XCFramework and associated dependencies/resources, with a documented installation method |
| Native Android | Kotlin-facing launcher around the Workspace React Native entry | AAR plus declared dependencies and resources |
| Flutter | Dart plugin invoking the native presenters | Private Flutter plugin consuming the validated iOS/Android integrations |

An API client alone does not provide the existing Workspace screens. React Native/Expo runtime, assets and required native modules must be included through the selected build approach. The Flutter path introduces Flutter and React Native into the same application; startup cost, memory, binary size, navigation and plugin coexistence require measurement.

Expo documents isolated native-library delivery but marks support for existing native projects as alpha. Flutter platform channels provide a Dart-to-native bridge; this does not establish compatibility of our complete feature set. References: [Expo existing-native-app integration](https://docs.expo.dev/brownfield/overview/), [Flutter platform channels](https://docs.flutter.dev/platform-integration/platform-channels).

## Current source and adaptation work

| Source | Current behavior | Required integration work |
| --- | --- | --- |
| `mobile/package.json` | Standalone Expo SDK 58 / React Native 0.88 app using Expo Router | Compare host versions, minimum OS targets and native dependencies; establish embedded build |
| `mobile/src/app/_layout.tsx` | App-level Workspace provider, stack and active-call UI | Provide a feature entry and host return path without taking over host navigation |
| `mobile/src/client.ts` | Own bearer login, HTTPS-origin validation, secure token storage and singleton client | Reserve Workspace-specific storage names; verify collisions, lifecycle and logout isolation |
| `mobile/src/Workspace.tsx` | AppState lifecycle, authorization refresh and notification subscriptions | Add explicit module visibility handling; switching modes may leave the OS app foregrounded |
| `mobile/app.config.ts`, `mobile/plugins/` | Standalone identifiers, permissions, push and call-service configuration | Translate configuration into host-owned settings, manifests, entitlements and lifecycle hooks |
| `shared/` | Shared business types and client-side workflow logic | Include required source with the mobile module; preserve imports and version alignment |
| `backend/`, `docs/API_CONTRACT.md` | Server-side identity, permissions and domain workflows | Retain independent Workspace auth; provide staging URL and backend compatibility requirements |

Current secure-storage keys include `schach.session`, `schach.endpoint` and `schach.device.<userId>`. Their names must be reviewed against the host, with any required migration explicitly designed. Existing AppState handling is useful but does not prove that a foreground mode switch hides private content or suspends module work correctly.

## Proposed host contract

These are conceptual operations to implement, not callable SDK methods today. Equivalent operations should be available through each host adapter.

| Operation or event | Meaning |
| --- | --- |
| Configure | Supply the approved Workspace HTTPS server origin and non-secret presentation options |
| Open | Present Workspace; restore and revalidate its own session or show its login |
| Leave / visibility change | Hide private UI and suspend module-specific foreground work; return to the host while retaining its independent session |
| Workspace logout | Revoke/clear Workspace credentials and private local state without changing the existing-app session |
| Handle notification/link | Accept a candidate Workspace target; fetch and authorize before navigation |
| Close requested | Ask the host to return to its existing application or mode selector |
| Error / unavailable | Report an actionable integration failure without credentials or private payloads |

Host adapters do not need users' Workspace passwords or session tokens. No credentials should be passed through links or navigation arguments. Backend permissions remain authoritative; a selected company or host-provided user ID cannot establish access.

Both sessions may remain valid while switching. Expiry or logout in one mode affects that mode. Logical separation inside one app is not OS sandbox isolation: the modules share the installed app's process, permissions and storage capabilities. Scope storage, logs and callbacks accordingly.

Before enabling calls, define leave behavior for ongoing calls and recording/capture. Proposed initial behavior is to require the user to finish a call or resolve an active recording before leaving Workspace. Call continuation across modes requires separate audio, background and UI acceptance.

## Notifications, hosting and releases

The host owns shared OS callbacks and routes Workspace events to its adapter. Workspace validates recipient, server, company and current access before opening private content. Account changes, logout and device-token changes must update Workspace device registration independently.

Use the actual host application's APNs topic/bundle ID, Firebase application configuration, entitlements and notification setup. Do not reuse the standalone `com.schachengineers.workspace` configuration unchanged. Camera, microphone, audio and background services must coexist with host features.

Workspace can run on the same server infrastructure as the existing backend, with separate service configuration and authorization. Database and secret ownership must be explicitly scoped. The current mobile client accepts an HTTPS origin without a path prefix; use a compatible dedicated origin, or implement and validate prefix support before proposing a URL such as `/workspace/api`.

The integrated application ships under Schach's existing store release. Native dependency changes require a host build. Pin the module version, backend compatibility, source commit and lockfile; document required migrations and rollback compatibility before releases.

## Developer handoff contents

1. A pinned source snapshot or private repository reference containing required `mobile/` and `shared/` source, assets, lockfile and native configuration instructions.
2. Embedded entry/adapters and sample native iOS, native Android and Flutter integrations once implemented.
3. This contract, API documentation, staging setup and operator-created test accounts supplied through an appropriate private channel.
4. Dependency/minimum-OS matrix, required permissions, push/call setup, license notices and known limitations.
5. Acceptance results tied to exact host/module builds; later binary SDKs include version metadata and checksums.

Production secrets, signing private keys and production user data do not belong in the source package. Backend delivery is a separate server deployment artifact/source package, not code executed inside the mobile app.

## Implementation and acceptance sequence

1. Obtain the host dependency/build manifests, OS targets, native/Flutter layout, notification handlers and sample entry point. A minimal host sample is sufficient to begin; full existing-app source is not necessarily required.
2. Implement and exercise open, independent Workspace login, task list/detail and return in representative iOS, Android and Flutter hosts.
3. Verify repeated switching, logout isolation, expired/revoked sessions, company changes, late network responses, process restart and foreground/background privacy. Confirm callbacks/subscriptions do not accumulate across repeated entries.
4. Validate notification routing and shared camera/file permissions; then add finance and chat acceptance. Verify offline/retry behavior and native dependency coexistence.
5. Qualify calls/push on physical devices under host identifiers, including locked/background operation and both modes' audio behavior. Record startup, memory and binary-size impact before choosing final packaging.
6. Publish the versioned integration package for developer review and, after joint acceptance, the host's internal test release. Store rollout remains a host-owned release step.

Current status: this plan is prepared. Embedded adapters, sample hosts, binary SDKs and joint physical-device acceptance are pending. The existing standalone source and historical Android evaluation builds do not prove embedded-host readiness.
