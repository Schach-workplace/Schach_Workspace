# What the phone test finds

The test goes on when something fails. Every failure is written here first. After the last test, each one is repaired and tested again on the phone.

- **App**: a fault in the app. **Test**: the test asked for something old or wrong, the app is right. **Phone**: the phone was used, locked or not connected.
- State: open, repaired (code changed, not yet seen on the phone), done (passed on the phone after the repair).

## Findings

| No. | Test | What happened | Kind | State |
|---|---|---|---|---|
| 1 | `shell/tabs` | The test looked for the round button Calendar on Home. Only people who can only read have it. The others use the link beside "Your day" | Test | repaired |
| 2 | `more/find-page` | The entry "Calls" opened Chat. Calls start in a chat (decision D-CALL-PAGE), so the entry has no tile any more. The search still finds the word and opens Chat | App | repaired |
| 3 | `calls/ringing-cancel` | **The first call after installing does nothing.** Android asks for the microphone, the person allows it, and the call is lost without a message. While the question of Android is on the screen, the app throws away its page and its requests. A second tap works. The same can happen with the first voice note, video call and meeting | App | repaired |
| 4 | `tasks/share-list` | After the share page the menu stayed open and no message came: the app read the access again meanwhile and took the file as not shared. The same in Knowledge and Reports | App | repaired |
| 5 | `tasks/create-missing` | "2 things are missing" leaves by itself after some seconds. The test looked too late | Test | repaired |
| 6 | `chat/list-search` | Kabir Patel stands further down in the list of people. The test did not scroll | Test | repaired |
| 7 | `meetings/missing-field` | The keyboard covered "This time is over" | Test | repaired |
| 8 | `goals/goal` | The server asks for a first result, so a goal without one cannot be made on the phone. The app tests check this text; the phone test leaves this part out | Test | repaired |
| 9 | `shell/old-pages` | A writing mistake in the test | Test | repaired |
| 10 | `reports/report` | The first late task waits for a check, so its check page opens. That is right | Test | repaired |
| 11 | `chat/open-photo-file` | Android 11 does not let any app save in the top folder. The test must choose another one | Test | repaired |
| 12 | `shell/switch-company` | The company was switched. The message "Company switched" was not seen in time. To check: does it show, and long enough | Test? | repaired |
| 13 | `shell/opening` | Without internet the app opens with the saved data and says so. The test waited for the older words | Test | repaired |
| 14 | `chat/voice-note` | The first voice note was lost after "Allow". The same fault as number 3 | App | repaired |
| 15 | `chat/attach-photo`, `chat/attach-file-too-big` | Android 11 has another page for files and photos. The test did not know the way | Test | repaired |
| 16 | `chat/conversation` | The answer was sent. The test expected the question twice in the words for the screen reader | Test | repaired |
| 17 | `chat/edit-delete` | The keyboard was closed already after Send, so the test went back to Home by mistake. The same step stood in five more tests | Test | repaired |
| 18 | `chat/send-later` | The time page works. The test looked for older words of "am" and "pm" | Test | repaired |
| 19 | `chat/forward` | Forwarding works, both chats got the messages. The message "This cannot be forwarded" left before the test tool looked: over Wi-Fi it is slow. The test runs on the emulator again | Test | to repeat |
| 20 | `chat/chat-settings` | The question "Archive this chat?" is right. The test counted the button under the sheet too, and Android 11 does not list that one. The same step stood in five more tests | Test | repaired |
| 21 | `chat/group-create` | The list of people is longer than the screen. The test did not scroll | Test | repaired |

## New failures, not looked at yet

