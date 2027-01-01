# Foundations

Exact values are in `assets/code/theme.ts`. This page says how to use them.

## Colour

| Name | Value | Use |
|---|---|---|
| orange | `#F88918` | The one main action, the active tab icon, unread dot. Text on it: ink |
| ink / bar | `#222527` | Main text, top bar, tab bar, dark button, chosen part of a switch |
| barRaised | `#3A4043` | Round call buttons, chips on charcoal |
| page | `#F2F3F3` | Screen background |
| card | `#FFFFFF` | Rows, fields, sheets, action strip |
| sub | `#50585C` | Second line, icons beside labels |
| line | `#D3D7D8` | Hairline between rows |
| control | `#6D7579` | Edge of fields and outlined buttons |
| soft / track | `#E6E8E9` / `#DDE1E3` | Icon boxes / background of a switch |
| onBarSub | `#C9CFD1` | Second line on charcoal |

Status colours, text and soft background: blue `#0B5A94` `#E4F0F9` (waiting), green `#1D6B3F` `#E3F3E9` (done), red `#A8231B` `#FBE7E5` (late, blocked), grey ink on `#E6E8E9` (normal). Red for ending a call is `#C62F25`; green for answering is `#1E7A46`.

Orange is a fill, not a text colour on white: orange words on white cannot be read well. A link is ink, bold and underlined.

## Text

Font: **Atkinson Hyperlegible Next**, made for people with low vision (it separates 0 and O, 1 and l). Bundle it; do not fall back silently. React Native needs one family name per weight, see `font` in the theme.

| Use | Size / weight |
|---|---|
| Big number on Home | 62 / 800 |
| Title of a main tab | 26 / 800 |
| Title of a screen with a back arrow, section heading | 19 / 800 |
| Sheet title | 21 / 800 |
| Row title | 17 / 700 |
| Body | 17 / 500 |
| Field label, button | 16 / 700 |
| Second line of a row | 15 / 500 |
| Tab label, call button label, time in a chat | 14, the smallest |

Sentence case everywhere. No capitals for whole words, no wide letter spacing, no middle dots between facts; use a comma ("30 min, 4 people").

## Space and shape

Side margin 16. Top bar: row 52 high, back area 48 wide, 0 between the status bar and the row. Tick row: 6 above and 6 below. Gap between related things 8 to 12, between groups 20 to 28. Corners: fields 12, cards 16, sheets 22 at the top, buttons and switches fully round, icon boxes a quarter of their size. Rows touch each other with a hairline between them; do not put each row in its own floating card.

## Icons

Lucide only, line width 2, size 24 (17 in a second line, 20 in a button, 26 for the back arrow, 25 for the other icons in the top bar). No emoji as icons in the interface. One icon has one meaning in the whole app:

| Area | Icons |
|---|---|
| Tabs | house Home, clipboard-list Tasks, message-circle Chat, bell Inbox, menu More |
| Status | circle To do, contrast In progress, eye Waiting for review, hourglass Waiting for approval, circle-check Done, octagon-x Blocked, clock-alert Late |
| Do | plus New, message-square-plus New chat, calendar-plus New meeting, send-horizontal Send, pencil Edit, search, sliders-horizontal Filters, share-2 Share, download Save, undo-2 Undo, x Close, trash-2 Delete, refresh-cw Try again |
| Work | flag Priority, user Owner, calendar Date, timer Time, list-checks Checklist, folder-kanban Project, receipt-indian-rupee Expense, paperclip File, camera Photo |
| Calls | mic / mic-off, video / video-off, phone / phone-off, volume-2 Sound, screen-share Present, ellipsis More, users People, captions, circle-dot Record, scroll-text Minutes, user-plus Invite, link Guest link |
| Other | sparkles Ask AI, wifi-off No internet, triangle-alert Failed, circle-alert Something missing, info |

## Motion

Motion shows what changed; it does not decorate. Things that arrive use `cubic-bezier(.2,.8,.2,1)`.

| What | Time |
|---|---|
| Sheet rises, new screen slides in from the right | 300 to 320 ms |
| Message card drops in | 340 ms |
| Small thing appears (tick, reaction) | 280 to 300 ms, scale from .8 |
| Fade | 200 ms |
| New chat message | 320 ms, up a little and fade |

With "reduce motion" on, skip movement and show the result.
