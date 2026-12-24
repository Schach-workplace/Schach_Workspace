# M7-T21: the old chat files

Found by reading the files and by a text search over `mobile` on 2026-12-24. Nothing was run and nothing was deleted.
Old paths are in `mobile/src/`, new paths are in `mobile/src/features/chat/`.

## In short

- 30 old app files. No page of the app opens them any more. With their 21 tests they can go in one step, together with 2
  slot files that nobody uses.
- 2 more old files (`QueuedMessages.tsx`, `WorkspaceWebAction.tsx`) are used only by these files. The plan deletes them
  in M12-T01, so to delete them earlier the main agent must say yes. `WorkspaceWebAction.tsx` can also stay without harm.
- One function has no full new place: AI help over several messages at once. Eleven things work differently. See below.

## Functions and their new place (T21.1)

### The list of chats

| Old file | Function | New place |
|---|---|---|
| `ConnectList.tsx` | List with sections, open and closed sections, unread, more than 100 chats | `list/ChatListScreen.tsx`, `ChatRow.tsx`, `logic/useChatList.ts` |
| | Filter all, unread, chats, channels | Switch All, Unread, People, Groups (D-CHAT-01) |
| | Filter by name, find messages, rooms and people, only this chat, recent searches, load more | `list/SearchResults.tsx`, `useListSearch.ts`, `MessageFiltersSheet.tsx`, `logic/useChatSearch.ts` |
| | Saved messages, pins | `saved/SavedMessagesScreen.tsx`: menu of the list, Chat details "Pinned messages" |
| | New chat with a person, group | `newchat/NewChatScreen.tsx`, `newgroup/NewGroupScreen.tsx` |
| | New channel: kind, forum, tags, topic, space, category | `channels/NewChannelScreen.tsx` |
| | Overview and Workload under the list | Page More, `/overview` and `/workload` |
| `SpaceSheets.tsx` | New space, name, people, managers, categories and their order, archive | `channels/SpaceEditScreen.tsx`, `SpacePeople.tsx`, `SpaceCategories.tsx`, `useSpace.ts`; list `SpacesScreen.tsx` |
| `RoomMembership.tsx` | Invitations for me: accept, decline, paste a link | `list/InvitationCard.tsx`, `InvitationLinkSheet.tsx`, `useInvitations.ts` |
| | Invite, take back, link once, ban, lift a ban, history for new people | `settings/ChatAccessScreen.tsx`, `LinkOnceSheet.tsx` |
| | Join a channel, leave, next owner | `channels/JoinChannel.tsx`, `details/LeaveChatSheet.tsx` |
| `ScheduledList.tsx` | Scheduled messages of a chat and of all chats, edit, cancel, share text, dismiss | `later/ScheduledMessagesScreen.tsx`, `ScheduledCards.tsx`, `slots/ScheduledSlot.tsx`, `useSchedule.ts` |

### One chat

| Old file | Function | New place |
|---|---|---|
| `NativeConversation.tsx` | Messages, older ones, jump to a message, new messages, read, access lost | `ConversationScreen.tsx`, `MessageList.tsx`, `MessageRow.tsx`, `logic/*` |
| | Head with name, search, calls, menu | `ConversationTopBar.tsx`, `ChatMenuSheet.tsx` |
| | Notice for a chat with outside people | Line in `ConversationScreen.tsx` |
| | Chat details | `ChatDetailsScreen.tsx`, `details/*` |
| | Alerts of this chat | Menu "Mute alerts", `details/MuteSheet.tsx` |
| | Receipts, who sees when I was online | Chat details "Who sees that I read", page `/last-seen` |
| | Files, whiteboards and notes, link cards | Chat details "Files, boards and notes", `boards/*` |
| | Recordings and written texts | Chat details "Recordings" |
| | Mentions of me in the loaded messages | Third choice in `saved/SavedMessagesScreen.tsx` (G-CHAT-C14) |
| | Attach: photo, camera, file, voice; preview; percent; cancel; try again | `attach/*`, `logic/useChatUpload.ts` |
| | Look at a photo, save the original | `viewer/PhotoScreen.tsx`, `viewer/useFileActions.ts` |
| | Local assistance over messages | "AI help" at one message, `slots/ToolActions.tsx`. See "No full new place" |
| | AI chat about this chat | Menu "Ask AI" |
| `ChatCallHistory.tsx` | Calls between the messages, call back, open the recap | `parts/CallLine.tsx`, `parts/chatEntries.ts` |
| `presence.tsx` | Typing, online, away | `logic/useActivity.ts`, `ConversationTopBar.tsx`, `TypingBubble.tsx` |
| `RichText.tsx` | Formats, mentions, links | `parts/MessageText.tsx` |
| `ChatPicture.tsx` | Photo in a message | `ChatPhoto.tsx`, `parts/PhotoBubble.tsx` |
| `ChatRecording.tsx`, `ChatVoiceNote.tsx` | Play, pause, jump, not during a call, video, download | `VoiceNote.tsx`, `parts/VoiceBubble.tsx`, `logic/useVoicePlayer.ts`; video in `viewer/PhotoScreen.tsx` |
| `VoiceWaveforms.tsx`, `DecodeVoiceWaveform.tsx` | Picture of the sound | Same names in `parts/` |

