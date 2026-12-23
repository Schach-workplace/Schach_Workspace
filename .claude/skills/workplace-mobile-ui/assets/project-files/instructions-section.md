## Mobile UI: use the skill first

Before any work on the mobile frontend (screens, components, styles, icons, wording, navigation, notifications, splash, offline states, or a bug that changes how something looks), read `.claude/skills/workplace-mobile-ui/SKILL.md` completely and follow it. It holds the approved design of the Workplace app: a picture of every screen, the theme values, ready components and the behaviour of every flow.

- Find the screen in `.claude/skills/workplace-mobile-ui/references/screens.md` and open its picture before writing code.
- Take colours, sizes and fonts from the project theme. Do not invent new ones.
- Keep existing data, navigation and API logic. The design changes the look and the flow.
- Run `node .claude/skills/workplace-mobile-ui/scripts/check-ui.mjs MOBILE_FOLDER --changed` before saying that the work is done.
- If a request goes against the skill, say so and ask. If the owner approves the change, update the skill in the same commit, so that it stays true.
