This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Native design and verification

- The look and the flow of every screen are decided by the skill `../.claude/skills/workplace-mobile-ui/SKILL.md` and by `../docs/mobile-design/` (`screens/<Name>.html` for exact values, `pictures/<Name>.png` for the look). Read the skill completely before changing any screen. If they differ, follow the order in `../docs/mobile-design/README.md`.
- New screens use only the theme and components in `src/ui/`. `src/mobileTheme.ts`, `src/MobileUI.tsx`, `src/ConnectUI.tsx` and `src/GluestackUI.tsx` belong to the old screens. They stay until the old screens are gone, and nothing new uses them.
- Use readable wrapping text, visible field labels, accessible roles and states, and at least 48 dp/pt for shared touch controls. Verify narrow and wide layouts, larger text, current safe areas, and keyboard dismissal.
- Use Android system Back and iOS native presentation. Keep the existing notification and deep-link routes, server authorization, confirmation gates, business logic, and API contracts.
- Other design tools and skills (for example Impeccable) may give advice. If it goes against our design, our design wins.
- Use Mobile MCP on an available native target and the flows in `.maestro/` for critical journeys. Use fictional fixtures or an explicitly isolated test server. Record device, OS, scope, results, and blockers in `../docs/mobile-redesign/evidence/<TaskID>/`.
- Keep inventory and test evidence current. Bundle builds, component regressions, and browser layout captures each prove different things. Report device evidence only when it was collected.