### Writing and one message

| Old file | Function | New place |
|---|---|---|
| `NativeComposer.tsx` | Draft, answer, mentions, everyone, send, try again, waiting without internet | `composer/MessageBox.tsx`, `logic/useComposer.ts`, `WaitingMessages.tsx` |
| | Send later | `later/ScheduleSheet.tsx` |
| `RichComposerTools.tsx` | Formats, emoji | `composer/FormatRow.tsx`, `emoji/EmojiDrawer.tsx` |
| `ScheduleSheet.tsx` | Day, time, time zone, clock change | `later/ScheduleSheet.tsx`, `later/times.ts` |
| `ScheduleForward.tsx` | Forward to other chats, note, what is left out | `forward/ForwardScreen.tsx`, `useForward.ts` |
| `ChatControls.tsx` | Edit, remove, share text and link | `select/MoreActionsSheet.tsx`, `useEditMessage.ts`, `logic/useMessageActions.ts` |
| | Save with a private reminder, take it away | `slots/ToolActions.tsx`, `saved/RemindSheet.tsx` |
| | People: add, role, owner, remove | `details/AddPeopleSheet.tsx`, `details/PersonSheet.tsx` |
| | Archive, block a person | `ChatDetailsScreen.tsx` |
| `MessageInteractions.tsx` | Reactions, pin | `emoji/MessageReactions.tsx`, `slots/ToolActions.tsx` |
| `ThreadSheets.tsx` | List, filters, tags, one thread, follow, resolved | `threads/ThreadListScreen.tsx`, `ThreadScreen.tsx`, `ThreadStatus.tsx` |

### Work, records and settings

| Old file | Function | New place |
|---|---|---|
| `PublicationSheet.tsx` | Message to a task, request or expense; preview; add to a task | `work/MessageToWorkScreen.tsx`, `WorkForm.tsx`, `usePublication.ts` |
| `WorkActionDeclaration.tsx` | One message into several tasks | `work/SplitTasks.tsx` |
| `LinkedWork.tsx` | Tabs, linked tasks and expenses, open the source | `work/ChatWorkScreen.tsx`, `useChatWork.ts` |
| `Structured.tsx` | Poll, decision, confirmation: make, answer, new text, result | `polls/ChatRequestsScreen.tsx`, `ChatRequestForm.tsx`, `ChatRequestCard.tsx`, `ChangeTextSheet.tsx` |
| `ChannelDetails.tsx` | Favourite, topic, description, icon, who writes, forum, tags, space, category | `settings/ChatSettingsScreen.tsx`, `ChatAdminRows.tsx`, `channels/ChannelSettingsParts.tsx` |
| `RetentionNotice.tsx` | How long messages are kept, change it | `details/KeptFor.tsx` |
| `ExternalGuests.tsx` | Outside people: invite, access, end | `settings/ChatGuestsScreen.tsx` |
| `RoomAutomations.tsx` | Automations, last runs, start again, webhooks | `settings/ChatAutomationsScreen.tsx`, `AutomationFormScreen.tsx`, `useAutomations.ts` |
| `ConversationExport.tsx` | Export with purpose and tick | `settings/ChatExportScreen.tsx`, `useExportMessages.ts` |
| `ConversationSessions.tsx` | Voice room, webinar | `details/ChatSessions.tsx`, `SessionRows.tsx` |

## No full new place

