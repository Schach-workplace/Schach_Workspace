# Native design tokens

[Source](../../mobile/src/mobileTheme.ts) · [Appearance resolution](../../mobile/src/design/theme.ts) · [Expo configuration](../../mobile/app.config.ts)

The device appearance selects the palette at the Gluestack provider. Existing module-level StyleSheets use light tokens. Native wrappers resolve semantic paint properties at render time. Keep source values distinct, including the exact spelling of `surface` and `onAccent`. Use `usePalette()` for native hosts outside those wrappers. Video, recording and logo plates use fixed media colors.

| Role | Light | Dark |
| --- | --- | --- |
| Canvas / surface / muted | `#f7f6f2` / `#ffffff` / `#efefeb` | `#121715` / `#1b2220` / `#27302d` |
| Text / secondary | `#19251f` / `#4b5851` | `#f4f5f4` / `#c0cac4` |
| Divider / control outline | `#d7dbd4` / `#737d76` | `#3c4742` / `#89968f` |
| Action / pressed / on action | `#a73c12` / `#842d0d` / `#fff` | `#ffa95f` / `#ffbc80` / `#171717` |
| Selected / keyboard focus | `#fff0e5` / `#155789` | `#382819` / `#9bcfff` |
| Error / surface | `#902e29` / `#fff0ed` | `#ffaba6` / `#402323` |
| Warning / surface | `#795018` / `#fff3d6` | `#ffce79` / `#3b2d14` |
| Success / surface | `#255b43` / `#e9f5ec` | `#8ae2ae` / `#163629` |
| Attention / disabled text | `#8e2929` / `#59625c` | `#ffaba6` / `#b4bfb9` |
| Brand / ink | `#f88918` / `#171717` | Same |

Use the system font. Display uses 30/38, heading 24/32, title 20/27, record 17/24, body 16/24, support 14/21 and metadata 13/19. Let text grow and controls wrap. The bottom bar reserves the system inset and scales compact labels to 1.6×.

Use 4, 8, 12, 16, 20, 24, 32 or 40 logical units. Shared touch targets start at 48. Primary actions and inputs start at 52. Use a 16-unit gutter below 360 and 20 otherwise. Forms cap at 560, workspace content at 920. Control and panel radii are 12 and 16.

First-run artwork enters over 240 ms, text over 180 ms and the action over 160 ms. All respect the device motion preference. Full sheets use native presentation and suppress the slide with reduced motion. Compact dialogs switch to a fade. Keep navigation and access checks independent of animation completion.

[Theme regressions](../../mobile/src/design/theme.test.ts) check semantic color uniqueness, nested style resolution, text contrast and the control outline in both palettes. Validate platform rendering separately.
