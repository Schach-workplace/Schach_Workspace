# What the phone test finds

The test goes on when something fails. Every failure is written here first. After the last test, each one is repaired and tested again on the phone.

- **App**: a fault in the app. **Test**: the test asked for something old or wrong, the app is right. **Phone**: the phone was used, locked or not connected.
- State: open, repaired (code changed, not yet seen on the phone), done (passed on the phone after the repair).

## Findings

| No. | Test | What happened | Kind | State |
|---|---|---|---|---|
| 1 | `shell/tabs` | The test looked for the round button Calendar on Home. Only people who can only read have it. The others use the link beside "Your day" | Test | repaired |
| 2 | `more/find-page` | More, then Calls: the page Chat opens, not a page Calls. To check: is this right or a wrong link | App? | open |

## New failures, not looked at yet

