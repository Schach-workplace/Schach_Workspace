# Screens

The pictures are in `assets/screens/`. Every screen is 390 wide, one pixel is one point. The space of 44 at the top is the status bar: use the real safe area. Long pictures show the whole scroll.

A starting screen has its own picture (`Tasks.jpg`). Its states and what opens from it stand side by side in `<screen>-states-<number>.jpg`, each at full size with its name written above it. The name line is not part of the screen. Search this file for a screen name to find its picture.

Parts of this list: opening, sign in and home; tasks; inbox and money; KPIs and goals; chat; voice, video and group calls; calendar and meetings; meeting link and guests; app closed on Android; app closed on iPhone; more; no internet; large text; rules.

## Opening, sign in and home

- **`Splash.jpg`** Opening screen
  - `Splash-states-1.jpg` `SplashFloors` opening at 0.8 seconds, floors go up; `SplashPanels` opening at 1.4 seconds, formwork goes on; `SplashReady` opening at 2.1 seconds, ready
  - `Splash-states-2.jpg` `SplashToHome` opening at 2.7 seconds, moves to Home; `SplashShort` Opened again today, short; `SplashSignIn` Not signed in
  - `Splash-states-3.jpg` `SplashSlow` Loading takes long; `SplashOffline` No internet at the start
- **`SignIn.jpg`** Sign in
  - `SignIn-states-1.jpg` `Forgot` Forgot password; `MsgReset` Reset link sent; `JoinInvite` Join with an invitation
  - `NetSignIn.jpg` Signing in without internet
- **`Main.jpg`** Home
  - `MsgCompany.jpg` Company switched
  - `Main-states-1.jpg` `Search` Search; `AskAI` Ask AI; `AIHistory` AI history
  - `SwitchCompany.jpg` Switch company

## Tasks

- **`Tasks.jpg`** Tasks
  - `Tasks-states-1.jpg` `TaskFilters` Filter tasks; `ReviewList` Requests to review; `TaskReview` Review a task
  - `Tasks-states-2.jpg` `SendBack` Send a task back; `MsgSentBack` Task sent back; `Proof` Report to check
  - `Tasks-states-3.jpg` `TaskPune` Task, blocked; `TaskDrawings` Task, SCH-1001
- **`NewTask.jpg`** New task
  - `NewTaskFull.jpg` All fields, everything open
  - `NewTaskApproval.jpg` Independent approval, wrong reviewer
  - `NewTask-states-1.jpg` `NewTaskTemplate` Template; `NewTaskOwner` Accountable owner; `NewTaskDate` Pick the deadline
  - `NewTask-states-2.jpg` `NewTaskErrors` Something is missing; `MsgCreated` Task created; `NewTaskOutcome` Outcome and context
  - `NewTask-states-3.jpg` `NewTaskChecklist` Checklist; `NewTaskTags` Tags; `NewTaskDepends` Dependencies
  - `NewTask-states-4.jpg` `NewTaskEffort` Estimated effort; `NewTaskRepeat` Recurrence; `NewTaskPeople` Collaborators
- **`TaskDetail.jpg`** Task, SCH-1005
  - `TaskDetail-states-1.jpg` `ChangeStatus` Change status; `MsgStatus` Status saved; `MsgSaved` Other status saved
  - `TaskDetail-states-2.jpg` `MsgStatusFail` Status not saved; `LogTime` Log time; `MsgTime` Time saved
  - `MsgSubmitted.jpg` Sent for review

## Inbox and money

- **`Inbox.jpg`** Inbox
  - `NewExpense.jpg` New expense
  - `MsgExpenseSent.jpg` Expense sent
  - `MsgUpload.jpg` Uploading
  - `ExpenseCheck.jpg` Check and send expense
- **`Expense.jpg`** Approve an expense
  - `MsgApproved.jpg` Expense approved
  - `Expense-states-1.jpg` `Receipt` Receipt; `ConfirmApprove` Confirm approval; `MsgApproveFail` Approval failed
  - `Expense-states-2.jpg` `ConfirmReject` Reject, with a reason; `MsgRejected` Expense rejected

## KPIs and goals

