# Known limitations and release gates

| Gate | Status |
| --- | --- |
| iOS native runtime | Blocked on a supported iOS device or simulator and an installable Workspace build. Bundle export is recorded separately. |
| Android native runtime | Moto Edge 70 Fusion on Android 17 passed foreground sign-in, task search, detail navigation, company switch, calendar month navigation, finance history and paged Inbox read cutoff in Expo Go against the isolated fixture. A signed installation and provider checks remain open. |
| Maestro end-to-end | CLI checks passed for flow syntax. None of the Android or iOS flows ran on a native target. |
| Device visual, accessibility and keyboard acceptance | Pending native screenshots, TalkBack and VoiceOver sessions, system large text, Android Back, iOS gestures, keyboard and notches. |
| Native performance | Startup, memory, frame times and long-scroll performance remain unmeasured on supported hardware. |
| Providers | LiveKit media, APNs/FCM delivery, denied permissions and provider or transport failure require isolated device fixtures. |
| Full app scoring | Numeric baseline and final scores are withheld because visual, platform and native performance criteria could not be verified. |

Browser fixture captures verify the selected component views and measured geometry at the captured settings. They do not cover all roles, all states or a native rendering engine. No claims are made about uncaptured states. [Fixture comparison](BEFORE_AFTER_COMPARISON.md)

The [Moto test record](../workplace-mobile-audit/gates.md#moto-wireless-follow-up) covers this isolated development run. Device discovery and bundle preparation do not count as native workflow acceptance.