**AI help over several messages.** The old button offered all loaded messages of the chat as a choice, for example for one
summary of ten messages. The new "AI help" stands at one message and takes only this one. "Ask AI" in the menu answers
questions about the chat, but makes no draft. D-AI-03 (shall local assistance stay) has no answer in GAPS.md. The owner
should say if one message is enough, or if the selection of several messages gets "AI help" too.

## What works differently

1. **Topic of a channel:** it stood under the name in the chat. Now it stands in Chat details, "About this channel".
2. **Hint of a forum:** the line "each new message starts a topic" is gone. A forum opens with its list of topics.
3. **Read receipts:** the old switch said when it has no effect in this chat (large group, channel). The new row does not.
4. **Export:** "Select newest 100" is now "Choose the newest 20". One by one, 100 are still possible.
5. **Time zone of a scheduled message:** any name could be typed. Now there is a list: company, phone, the zone of the
   message, and common ones.
6. **Link of an invitation:** the old page only shared it. The new sheet also shows it once, with Copy.
7. **Ban:** it needs a reason now.
8. **Link of a message:** "Copy link" instead of the share window.
9. **Photo that Android gives back after it closed the app:** no notice any more. The new camera is inside the app.
10. **Overview and Workload** are in More, not under the list of chats.
11. **Last seen:** the switch-like block in Chat details is a page with words (D-CHAT-04).

## Old test cases and their new place (T21.4)

Compared by reading. "New" marks cases written for this task.

| Old test | New test |
|---|---|
| `NativeConversation.test` | `ConversationScreen`, `MessageList`, `logic/*`; new: `useReceipts` (access changed) |
| `NativeComposer.test`, `NativeComposerOffline.test`, `NativeRichComposer.test` | `useComposer`, `Composer`, `WaitingMessages`; new: failed message in another chat, hidden signs, 1,000 lines, older server, people who left |
| `ConnectList.test` | `useChatList`, `search`, `useChatSearch`, `NewChatScreen`, `NewGroupScreen`, `channels`; new: more than 100 chats, read on another device, `connectNav` |
| `ChatCallHistory.test` | `CallLine`, `chatEntries` |
| `ChatControls.test`, `ChatControlsShare.test` | `useMessageActions`, `MoreActionsSheet`, `ChatDetailsScreen`, `PersonSheet`; new: automation, older server, mentions after an edit |
| `MessageInteractions.test` | `useMessageActions`, `EmojiDrawer` |
| `ExternalGuests.test`, `RoomAutomations.test`, `RoomMembership.test` | `settings`, `InvitationCard`; new: old messages for guests, runs, bans, pasted link |
| `LinkedWork.test` | `ChatWorkScreen`; new: `useChatWork` |
| `PublicationSheet.test`, `TaskConversion.test` | `MessageToWorkScreen`, `usePublication`; new: title change, denied preview, existing task |
| `RetentionNotice.test` | `PersonSheet` (part KeptFor); new: `KeptFor` with the real editor |
| `richText.test` | `MessageText` runs the same shared cases |
| `NativeScheduleForward.test` | `tools`, `ForwardScreen`, `useForward`; new: clock change, lost race, lost chat |
| `Structured.test` | `tools`; new: `useChatRequests` |
| `ThreadSheets.test` | `threads`, `useThread`; new: next page, list not complete, follow |
| `presence.ui.test` | `useActivity`, `ConversationTopBar` |

One case is missing: the notice for outside people (`EXTERNAL_CHANNEL_NOTICE`) in `ConversationScreen.test`.

## What can be deleted together (T21.6)

The search looked for each name at the end of an import, `import()`, `export … from` and `vi.mock` in every `.ts`, `.tsx`,
`.js` and `.json` file of `mobile`. "Imported by" names all files that were found, without the own test. Each importer
is in this list itself, so the step is safe only for all files at once.