- **`KPIs.jpg`** KPIs
  - `KPIs-states-1.jpg` `KPIDetail` KPI detail; `GoalUpdate` Update a result; `MsgGoal` Result saved
  - `KPIs-states-2.jpg` `GoalRecon` Goal, reconciliation; `Reports` Reports

## Chat

- **`Chats.jpg`** Chat list
  - `Chats-states-1.jpg` `NewChat` New conversation; `GroupChat` Group chat; `ChatDev` Chat, last seen yesterday
- **`Conversation.jpg`** Conversation, online
  - `Conversation-states-1.jpg` `ChatAttach` Attach; `ChatGallery` Photos; `ChatPreview` Photo ready to send
  - `Conversation-states-2.jpg` `ChatCamera` Camera; `ChatFiles` Files; `ChatRecording` Voice note
  - `Conversation-states-3.jpg` `ChatMenu` More menu; `ChatDetails` Chat details; `ChatEmoji` Emoji drawer
  - `Conversation-states-4.jpg` `ChatEmojiSearch` Search emoji; `ChatEmojiSkin` Skin colour; `ChatEmojiReact` React with any emoji
  - `Conversation-states-5.jpg` `ChatEmojiBig` Only emoji, shown big; `ChatTyping` Aditi is typing; `ChatSelect` Message selected
  - `Conversation-states-6.jpg` `ChatForward` Forward; `MsgForwarded` Forwarded; `ChatPhoto` Photo opened
  - `Conversation-states-7.jpg` `ChatFile` File opened; `ChatCallLog` Calls in the chat; `MsgSendFail` Message not sent
  - `Conversation-states-8.jpg` `ChatSeenToday` Last seen today; `ChatSeenHidden` Last seen is hidden; `ChatSeenInfo` Last seen, in chat details
  - `LastSeen.jpg` Who can see my last seen

## Voice, video and group calls

- **`CallRing.jpg`** Voice call, ringing
  - `CallRing-states-1.jpg` `CallMuted` Your microphone is off; `CallPeerMuted` Aditi’s microphone is off; `CallWeak` Weak network
  - `CallRing-states-2.jpg` `CallCut` Call was cut; `CallEnded` You ended the call; `CallNoAnswer` No answer
  - `CallRing-states-3.jpg` `CallBusy` Busy or declined; `CallBlocked` Microphone not allowed
- **`VideoRing.jpg`** Video call, ringing
  - `VideoRing-states-1.jpg` `VideoCamOff` Your camera is off; `VideoPeerCamOff` Aditi’s camera is off; `VideoBothOff` Your camera and microphone are off
  - `VideoRing-states-2.jpg` `VideoWeak` Video, weak network; `VideoCut` Video, call was cut
- **`GroupVoice.jpg`** Group voice call, ringing
  - `GroupRing.jpg` Group video call, ringing
- **`IncomingCall.jpg`** Incoming call
  - `IncomingCall-states-1.jpg` `IncomingVideo` Incoming video call; `IncomingGroup` Incoming group call

## Calendar and meetings

- **`Meetings.jpg`** Meetings
  - `NewMeeting.jpg` New meeting
  - `Meetings-states-1.jpg` `Calendar` Calendar; `MeetingDetail` Meeting details; `JoinMeeting` Check and join
  - `Meetings-states-2.jpg` `JoinOne` Check and join, one to one; `MeetingRecap` After the meeting
- **`ActiveCall.jpg`** Group meeting
  - `ActiveCall-states-1.jpg` `MeetingTools` Meeting tools; `MeetingPeople` People in the meeting; `RecordingConsent` Recording consent
  - `ActiveCall-states-2.jpg` `WhoPresents` Choose who presents; `MeetGroupShare` Group, Ananya presents; `MeetGroupMe` Group, you present
  - `ActiveCall-states-3.jpg` `MeetSix` Group of six; `ChatInCall` Chat during a meeting
- **`MeetOne.jpg`** One to one, video
  - `MeetOne-states-1.jpg` `MeetOneShare` One to one, Aditi presents; `MeetOneMe` One to one, you present; `CallOne` One to one, voice only
  - `ChatOneInCall.jpg` Chat during a call

## Meeting link and guests

