# Local tools and platform availability

The baseline host runs Windows 11 x64, Node 24.19.0, npm 11.17.0 and Python 3.14.3. The repository uses Expo 58, React Native 0.88.1, React 19.3, Expo Router, TypeScript 6, ESLint and Vitest. Existing dependencies cover safe areas, date selection, notifications and the LiveKit call runtime. [Mobile manifest](../../mobile/package.json)

| Tool | Action and observed result |
| --- | --- |
| UI/UX Pro Max | Used the installed skill to generate a Workspace design direction and look up React Native keyboard, layout and list guidance. Existing Workspace orange and system fonts were retained. |
| Android and iOS design references | Used the platform accessibility and native interaction guidance. Installed the MIT `mobile-design-ios` and `mobile-design-android` skills at `dfd45bfa`. Mobile Design OS overlaps that coverage. A third-party skill without an identified repository license was excluded. |
| Mobile MCP | Installed and registered Apache-2.0 `@mobilenext/mobile-mcp@1.0.21`. Its stdio handshake returned 36 tools and device discovery returned zero local targets. This already running session does not load the new connector as a built-in tool. |
| Maestro | Installed 2.13.0 and a Temurin 21 JRE after checking release SHA-256 digests. Registered the Maestro MCP launcher. All eight YAML files passed `check-syntax`. The device listing only found Chromium. |
| Android platform tools | Installed Google's Windows platform tools 37.0.4, command-line tools 24.0, Android 37.0, build-tools 37.0.0, NDK 27.1.12297006 and CMake 3.22.1. Used a checksum-verified Temurin 21 JDK. ADB reported zero attached devices. Windows Hypervisor Platform was disabled on this host. |
| Browser fixture tools | Used the repository's Vite fixture harness with RN Web and an isolated headless Edge process. External fixture traffic was blocked. |
| Code review graph | Checked the existing graph and verified relevant relationships against the current source because its index predated the baseline. |
| Xcode and iOS Simulator | No macOS target is available on the Windows host. |

vPhone Windows is an experimental iOS emulator. Its documented default maker requires 150 GiB free on one drive and needs an unencrypted device `.ipa` to run Workspace. The largest available drive had about 131 GiB free and no Workspace `.ipa` was present. Its Intel Arc support is limited in the project's compatibility evidence. It was evaluated from source documentation and left uninstalled. [Requirements](https://atomsprout.com/vphone-windows/docs/guide/requirements) · [IPA support](https://atomsprout.com/vphone-windows/docs/guide/install-apps)

The tools use local or fictional test data. No paid tool or hosted build subscription was used.