| File | Imported by | Its test |
|---|---|---|
| `NativeConversation.tsx` | nothing | `NativeConversation.test.tsx` |
| `ConnectList.tsx` | `NativeConversation` | `ConnectList.test.tsx` |
| `NativeComposer.tsx` | `NativeConversation` | `NativeComposer.test.tsx`, `NativeComposerOffline.test.tsx`, `NativeRichComposer.test.tsx` |
| `ChannelDetails.tsx` | `NativeConversation`, `slots/ChannelRows`, `ConnectList.test` | - |
| `ChatCallHistory.tsx` | `NativeConversation` | `ChatCallHistory.test.tsx` |
| `ChatControls.tsx` | `NativeConversation`, `NativeComposer` | `ChatControls.test.tsx`, `ChatControlsShare.test.tsx` |
| `ChatPicture.tsx` | `NativeConversation` | - |
| `ChatRecording.tsx` | `NativeConversation` | - |
| `ChatVoiceNote.tsx` | `ChatRecording` | - |
| `ConversationExport.tsx` | `NativeConversation` | - |
| `ConversationSessions.tsx` | `NativeConversation` | - |
| `DecodeVoiceWaveform.tsx` | `VoiceWaveforms` (the old one) | - |
| `ExternalGuests.tsx` | `NativeConversation`, `slots/AdminRows` | `ExternalGuests.test.tsx` |
| `LinkedWork.tsx` | `NativeConversation` | `LinkedWork.test.tsx` |
| `MessageInteractions.tsx` | `ChatControls` | `MessageInteractions.test.tsx` |
| `PublicationSheet.tsx` | `NativeConversation` | `PublicationSheet.test.tsx`, `TaskConversion.test.tsx` |
| `RetentionNotice.tsx` | `ChannelDetails` | `RetentionNotice.test.tsx` |
| `RichComposerTools.tsx` | `ChatControls`, `NativeComposer` | - |
| `RichText.tsx` | `NativeConversation` | `richText.test.tsx` |
| `RoomAutomations.tsx` | `NativeConversation`, `slots/AdminRows` | `RoomAutomations.test.tsx` |
| `RoomMembership.tsx` | `ChatControls`, `ConnectList`, `slots/AdminRows` | `RoomMembership.test.tsx` |
| `ScheduleForward.tsx` | `NativeConversation` | `NativeScheduleForward.test.tsx` |
| `ScheduleSheet.tsx` | `NativeComposer`, `ScheduleForward`, `ScheduledList` | - |
| `ScheduledList.tsx` | `ConnectList`, `ScheduleForward` | - |
| `SpaceSheets.tsx` | `ConnectList` | - |
| `Structured.tsx` | `NativeConversation` | `Structured.test.tsx` |
| `ThreadSheets.tsx` | `NativeConversation` | `ThreadSheets.test.tsx` |
| `VoiceWaveforms.tsx` | `NativeConversation`, `ChatVoiceNote` | - |
| `WorkActionDeclaration.tsx` | `PublicationSheet` | - |
| `presence.tsx` | `NativeConversation` | `presence.ui.test.tsx` |
| `features/chat/slots/AdminRows.tsx` | nothing | - |
| `features/chat/slots/ChannelRows.tsx` | nothing | - |

Not in the list of M7-T21 (the plan has them in M12-T01), but only used by the files above:

| File | Imported by | Its test |
|---|---|---|
| `QueuedMessages.tsx` | `ConnectList`, `NativeComposer` | none |
| `WorkspaceWebAction.tsx` | only `RoomAutomations.test` | none |

Do not mix these up, they stay: `presence.test.ts` (shared rules), `features/chat/parts/VoiceWaveforms.tsx`,
`features/chat/parts/DecodeVoiceWaveform.tsx`, `features/chat/later/ScheduleSheet.tsx`.

After this step only their own tests still import these files. Other tasks delete them:

- `NativeMeetingInvitationCard.tsx` (M9), `RoomNotificationSettings.tsx` (M10; `notifications.test.tsx` uses it),
  `KnowledgeTabs.tsx` (M11).
- `LastSeenSettings.tsx` (M12-T01, the plan allows it earlier). `LastSeenSettings.test.tsx` and a mock in `routes.test.ts`
  use it.

These stay because living pages use them: `Media.tsx`, `ConnectPresentation.tsx`, `VoiceRoomManager.tsx`, `NativeWebinar.tsx`,
`RetentionEditor.tsx`, `ReceiptSettings.tsx`, `IntelligenceLauncher.tsx`, `messageFormat.ts`, `capture.ts`, `navStore.ts`,
`callAudio.ts`, `RecordingVideo.tsx`.

`docs/AI_FILE_INDEX.json` and `docs/qa/catalog` name old files as text. No program of the app reads them.
