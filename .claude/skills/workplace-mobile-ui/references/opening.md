# Opening (splash) screen

Watch it first: open `assets/opening/preview.html` in a browser (play, slow motion, slider, all versions). Stills: `SplashFloors.jpg`, `SplashPanels.jpg`, `SplashReady.jpg`, `SplashToHome.jpg`, `SplashSlow.jpg`, `SplashOffline.jpg`; rules on one page: `SplashRules.jpg`.

The idea: the building that goes up is the same picture as on Home, so the opening ends exactly where the work begins.

## The look of the company (owner, 1 January 2027)
Everything below is the look of Schach Engineers. The app takes the look of the company that is open; `mobile/src/features/look/companyLook.ts` decides it, and the design is in `docs/superpowers/specs/2027-01-01-company-look-design.md`.

- **KaroTrip**: its whole name is the mark, always "Karo" and "Trip" together. In the opening the globe rises and a plane flies over it with the times of the building; it ends as the first picture of its Home (Flights, then Hotels and Visas). No safety line.
- **Nobody signed in**: the mark and the name of the app (`splash-workspace.png`), no company logo, no building, and Sign in shows the name of the app, Workspace, and no company (owner, 1 January 2027).
- **First picture of the phone**: the mark and the name of the app. Android 12 and newer keeps the mark of the last company. An iPhone cannot, so there the mark of the app changes to the company in 260 ms.
- Colours of buttons and states are the same in every look. The red of KaroTrip stays inside its logo, because red means late or failed.

## Two parts
1. **System splash**: only the orange mark, 88 wide and 130 high, in the middle of charcoal `#222527`. Set it with `expo-splash-screen`; it is what Android and iPhone show while the app starts. Same colour as the first screen, so there is no white flash.
2. **Animation**: the first React screen draws the same mark in the same place, hides the system splash, then plays. Use Reanimated (or the project's animation library). Only move, fade and scale; do not animate layout.

## When it plays
- Full, about 6 seconds: **at every start** (owner's decision of 25 December 2026; the drawing had 3 seconds, once a day). The data loads meanwhile. A building that has begun to go up is always finished: it goes up in 4 seconds, stands for 0.7 seconds, and moves to Home in about 1.1 seconds. A tap ends it.
- Short, under 1 second: only when `FULL_ONCE_A_DAY` in `openingRule.ts` is true. The mark goes from the middle straight to its place on Home.
- Not signed in: the logo stays where Sign in shows it, the building fades, the form appears.
- Opened from a call, a message or a notification: no opening at all.
- Loading takes longer than the animation: "Getting your work ready" replaces the safety line and the panel swings gently on the crane (1.3 degrees each way, 2.2 s). After 10 seconds without internet: "No internet. Check your connection." and Try again.
- Reduce motion: the finished picture, no movement.

## Timeline (milliseconds, design screen 390 x 844)
The times below are those of the drawing. The app plays them slower: `BUILDING_MS` and `LEAVE_PACE` in `timeline.ts`.

Ease `A` = cubic-bezier(.2,.8,.2,1), `B` = cubic-bezier(.6,0,.2,1).

| Part | File | Starts | Lasts | From |
|---|---|---|---|---|
| Mark | `brand/mark.svg` | 250 | 430 B | centre 88 x 130, to 52 x 78 at x 60, y 104 |
| Letters | `brand/logo-on-charcoal.svg` (270 wide at x 60, y 104) | 520 | 380 A | 26 to the left, invisible |
| Safety line "Setting highest standard of safety to work at height" | text 16, y 198 | 760 | 360 | invisible |
| Ground | `02-ground` | 250 | 420 A | 90 lower, invisible |
| City | `01-city` | 300 | 520 A | 90 lower, invisible |
| Crane | `03-crane` | 420 | 620 A | 90 lower, invisible |
| Floors 1 to 4, bottom first | `04-floor-1` to `-4` | 380, 530, 680, 830 | 400 A | 78 lower, hidden behind the floor below |
| Steel and deck | `05-frame` | 980 | 380 A | 100 lower, hidden behind the floors |
| Panels 1 to 10 | `06-panel-01` to `-10` | 1120 + 42 each | 260 A | 22 higher, invisible |
| Platform | `08-platform` | 1180 | 240 | invisible |
| Orange panel | `10-panel-on-crane` | 1200 | 850 A | 62 higher, invisible; hide what is above the crane arm |
| People | `09-people` | 1560 | 300 A | 22 higher, invisible |
| Pins | `07-pins` | 1650 | 220 | invisible |
| Ready | | 2100 | | |
| To Home | whole building, mark, white sheet | 2450 | 500 B | see below |
| Home appears | | 2950 | 260 | cross fade |

Distances are in drawing units: multiply by 1.25 on the opening screen.

**Placing the layers.** Every file in `assets/opening` has the same frame (`viewBox="-180 -10 760 560"`), so all images get the same position and size and fit exactly. On the opening: 950 x 700 at x -353, y 283.5. At the end, on Home: 760 x 560 at x -180, y = bottom of the top bar - 10. Drawing order from back to front: city, ground, crane, floor 4, 3, 2, 1, frame, panels, pins, platform, orange panel, people. Lower floors cover the ones that are still rising; clip the group at the foot of the building (418 units from the top of the frame).

**On other phone sizes** keep the picture 390 wide in the middle, fix the logo to the top and the building to the bottom, and extend ground and charcoal to the edges. With large text the building stands up to 80 lower (200%), so that the safety line does not stand on the crane.

At the end the mark moves to its place in the top bar of Home (31 x 46 at x 16) while the letters and the line fade in 150 ms, and a white sheet rises from the bottom to the lower edge of the Home picture. Then swap to the real Home. Home must show the Mivan picture first, so the two pictures match.

## Home pictures
`assets/brand/home-*.svg`: Mivan formwork, Aluminium formwork, Aluminium scaffolding, Cuplock scaffolding, Safety screens. They change every 5 seconds with a short cross fade, have a pause button (44) and the product name beside it, and stop when the screen is not visible. Each has 18 pieces: here 10 are fixed, one orange is next. With real numbers either draw the pieces from data or use the picture as it is and let the big number carry the fact; do not show a count that contradicts the number.

`react-native-svg` can draw all these files (they use gradients, patterns, clip paths and `use`). If a phone drops frames, export the layers as PNG at 3x and animate images instead.

The logo here was redrawn from a 300 pixel file. If the project has the original vector logo, use that one.
