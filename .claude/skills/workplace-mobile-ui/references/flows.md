# Flows

How things behave. Contents: [Home](#home), [Tasks](#tasks), [New task](#new-task), [Expenses](#expenses), [Inbox](#inbox), [Chat](#chat), [Emoji](#emoji), [Calls](#calls), [Meetings](#meetings), [Guests](#guests-from-outside), [App closed](#app-closed-or-phone-locked), [Offline](#no-internet)

## Home
Order: greeting and company, the month in one number ("10 of 18 tasks finished this month", tap opens KPIs) beside the changing product picture, four round shortcuts (New task, Expense, Meeting, Projects), "Needs you now" with the one most urgent thing, "Your day" as a line with times, "Late work", "Your team this week" as rings of planned hours (red over 40). Founders and managers see team parts; people without a team do not.

## Tasks
List: switch My tasks / All / To review, chips Late only and Filters, groups Late and Next 7 days. A row shows shape, status word, date or "3 days late", owner.

Task page: status box at the top with Change; due, owner, priority, checklist count; Add photo, Log time, Add file; checklist; what to do; details. The strip says "1 check left" and changes with every tick, then "Ready to send". Submit with open checks shows the message "Finish every check first".

Change status is a sheet: To do, In progress, Blocked. Blocked asks "What is blocking it?" (required). Finishing goes through Submit for review.

Review: Send back (asks what should change, required) or Accept work.

## New task
Pictures: `NewTask*.jpg`. Three fields must be filled; the rest is folded so the form stays short.

- **Must fill**: Task title, Accountable owner, Deadline.
- **On the same screen**: Start from a template; deadline type All day or Specific time (then time and time zone are required, India IST is the default); priority Critical, High, Medium, Low (Medium is the default).
- **The work**: Outcome and context, Checklist, Tags.
- **Department, project and links**: Department, Project, Parent task, Dependencies.
- **Owner and department**: Choose an eligible owner from the same company. Their department fills in. Choosing a department first filters the owners and clears a selection from another department. Choose All departments to see the full list again.
- **Search**: Accountable owner and Department show a search field even when there are only a few choices.
- **Plan and effort**: Status (To do or Backlog), Start date, Estimated effort, Recurrence (does not repeat, daily, weekly, monthly).
- **Review and people**: Reviewer, Independent approval, Collaborators. Independent approval is off by default for new tasks. A project or template can specify its own approval setting.

A closed group shows what is set inside it. "4 of 14 filled" counts the folded fields. Rules: past dates cannot be chosen; the start date is not after the deadline; independent approval needs a reviewer, and the reviewer is not the owner. The strip names the first missing thing. Pressing Create with something missing scrolls to it, marks it red and says how many things are missing. A template fills title, department, tags, effort and checklist; everything can be changed after. If the backend uses other names for these fields, map them; do not drop any.

## Expenses
New: photo or file of the receipt first, then amount, what, vendor, date, department, category. "Check and send" shows a summary sheet before sending. Save draft is always possible.

Approve, in this order: the person ticks "I reviewed this amount, date and evidence"; presses Approve (without the tick: message "Tick the box to say you reviewed it."); a sheet repeats the amount and "You cannot undo this."; only then it is sent. Reject asks for a reason, required, which the sender can read. Both need internet; offline they say "Nothing was approved" and offer Try again. Never show an approval before the server confirms it.

## Inbox
Needs your answer first, then Updates. Mark all read and Pause alerts are small links under the switch.

## Chat
Works like WhatsApp because everyone already knows it.

- Bar: back, picture, name, below it "Online", "typing…", "Last seen today at 4:02 pm" or "6 people"; video, phone, more.
- Your messages right, charcoal; others left, white. Time and ticks inside: one tick sent, two ticks delivered, then the word Seen. Not sent: red icon, tap to try again.
- Message box: emoji, text, clip, camera; the round orange button is a microphone, and becomes Send when there is text.
- Long press or tap a message: reply, forward, copy, make a task, delete, and a row of reactions with a plus.
- Attach: photos, camera, file, voice note, schedule, task, meeting, bold text. Photos show a preview with a caption before sending. Sending shows progress and Cancel.
- Voice note: time runs, wave moves, delete, pause, send.
- Calls appear in the chat as a line: "Voice call, 4:12", "Missed video call"; tap to call back.
- During a call the chat shows an orange line "You are still in this call", Return.
- Last seen and Online are always visible to everyone in the company (owner's decision, 24 December 2026). The page LastSeen only explains this. It has no choices and no switch, although its picture shows them.

## Emoji
A full drawer that takes the place of the keyboard: search, delete key, tabs Recent, Site work, Smileys, Hands and people, Nature, Food, Travel and activities, Objects, Symbols. Skin colour by button or long press. The smile icon changes into a keyboard icon. One to three emoji alone are shown big, without a bubble. The same drawer opens for reactions. A maintained emoji library is fine if it can be styled like this and searched.

## Calls
Voice, video, one to one, group. States: calling, ringing, talking, weak network, cut, ended, no answer, busy, microphone blocked.

- Controls in one row, circles 52 with a word 14: Mic, Video, Present, Sound, More, and End (red, last). White circle means "off now". While ringing: Mic, Video, Sound, Cancel.
- Video fills the space above the controls. Your own picture is small at the top right. Camera off: initials in a circle, never a black box.
- Notices float over the lower part of the video, one at a time, 5 seconds: your microphone is off (Turn on), your camera is off, the other microphone is off (Ask), people wait to join (See), asking to record (Cancel), recording (Stop). Weak network stays while it lasts. After that the state stays visible as a small sign: the white button, the crossed microphone on the picture, "Recording" with a red dot in the top bar, an orange dot on People.
- Group: tiles in two columns, white edge around who speaks. Tap a person: mute, ask to present, message; the host also co-host and remove.
- Present: anyone can, one at a time. Zoom, full screen, "Present instead". A shared screen is large by itself in every call.
- Pin (owner's decision, 25 December 2026): the pinned person fills the place above the controls, my own picture stays small, only for me. "Full screen" uses the whole phone, "Unpin" shows everyone again. A pin comes before a shared screen.
- Record: it starts at once and everyone is told (owner's decision, 24 December 2026). The sheet of RecordingConsent is a notice: "This call is being recorded", who can watch, when it is deleted, OK and Leave. Everyone sees it, also guests and people who join later. The red Recording sign stays while it records. Live captions are different: they still ask for consent, and Decline and Consent look equal.
- Leaving with unsaved notes asks first. A group host can leave or end it for everyone.
- After the call: Call again, Send a message.

## Meetings
List: tap the row for details (or the chat for one to one), small Join, link icon to share. Invitations ask "Will you go?" Yes, Maybe, No. Before joining: camera preview, microphone, camera, sound, test. New meeting: one form for one person or many, without the question "one to one or group" (owner, 26 December 2026): people, title, when (one time, repeats, now), day, start, length, reminder, video or audio. With one person it uses the private chat, with more people the chat with exactly these people; from two people on another chat can be chosen. Under the people is the switch "Guests can join" (owner, 26 December 2026): with it on, nobody of the company is needed, so a meeting can have only colleagues, colleagues and guests, or only guests. A meeting with only guests belongs to the organizer's own chat "Meetings with guests", which guests never see. After sending, the meeting opens with the sheet Share meeting link. After: what was agreed, next steps with Make task, recording, transcript.

## Guests from outside
Pictures: `HostLink.jpg`, `HostKnock.jpg`, `Guest*.jpg`.

- Every meeting can share a link: copy, message, email, other apps. It works for 1, 7 or 30 days and can be stopped.
- The guest opens it in a browser, without an account or app: name (required), company, microphone and camera, Ask to join, then waits.
- The host gets a card with Reject and Approve. After 15 seconds it folds away into People, where the request waits. It is never accepted by itself.
- Approve: "Kiran is joining", then "Kiran joined"; guests start muted and are marked as guest. Reject: "Kiran was not let in", with Undo. A guest may ask one more time; after the second no the link is closed for them.
- Guests see clear pages for: waiting, rejected, blocked, host does not answer, removed, too early, meeting locked, link stopped.

## Help
Not in the drawing (owner, 26 December 2026). More has the tile Help. The page has a search field "What do you want to do?" and the topics as rows with an icon. A topic lists its articles. An article: one or two sentences, who can do it, "Where it is" (the way through the menu), numbered steps as in a guide with the names of the controls in bold, "Open this page" (outlined, only when the person has the page), "Good to know", "If it does not work", the way on the website folded, "See also". What only the website can do says so. Help also opens without internet. The articles are in `shared/help` and must change together with the screens.

## App closed or phone locked
Pictures: `AndroidLock*.jpg`, `iPhoneLock*.jpg`, `*Banner*.jpg`, `CallRules.jpg`.

**Android** draws our own full screen call when locked (Decline, Answer, Reply with a message) and a call notification when the phone is in use. Build with a high priority push, `CallStyle` notification, Telecom and the full screen permission of Android 14 and later. A running call shows a green chip with the time.

**iPhone** always draws the call itself. We set only name, icon and ringtone, through CallKit with a VoIP push. A VoIP push that does not report a call gets the app stopped by the system. A video call on a locked phone asks to unlock before it opens Workplace. Do not try to rebuild the iPhone screen; the pictures show what the system will look like.

Missed calls: notification with Call back and Message. On a private phone names and words are hidden until unlocked. Answering on the lock screen never shows chats behind it.

## No internet
Pictures: `Net*.jpg`. Show saved data with its time and a strip in the top bar. Keep working where it is safe: messages wait with a clock and go by themselves later, drafts, ticks and photos are kept on the phone. What must not happen twice or by surprise needs the network: approve, reject, pay, start a call. Those say so at once and offer Try again. Three causes, three texts: data is off, no signal, Wi-Fi without internet.
