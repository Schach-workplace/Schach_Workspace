# Known limitations and release gates

| Gate | Status |
| --- | --- |
| iOS native runtime | Blocked on a supported iOS device or simulator and an installable Workspace build. Bundle export is recorded separately. |
| Android native runtime | Blocked on a connected device or usable emulator. The local system has no attached Android device. |
| Maestro end-to-end | CLI checks passed for flow syntax. None of the Android or iOS flows ran on a native target. |
| Device visual, accessibility and keyboard acceptance | Pending native screenshots, TalkBack and VoiceOver sessions, system large text, Android Back, iOS gestures, keyboard and notches. |
| Native performance | Startup, memory, frame times and long-scroll performance remain unmeasured on supported hardware. |
| Providers | LiveKit media, APNs/FCM delivery, denied permissions and provider or transport failure require isolated device fixtures. |
| Full app scoring | Numeric baseline and final scores are withheld because visual, platform and native performance criteria could not be verified. |

Browser fixture captures verify the selected component views and measured geometry at the captured settings. They do not cover all roles, all states or a native rendering engine. No claims are made about uncaptured states. [Fixture comparison](BEFORE_AFTER_COMPARISON.md)
