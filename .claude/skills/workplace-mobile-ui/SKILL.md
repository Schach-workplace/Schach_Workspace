---
name: workplace-mobile-ui
description: The approved UI and UX of the Schach Engineers "Workplace" mobile app (Android and iOS, React Native with Expo). Use this skill FIRST for any work on the mobile frontend, before writing or changing code - new screens, restyling, components, buttons, colours, icons, forms, chat, calls, meetings, tasks, expenses, KPIs, notifications, splash screen, offline states, toasts, accessibility, bug fixes that touch the look, and reviews of mobile UI. Use it even when the request only says "fix this screen", "add a button" or "make it look better", and does not mention design. Not for backend, web admin or database work.
---

# Workplace mobile UI

Workplace is the internal app of Schach Engineers (aluminium and Mivan formwork, scaffolding, safety screens). The founder, managers and site engineers use it: on site, in sunlight, with one hand, sometimes with gloves, large text or weak internet. **Ease of access is the first goal of this design**, so when two solutions look equally good, take the one that is easier to read and press.

The design is finished and approved. The job is to build it faithfully on top of the code that already exists, not to invent a new look.

## How to work

1. **Find the screen.** Open `references/screens.md`, find the name, then open the picture that the list gives for it (in `assets/screens/`; states of one screen stand side by side in one picture). Look at the picture before writing code; it answers most questions about order, size and wording. Also open the pictures of the states beside it (empty, error, offline, sheet open).
2. **Read the flow.** Find the matching part of `references/flows.md`. A picture cannot show that approving needs a tick first, that rejecting needs a reason, or that a guest may ask only twice. List these rules for yourself and tick them off at the end.
3. **Read the existing code of that screen.** Keep its data, navigation, permissions, translations and API calls. The design changes how things look and flow. It is not a reason to rewrite logic that works.
4. **Use shared parts.** Look for this design's theme and components in the project (they come from `assets/code/`). If they are not there yet, add them first, fitted to the project's own structure and styling method. A colour or size typed directly into a screen is how designs drift apart, so take every value from the theme.
5. **Build all states**, not only the happy one: loading, empty, error, no internet, long names, 200% text, no permission.
6. **Check** against the list at the end, then tell the person what was built, what differs from the design and why.

## Rules that hold on every screen

Each has a reason; keep the reason in mind for cases not covered here.

- **Orange `#F88918` means "you can act here".** One main action on a screen is orange. If everything is orange, nothing stands out. Text and icons on orange are charcoal `#222527`, never white: white on orange is too weak to read (about 2.4 to 1).
- **The company gives the look, not the colours.** Logo, opening and Home pictures follow the open company (Schach Engineers or KaroTrip, `mobile/src/features/look`). Buttons, states and layout are the same for both. See `references/opening.md`.
- **Light mode only.** There is no dark mode in this app. Set `userInterfaceStyle: "light"`. Top bar, tab bar, calls and messages are charcoal; content is white and light grey.
- **Never colour alone.** Every status has its own shape, colour and word. Some people cannot see the red.
- **Slim buttons.** 46 high, round ends, only as wide as their words. Full-width slabs were tried and rejected by the owner as bulky. The only full-width button is Sign in.
- **Nothing you tap is under 44 x 44.** Slim does not mean hard to press.
- **One straight top bar on every screen**, with an icon-only back arrow at the left. Only Home and Sign in have no back arrow. Icons in the bar have no visible word, so each needs a spoken label.
- **Video keeps its size.** On a call, notices float over the picture, one at a time, and leave after 5 seconds. They never push the video down.
- **Every result is told.** Success, refusal, failure and "something is missing" each use the message card (`Message.tsx`). A failure stays until the person acts and offers Try again.
- **Text must grow.** Support 200% text: no fixed heights around text, let rows wrap, never set `allowFontScaling={false}`. The smallest text is 14.
- **Simple words.** Short sentences, sentence case, the name of the thing. The button "Approve" leads to the message "Expense approved". See `references/accessibility-and-words.md`.
- **Respect "reduce motion".** With it on, show the end state directly.

## Which button goes where

| Screen | Main action | Part |
|---|---|---|
| A list (Tasks, Chat, Meetings, Calendar, a goal) | Floating button, bottom right, over the list | `FloatingButton` |
| A form or a detail (new task, expense, task) | Slim white strip at the bottom: short note left, button right | `ActionStrip` + `Button kind="primary"` |
| A decision (approve or reject) | The same strip: quiet button first, orange last | `ActionStrip` |
| Inside a row or card (Join, Review now, Ask) | Small charcoal button | `Button kind="dark"` |
| Everything else on white | Outlined button | `Button kind="line"` |
| Share, export, download, edit | Icon in the top bar | `TopBar actions` |
| A choice between 2 to 4 short words | One soft track, chosen part filled | `ChoiceSwitch` |
| A choice between more | A sheet from the bottom with a list | `Sheet` |
| A call | One row of round buttons, red one last | `CallParts` |

