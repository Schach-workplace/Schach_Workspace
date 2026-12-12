# Design tokens

Use the live palette in `mobileTheme.ts`. Workspace keeps its orange brand and a light native theme. Dark mode would require paired values and platform verification. [Token source](../../mobile/src/mobileTheme.ts) · [Native configuration](../../mobile/app.config.ts)

| Role | Value |
| --- | --- |
| Canvas / surface / muted surface | `#f7f6f2` / `#ffffff` / `#efefeb` |
| Text / secondary | `#19251f` / `#4b5851` |
| Border / control border | `#d7dbd4` / `#818b82` |
| Action / pressed / on action | `#a73c12` / `#842d0d` / `#ffffff` |
| Selected surface / keyboard focus | `#fff0e5` / `#a73c12` |
| Error / error surface | `#902e29` / `#fff0ed` |
| Success / success surface | `#255b43` / `#e9f5ec` |
| Attention badge | `#8e2929` |
| Disabled text | `#59625c` |

Native sizes are logical points on iOS and density-independent pixels on Android. Spacing is 4, 8, 12, 16, 24 and 32. Common touch controls start at 48 and text inputs at 52. Gutter is 20. Control and panel radii are 12 and 16. The frame caps content at 920 and sheet forms at 560. Headlines use 30 with 36 leading, body uses 16 with 24 leading, and supporting copy uses 14 with 21 leading. A 34 display role and a 20 title role support major headings. Native text scaling still applies to content.

The system uses borders instead of a custom elevation stack. Shared sheets open without custom animation. Navigation retains the platform stack transition. Use a shared token when adding a color or dimension that recurs across modules.
