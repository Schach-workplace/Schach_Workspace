# Components

Code for the parts marked with a file name is in `assets/code/`. Pictures: `assets/screens/Parts.jpg`, `Toasts.jpg`, `Icons.jpg`, `Colours.jpg`.

## Top bar (`TopBar.tsx`)
Charcoal, one straight row, 52 high, directly under the status bar with no extra space above it. Back arrow (area 48 x 52, icon 26, no word), then title 19 and an optional second line 15, then at most three icons. This one size holds on every screen, also where a screen file draws the back area 44 or 46 wide (decision of the owner). The main tabs use the 26 title with the company name under it; tapping the company opens "Switch company". Spoken label of back: "Back to Tasks", or "Go back without saving" on a form. In a chat the picture (42) stands between arrow and name, and the name opens the details.

## Tab bar
Charcoal, five tabs, 62 high plus the home bar. Icon 26 and a word 14. Active: orange icon, white bold word, and a 4 high orange line at the top. Inbox shows an orange count, spoken as "Inbox, 8 unread". Hidden in chats, calls, forms and sheets.

## Buttons (`Button.tsx`, `FloatingButton.tsx`)
46 high, floating 52. Width follows the words; two buttons sit side by side, the main one last. While working, the button shows a spinner and a word ("Saving…") and does not fire twice. Kinds: primary, dark, line, onDark, danger. `danger` only for what cannot be undone.

## Action strip (`ActionStrip.tsx`)
White, hairline on top, at the bottom of forms and details. Note 15 at the left, buttons right. Above the tab bar when the screen has one, otherwise it holds the space of the home bar.

## Switch between choices (`ChoiceSwitch.tsx`)
44 high track `#DDE1E3`; chosen part charcoal with white words. For filters and small choices of 2 to 4 short words. Dates are separate round chips instead (Today, Tomorrow, In a week, Pick a date) because the last one opens a calendar.

## Rows (`ListRow.tsx`)
At least 72 high, white, hairline between. Icon box or picture 44, title 17 bold (wraps, never cut to one line for tasks), second line 15 with small icons, then an arrow. The whole row opens the thing. If a row has its own button (Join), it replaces the arrow. People are a circle with initials when there is no photo.

## Fields (`Field.tsx`)
Label above, 16 bold, with "(required)" in normal weight. Box 54 high, corner 12, edge 2 in `control`, white. Help 15 below. Error: red edge, icon circle-alert and a sentence that says what to do ("Give the task a title."). The label never disappears into the box. A field that opens a list has a chevron-down.

## Sheet (`Sheet.tsx`)
Rises from the bottom over a dark layer. Title 21 left, "Close" with x at the right (44 high), content, then an action strip. A list where one thing is chosen closes itself on the tap; a list with several choices ends with "Done". Back button, swipe down and a tap on the dark layer also close it. Move screen reader focus into it and back afterwards.

## Message card (`Message.tsx`)
One card for every result, under the top bar, so it never covers the message box or the main button.

| Kind | When | Stays |
|---|---|---|
| done | Saved, sent, approved, joined | 4 s |
| refused | Rejected, declined, removed; with Undo when possible | 4 s, 7 s with Undo |
| failed | Not sent, not saved, no network | until the person acts |
| missing | One more thing is needed first | 4 s |
| working | Uploading, joining | changes into done or failed |
| info | Good to know | 4 s |

Title says what happened, second line says what comes next. Example: "Expense approved", "Finance can pay it now."

## Connection strip
Inside the top bar under the title, stays until the network is back. Off: "No internet", "Showing 4:05 pm data.", Settings. No signal: "Your work is kept on this phone.", Try again. Slow: "Photos may take longer." Back: green "Back online" for 3 seconds. Colour `#3A4043`, back online `#1E7A46`.

## On and off
Switch 62 x 36 with the word On or Off beside it and a tick on the knob. The row says what it means in both states ("We can hear you" / "Others will not hear you").

## Ticks (`Tick.tsx`)
Box 30, corner 8, charcoal when ticked. The whole row can be pressed, at least 56 high, with 6 above and 6 below.

## Empty, loading and error screens (`ScreenState.tsx`)
Icon in a soft circle, one short heading, one sentence, one button. Say what to do, not only what is wrong.

## Calls (`CallParts.tsx`)
`CallRow` holds round controls 52 with a word 14; `EndCall` is the last. `CallNotice` floats over the lower part of the video, shows the newest notice for 5 seconds and never changes the size of the video. Place it in the same View as the video.