The note on the strip ("Deadline is missing", "1 check left") says why nothing happens yet. That is why buttons are never greyed out: a grey button does not explain itself.

## What to read when

| Working on | Read |
|---|---|
| Any screen, first step | `references/screens.md` and the picture, then its part in `references/flows.md` |
| Colours, text sizes, spacing, icons, motion | `references/foundations.md` |
| Buttons, bars, rows, fields, sheets, messages | `references/components.md` |
| Tasks, approvals, chat, calls, meetings, guests, app closed, offline | `references/flows.md` (has a contents list) |
| Splash and opening animation | `references/opening.md` |
| Labels, screen readers, wording | `references/accessibility-and-words.md` |

Ready code, type checked and compared with the design: `assets/code/` (`theme.ts`, `Button`, `FloatingButton`, `ActionStrip`, `ChoiceSwitch`, `TopBar`, `ListRow`, `Field`, `Tick`, `Sheet`, `ScreenState`, `Message`, `CallParts`). It needs `lucide-react-native`, `react-native-svg`, `react-native-safe-area-context` and `@expo-google-fonts/atkinson-hyperlegible-next`. If the project already has a component for the same job, change that one to match instead of adding a second.

**The screen files win over the ready code.** If a size, colour or word in `docs/mobile-design/screens/<Name>.html` differs from `assets/code/`, build what the screen file shows and tell the owner. The one exception is a decision of the owner: the top bar has one size on every screen (back area 48 wide, icon 26, row 52 high, no space above the row) and a tick row has 6 above and 6 below.

Pictures to use in the app: `assets/brand/` (logo, mark, five product pictures for Home) and `assets/opening/` (layers of the opening animation; `preview.html` plays it in a browser).

## Do not copy from the pictures

Names, tasks, amounts, dates and phone states in the pictures are examples (Rohan Mehta, Aditi Rao, `EXP-0007`, `meet.example`). Use real data. If a screen shows something the backend cannot give yet, build the screen so that part can be absent, and list it for the person. Do not fake it.

## When the design has no answer

Take the nearest screen in the design and follow its pattern. If it is a real decision about the product (who may do something, what happens to data), ask the person. The owner has answered the questions that were open (24 December 2026):

- Co-hosts can approve guests.
- On the lock screen the name of a caller shows. Names and words of messages, meetings and guests are hidden until the person switches them on.
- Everyone can set priority Critical, because a site engineer must be able to mark a danger.
- Chat has no GIFs and no stickers.
- Members get the same Home, with their own numbers.
- Last seen and online are always visible to everyone in the company. The page LastSeen only explains it, without the choices in its picture. The row in Account says "Always on in your company".
- A recording starts at once and everyone is told. RecordingConsent is a notice, "This call is being recorded", with OK and Leave, for everyone, also guests and people who join later. The red Recording sign stays visible. Live captions still ask for consent.
- Every tool that works in the app today stays in the app. Pages without a picture are built in the style of the nearest existing screen, from their description in `docs/mobile-redesign/GAPS.md` (the owner's decision of 24 December 2026). The old screen stays until the new page has everything that it could do.
- Long lists load by themselves (the owner's decision of 24 December 2026): the next rows come about one screen before the end, with `useAutoMore`, `useRowsInSteps` and `LoadMore` of `mobile/src/ui/loadMore.tsx`, or `onEndReachedThreshold={1}` in a FlatList. After a failure the list waits for "Try again". Search, counts and totals always use all rows. A button "Show more" stays only where other content stands below the list.
- Light theme only, also when the phone is in dark mode.

## Before saying it is done

- [ ] Compared with the picture: order, spacing, wording, one orange action
- [ ] Every rule of the flow is there (required ticks and reasons, limits, who may do it)
- [ ] `node <this skill>/scripts/check-ui.mjs <mobile folder> --changed` finds nothing, or each finding is explained
- [ ] Values come from the theme; no new colours, no new font
- [ ] Every tap area is at least 44 x 44; icon-only buttons have a spoken label
- [ ] Status shown with shape, colour and word
- [ ] 200% text: nothing cut off, nothing overlaps
- [ ] Loading, empty, error and no internet are built
- [ ] Every action ends in a message or a visible change; failures offer Try again
- [ ] Back works with the arrow, the Android back button and the iOS swipe; a form with changes asks before it closes
- [ ] Keyboard does not cover the field or the action strip
- [ ] Tested on a small Android phone (360 wide) and an iPhone with a home bar
- [ ] The project's own type check, lint and tests pass
