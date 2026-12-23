# Accessibility and words

## Accessibility
- **Contrast**: 4.5 to 1 for text, 3 to 1 for edges that matter and icons. The theme colours already meet this in the pairs described in `foundations.md`. Check any new pair.
- **Size**: 44 x 44 at least; 8 between neighbours. Use `hitSlop` only when the drawn thing must stay smaller.
- **Spoken labels**: every icon-only button has `accessibilityLabel`. Say the action and the thing: "Join Podium drawings review", not "Button". A toggle says its state. A picture that only decorates is hidden from the screen reader.
- **Roles and state**: `button`, `link`, `header`, `radio` with `checked`, `switch` with `checked`, `alert` for failures. Announce messages with `AccessibilityInfo.announceForAccessibility` or a live region.
- **Reading order** follows what is seen. A row is read as one sentence: title, status, date, person.
- **Large text**: test at 200%. Rows stack, the action strip wraps, a switch may become two lines. See `MainLarge.jpg` and `InboxLarge.jpg`.
- **Motion**: anything that moves by itself for more than 5 seconds has a pause button (the product pictures on Home do). Follow "reduce motion".
- **Time**: do not make people race. Messages with Undo stay 7 seconds, failures stay. After a guest request leaves the screen it is still in People.
- **Hearing**: captions in calls; ringing also vibrates and shows on screen.
- **One hand**: main actions are at the bottom, within reach of the thumb.

## Words
Readers have different levels of English. Write as you would say it on site.

| Instead of | Write |
|---|---|
| Submit, OK, Proceed | The action itself: Create task, Send, Join |
| An error occurred | Could not send. Check your connection. |
| Are you sure? | Approve this expense? You cannot undo this. |
| Invalid input | Choose a deadline. |
| Overdue | 3 days late |
| Pending approval | Waiting for approval |
| Successfully saved! | Saved |

- An action keeps its name: button "Approve", message "Expense approved".
- Say who and what next: "Finance can pay it now."
- Dates: "Today", "Tomorrow", "Sat 26 Dec". Times: "4:30 pm". Money: ₹12,500.00 with Indian grouping.
- Last seen: "Last seen today at 4:02 pm", "Last seen yesterday at 5:40 pm".
- No blame, no jokes in errors, no exclamation marks.
- Put all words in the project's translation files; Hindi and Marathi may follow, and they are longer. Leave room.
