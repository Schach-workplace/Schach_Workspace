## Mobile UI: use the skill first

Before any work on the mobile frontend (screens, components, styles, icons, wording, navigation, notifications, splash, offline states, or a bug that changes how something looks), read `.claude/skills/workplace-mobile-ui/SKILL.md` completely and follow it. It holds the approved design of the Workplace app: a picture of every screen, the theme values, ready components and the behaviour of every flow.

- Find the screen in `.claude/skills/workplace-mobile-ui/references/screens.md` and open its picture before writing code.
- Take colours, sizes and fonts from the project theme. Do not invent new ones.
- Keep existing data, navigation and API logic. The design changes the look and the flow.
- Run `node .claude/skills/workplace-mobile-ui/scripts/check-ui.mjs mobile --changed` before saying that the work is done.
- If a request goes against the skill, say so and ask. If the owner approves the change, update the skill in the same commit, so that it stays true.

## Mobile UI: match the design exactly
- Before you build a screen, open docs/mobile-design/screens/<Name>.html for the exact values and docs/mobile-design/pictures/<Name>.png for the look. The names are in the skill's references/screens.md.
- 1 px in the design is 1 point in the app. Use the exact spacing, sizes, radius, colours, text sizes, weights, wording and icons. Values come from the theme. If one is missing there, add it to the theme.
- Do not estimate a value from a picture when the screen file has it.
- The folder is a reference only. Never import or ship files from it, and never build its example names, amounts or dates into the app.
- A screen is done only after a visual check: take a screenshot of the app at 390 points wide with the same example data on a test server, and compare it side by side with the picture. Sizes and spacing must be within 1 point. Fix every difference, or write down why it must stay.
- Then check 360 wide and 200% text. There the layout must adapt and nothing may be cut off.
- If the design and the skill differ, follow the order in docs/mobile-design/README.md and tell me.

## Help center: change it with the code

The website and the app have one help center (articles in `shared/help/topics/`, rules in `shared/help/README.md`). The owner wants it to be right after every change.

- When you change a screen, a word, a flow, a right or a limit on the website, in the app or on the server, correct the articles in the same commit. New function: new article. Removed function: remove its article.
- Run `node scripts/help/check.mjs` before you say that the work is done. It names the articles whose screens changed. Read each one beside the new code, correct it, then run `node scripts/help/check.mjs seen <id>`. Never run `seen` for an article that you did not read.
- The check sees only words. When the behaviour changes and the words stay, search `shared/help/topics/` for the articles about it yourself.
