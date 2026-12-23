# Workplace app design, full reference

This folder is the approved design. Use it to match the app exactly. It is a reference only: do not import, copy or ship any file from it in the app.

| Path | What it is | Use it for |
|---|---|---|
| `screens/<Name>.html` | One screen with all exact values in the `style` attributes | Sizes, spacing, colours, radius, text size and weight, wording, icon names |
| `pictures/<Name>.png` | The same screen as a picture, double size | Comparing with a screenshot of the app |
| `index.html` | All screens in groups | People: open it in a browser |
| `clickable-design.html` | The design as a working app | Behaviour. Open it in a browser. It is about 5 MB, so do not read it as text |
| `opening-animation.html` | The opening animation | Timing and look. Open it in a browser |

The names are the same as in `references/screens.md` of the `workplace-mobile-ui` skill.

## Reading a screen file
- A screen is 390 wide. **1 px is 1 point (pt / dp).** Most are 844 high; long ones show the whole scroll.
- The top 44 is the status bar. Use the real safe area, not a fixed number.
- `data-icon="arrow-left"` is the Lucide icon name, `ArrowLeft` in `lucide-react-native`. The `width` of the svg is the icon size, `stroke-width` its line.
- The font is Atkinson Hyperlegible Next. `font-weight` 500, 600, 700 and 800 are separate font files in the app.
- `flex`, `gap`, `padding` and `border-radius` can be used in React Native as they are. `box-shadow`, `position: sticky`, `grid` and `overflow-y` need the React Native way.
- `href="Name.html"` shows where a button leads. Buttons without a link change something on the same screen: see `references/flows.md` in the skill.
- Take values from the theme of the app. If a value of the design is not in the theme, add it to the theme.
- Splash screens and messages move when they open, so their picture is one moment of the movement.

## If two sources differ
1. A decision of the owner, written in the project (for example `GAPS.md`)
2. The rules in the skill (accessibility, buttons, wording)
3. The screen file and picture here
4. The ready code in the skill

Tell the owner about the difference.

## Checking a match
1. Run the app on a phone 390 points wide with normal text size, and use the same example data as the picture, on a test server.
2. Take a screenshot and scale it to 780 wide. Leave out the status bar and the home bar.
3. Look at both side by side: order, spacing, sizes, colours, icons, wording.
4. Sizes and spacing should be within 1 point. Text can be drawn slightly differently on Android and iOS; that is normal.
5. Then check 360 wide and 200% text. There the layout must adapt, not match.

Names, amounts and dates in the design are examples. Never build them into the app.
