# M10-T12: the call rules on real phones

**State: nothing here is tested yet.** The column "Expected" comes from the drawing `docs/mobile-design/screens/CallRules.html` and the owner decisions in `GAPS.md`. Fill "Seen" and "Photo" only with what a real phone showed. Tests: E2E-NOTIF-25 (Android), E2E-NOTIF-26 (iPhone).

Photos go into this folder, for example `android-1-locked.png` and `iphone-1-locked.png`. Use test people on the test server only.

## Phones

| | Phone | System version | Build | Date | Tester |
|---|---|---|---|---|---|
| Android 1 (Pixel or Samsung, Android 14 or later) | | | | | |
| Android 2 (another brand) | | | | | |
| iPhone (TestFlight build) | | | | | |

## Android

| # | Rule | Expected | Seen | Photo |
|---|---|---|---|---|
| 1 | Phone locked | Our own full screen call with Decline, Answer and Reply with a message. The name of the caller shows. | not tested yet | |
| 2 | Phone in use | A call notification at the top. Android writes the words Decline and Answer itself. | not tested yet | |
| 3 | Answer while locked | A voice call opens over the lock screen, a video call asks to unlock first (G-NOTIF-D01). Chats stay hidden until the phone is unlocked. | not tested yet | |
| 4 | Call running, app closed | A green chip with the time in the status bar (Android 12 and later, older phones show only the icon). Pull down for Hang up and Return. | not tested yet | |
| 5 | Not answered | After 60 seconds the ringing stops and a missed call notification comes, with Call back and Message. For a group: Open chat and Clear. | not tested yet | |
| 6 | Private phones | Names and words of messages, meetings and guests are hidden until unlocked. The name of a caller still shows. | not tested yet | |
| 7 | What to build with | CallStyle notification, Telecom, a high priority push, and the full screen permission on Android 14 and later. | not tested yet | |

### Android in difficult states (M10-T12.2)

| State | Expected | Seen | Photo |
|---|---|---|---|
| App closed | Rings | not tested yet | |
| Phone restarted, app not opened | Rings after the phone was unlocked once | not tested yet | |
| Battery saver on | Rings. Some brands stop apps: write down the setting of the phone that helps (G-NOTIF-D13) | not tested yet | |
| Lock screen permission off | Only a call notification, no full screen. The page "Calls on this phone" says so and opens the setting | not tested yet | |
| Do Not Disturb on | The phone decides: no sound when Workplace is not allowed. The missed call still shows | not tested yet | |
| Force stop | Does not ring. This is a rule of Android, no app can change it | not tested yet | |

## iPhone

| # | Rule | Expected | Seen | Photo |
|---|---|---|---|---|
| 1 | Phone locked | The iPhone call screen with slide to answer. Pressing the side button twice declines. | not tested yet | |
| 2 | Phone in use | A call banner at the top with a red and a green button. | not tested yet | |
| 3 | Answer while locked | A voice call stays on the lock screen. A video call asks to unlock first, then opens Workplace. | not tested yet | |
| 4 | Call running, app closed | A small call pill at the top with the time. Hold it for Mute, Open and End. | not tested yet | |
| 5 | Not answered | A missed call notification. Hold it for the same two buttons, Call back and Message. | not tested yet | |
| 6 | Private phones | Names and messages are hidden, set in Workplace or in iPhone settings. | not tested yet | |
| 7 | What to build with | CallKit with a VoIP push. Every ring push shows a call, or the iPhone stops the app. | not tested yet | |

Known from the code, to compare with row 5: with "Show details on the lock screen" off, the iPhone cannot know if the call was in a group, so the buttons are Open chat and Clear. Call back opens the chat. It does not start the call by itself yet.

### iPhone in difficult states (M10-T12.3)

| State | Expected | Seen | Photo |
|---|---|---|---|
| App closed | Rings | not tested yet | |
| iPhone restarted, unlocked once, locked | Rings | not tested yet | |
| Focus on | The iPhone decides. The missed call still shows | not tested yet | |
| Answered on another device | The ringing stops and leaves no alert | not tested yet | |
| Ring push comes late | A call shows for a moment and ends. The app is not stopped | not tested yet | |

## Differences

One line for each difference: the row, what the phone did, and the reason. The reason is either the phone itself, or a fault with its own task.

| Row | Phone | What is different | Reason or task |
|---|---|---|---|
| | | | |

## For the owner: Google Play form about full screen calls (M10-T12.4)

**What it is.** On Android 14 and later an app may show a full screen call on a locked phone only with a special permission (`USE_FULL_SCREEN_INTENT`). Google gives it by itself only to apps whose main work is calls or alarms, and asks for that in a form. Without the form Google can switch the permission off for new installs. Then a locked phone shows only a small call notification.

**Who sends it.** You, the owner of the Google Play account. Nobody has sent it for you.

**Where.** Google Play Console, app Workplace, App content, the part about full screen intent permissions. Google may show it only after a build with this permission was uploaded, and may change the names of these pages.

**What to choose.** Main function: making and receiving calls. If Google asks whether the permission should be given at installation: yes.

**Text to copy** (check first that every sentence is true for the build you upload):

> Workplace is the internal work app of a company. Signed-in employees use it to call each other by voice and video, one to one and in groups.
>
> The app uses USE_FULL_SCREEN_INTENT for one purpose only: to show an incoming call from a colleague on a locked phone, with the name of the caller and the buttons Answer and Decline, like a normal phone call. Site engineers often have the phone locked in a pocket, and a small notification would make them miss the call.
>
> The full screen appears only while a call is ringing or while a call that the person answered is being connected. It stops when the call is answered, declined, cancelled or not answered in time. Messages, meetings, reminders and tasks use normal notifications. The permission is never used for advertising.
>
> Incoming calls use the Android Telecom system and a CallStyle notification. Each person can switch the permission off in the phone settings. The app then shows a normal call notification.

**If Google asks for a video.** Record a real Android phone with test people: the phone is locked, a call comes in, the full screen shows, the person answers. This video does not exist yet.

**If Google says no.** Google may decide that calls are not the main work of this app. Calls still arrive as a notification, and each person can allow the full screen by hand: Workplace, Account, "Calls on this phone", row "Show calls on the lock screen". Please tell us, so that the guide says it too.

| | |
|---|---|
| Sent on | |
| Answer of Google | |
