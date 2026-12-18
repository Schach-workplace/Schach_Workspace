# Device and browser matrix (T003.01 template)

[Home](../README.md) · [M0](../milestones/M0.md#t003) · [Test strategy](../05_TEST_STRATEGY.md#test-matrix) · [Platform parity](../08_PLATFORM_PARITY.md) · [Baseline](BASELINE.md)

**Status: template. Nothing below has been run.** Rows come from the [test matrix](../05_TEST_STRATEGY.md#test-matrix) and the [cross-platform capability matrix](../08_PLATFORM_PARITY.md). The SRE/QA owner fills the exact model, OS/browser version and build for each row from the real lab inventory; until then every result is **Not run**. Emulators and Expo Go do not count as acceptance for lock-screen, APNs/FCM, permissions or media routing.

Record per run: build SHA, migration version, SDK/provider versions ([compatibility matrix](COMPATIBILITY_MATRIX.md)), feature flags, network, device model and OS, tester and date.

## Device and browser inventory

| ID | Platform | Class | Exact device / browser | OS / browser version | Build / SHA | Networks available | Owner | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| W-CHR | Web desktop | Chromium / Chrome — latest supported | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| W-CHR-P | Web desktop | Chrome — previous where practical | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| W-EDG | Web desktop | Edge — latest | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| W-FFX | Web desktop | Firefox — latest | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| W-SAF | Web desktop | Safari (macOS) — latest | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| W-PWA | Web desktop | Installed browser app / PWA (no native desktop shell promised) | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| RW-AND | Responsive web | Android Chrome | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| RW-IOS | Responsive web | iOS Safari (capture limits verified explicitly) | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| A-MIN | Android native (signed) | Minimum supported OS (Expo SDK 58 default unless overridden) | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| A-MID | Android native (signed) | Recent mid-range, OEM battery restrictions | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| A-CUR | Android native (signed) | Current OS flagship | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| I-MIN | iOS native (signed) | Minimum supported iOS (Expo SDK 58 default unless overridden) | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| I-CUR | iOS native (signed) | Current iOS | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |
| I-PAD | iOS native (signed) | iPad (`supportsTablet: true`) | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Not run |

## Network and peripheral conditions

| ID | Condition | Status |
| --- | --- | --- |
| N-WIFI | Wi-Fi (separate from the other peer) | Not run |
| N-CELL | Cellular / mobile data | Not run |
| N-CORP | Restrictive corporate network, UDP blocked (TURN/TLS relay) | Not run |
| N-SHAPE | Lab shaping: 5% loss / 300 ms RTT; 5 s outage | Not run |
| P-WIRED | Wired headset | Not run |
| P-BT | Bluetooth headset | Not run |

## Ordered 3×3 direction matrix

Each cell is a separate run with independent devices/users. W = web, A = Android, I = iOS (caller → recipient). Media evidence follows the [media checklist](../05_TEST_STRATEGY.md#media-evidence-checklist); signalling, HTTP 200 or a provider webhook alone never passes.

| Direction | Chat (send, read sync, offline) | 1:1 call (ring, answer, two-way audio/video) | Device rows used | Status |
| --- | --- | --- | --- | --- |
| W→W | Not run | Not run | _TBD_ | Not run |
| W→A | Not run | Not run | _TBD_ | Not run |
| W→I | Not run | Not run | _TBD_ | Not run |
| A→W | Not run | Not run | _TBD_ | Not run |
| A→A | Not run | Not run | _TBD_ | Not run |
| A→I | Not run | Not run | _TBD_ | Not run |
| I→W | Not run | Not run | _TBD_ | Not run |
| I→A | Not run | Not run | _TBD_ | Not run |
| I→I | Not run | Not run | _TBD_ | Not run |

## Capability rows needing per-platform evidence

From [08_PLATFORM_PARITY.md](../08_PLATFORM_PARITY.md). "Target" is the planned scope, not a result.

| Capability | Web target | Android target | iOS target | Web | Android | iOS |
| --- | --- | --- | --- | --- | --- | --- |
| DM/group/channels, threads, reactions, pins | Full core | Full core | Full core | Not run | Not run | Not run |
| Search and channel discovery | Full | Full | Full | Not run | Not run | Not run |
| Huddles / audio-video | Full foreground | Full | Full | Not run | Not run | Not run |
| Persistent voice rooms | Joinable | Joinable | Joinable | Not run | Not run | Not run |
| Screen sharing / camera / device switching | Supported browsers | Native consent | Native extension/compatibility | Not run | Not run | Not run |
| Push-to-talk, live screen share | Capability-based | Capability-based | Capability-based | Not run | Not run | Not run |
| Meetings, lobby, roles, gallery, hand raise | Full | Full | Full | Not run | Not run | Not run |
| Recording, captions, recap (T002.03 consent) | Full | Full | Full | Not run | Not run | Not run |
| Offline recovery, device sync, notification routing | Policy based | Native queue | Native queue | Not run | Not run | Not run |
| Locked-phone ringing | In-app / notification reopen | Telecom bridge | CallKit / PushKit | Not run | Not run | Not run |
| Message → task/intake/expense regression | Regression | Regression | Regression | Not run | Not run | Not run |
| Accessibility (WCAG 2.2 AA target, screen readers) | Target | Target | Target | Not run | Not run | Not run |