- **`HostLink.jpg`** Share the meeting link
  - `HostLink-states-1.jpg` `HostKnock` Guest asks to join; `HostApproving` You approve; `HostApproved` Guest is in
  - `HostLink-states-2.jpg` `HostRejected` You reject; `HostKnockShare` Asking while you present
- **`GuestJoin.jpg`** Guest enters a name
  - `GuestJoin-states-1.jpg` `GuestWaiting` Waiting for the host; `GuestIn` Guest is approved; `GuestRejected` Guest is rejected
  - `GuestJoin-states-2.jpg` `GuestBlocked` Guest rejected twice; `GuestNoAnswer` Host does not answer; `GuestRemoved` Guest is removed
  - `GuestJoin-states-3.jpg` `GuestEarly` Too early; `GuestLocked` Meeting is locked; `GuestExpired` Link stopped

## App closed, Android

- **`AndroidLockVoice.jpg`** Locked, voice call
  - `AndroidLockVoice-states-1.jpg` `AndroidLockVideo` Locked, video call; `AndroidLockGroup` Locked, group call; `AndroidMissed` Missed call
  - `AndroidLockVoice-states-2.jpg` `AndroidMessages` Messages and meetings; `AndroidGuest` Guest wants to join
- **`AndroidBannerVoice.jpg`** In use, voice call
  - `AndroidBannerVoice-states-1.jpg` `AndroidBannerVideo` In use, video call; `AndroidBannerGroup` In use, group call; `AndroidRunning` Call running, status bar
  - `AndroidShade.jpg` Call running, notifications open

## App closed, iPhone

- **`iPhoneLockVoice.jpg`** Locked, voice call
  - `iPhoneLockVoice-states-1.jpg` `iPhoneCallLocked` Talking, still locked; `iPhoneLockVideo` Locked, video call; `iPhoneUnlock` Video needs unlocking
  - `iPhoneLockVoice-states-2.jpg` `iPhoneMissed` Missed call; `iPhoneMessages` Messages and meetings; `iPhonePrivate` Details hidden
  - `iPhoneGuest.jpg` Guest wants to join
- **`iPhoneBannerVoice.jpg`** In use, voice call
  - `iPhoneBannerVoice-states-1.jpg` `iPhoneBannerVideo` In use, video call; `iPhoneBannerGroup` In use, group call; `iPhoneRunning` Call running
  - `iPhoneIsland.jpg` Call running, held open

## More

- **`More.jpg`** More
  - `More-states-1.jpg` `Account` My account; `ChangePassword` Change password; `MsgPassword` Password changed
  - `More-states-2.jpg` `SignOut` Sign out; `NotifySettings` Notifications; `CallSetup` Let calls ring on this phone
  - `More-states-3.jpg` `CompanySettings` Company settings; `Projects` Projects; `ProjectDetail` Project
  - `More-states-4.jpg` `Planning` Planning; `Requests` Team requests; `Workload` Workload
  - `More-states-5.jpg` `Knowledge` Knowledge; `Guide` Guide; `Development` Development
  - `More-states-6.jpg` `People` People; `PersonAditi` Person, Aditi

## No internet

- **`NetHome.jpg`** Data and Wi-Fi are off
  - `NetRetry.jpg` Connecting again
  - `NetBack.jpg` Back online
  - `NetHome-states-1.jpg` `NetSignal` No signal; `NetWifi` Wi-Fi without internet; `NetSlow` Slow network
  - `NetHome-states-2.jpg` `NetEmpty` Nothing saved yet; `NetApprove` Approving needs internet; `NetSaved` Status saved on the phone
  - `NetHome-states-3.jpg` `NetChat` Messages wait; `NetChatBack` Messages sent when back online; `NetCall` Calling without internet
  - `MsgOffline.jpg` Offline message

## Large text

- `MainLarge.jpg` Home at 200% text; `InboxLarge.jpg` Inbox at 200% text

## Rules

- `Colours.jpg`, `Icons.jpg`, `Parts.jpg` shared parts, `Toasts.jpg` message card, `CallRules.jpg` calls when the app is closed, `SplashRules.jpg` opening screen

Some screens look the same with other data and are left out on purpose: other people's chats and calls, other tasks, other goals, other profiles.
