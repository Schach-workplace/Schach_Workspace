import type { HelpArticle } from "../types";

export const problemsHelp: readonly HelpArticle[] = [
  {
    id: "work-without-internet",
    topic: "problems",
    title: "Work without internet",
    summary: "The app shows what it saved on your phone, and your chat messages wait until the internet is back. Most other work needs internet.",
    words: ["offline", "no network", "no signal", "site", "mobile data", "wifi", "slow"],
    web: {
      where: ["Connect"],
      steps: [
        "In **Connect** you can go on writing messages in an open chat. They wait and are sent by themselves.",
        "Do not close the page while you have no internet.",
        "When the internet is back, press **Refresh workspace** at the top.",
      ],
    },
    app: {
      where: ["Home"],
      steps: [
        "Look at the line under the top bar. It says what is wrong, for example **No internet** or **No signal here**.",
        "On Android press **Settings** in this line to turn on mobile data or Wi-Fi.",
        "Go on reading in **Home**, **Tasks**, **Chat** and **Inbox**. The line says from what time the data is.",
        "Write chat messages as always. They wait on your phone.",
        "Wait for **Back online**, or press **Try again**.",
      ],
    },
    tips: [
      "The app keeps the lists and your last 20 opened chats, for up to 7 days after the last contact.",
      "Photos, files, receipts and money are not saved on the phone.",
      "One task, the calendar and calls need internet. You cannot change a task without it.",
      "Only chat text waits and sends itself. A form stays open, and you send it again later.",
    ],
    problems: [
      {
        problem: "It says: Wi-Fi has no internet.",
        answer: "Your phone has Wi-Fi, but the Wi-Fi has no internet. Turn on mobile data.",
      },
      { problem: "It says: We cannot reach Workspace.", answer: "Your internet works, but Workspace does not answer. Wait a few minutes and press Try again." },
      { problem: "It says that nothing is saved on this phone yet.", answer: "This page was not saved, or it always needs internet. Open it when you are online." },
    ],
    related: ["send-waiting-messages", "save-again-when-it-failed"],
  },
  {
    id: "send-waiting-messages",
    topic: "problems",
    title: "Send a message that is still waiting",
    summary: "Without internet a chat message waits and goes by itself. If it could not be sent, you decide what happens with it.",
    words: ["not sent", "queued", "clock", "waiting to send", "failed message", "retry"],
    web: {
      where: ["Connect"],
      open: "connect",
      steps: [
        "Open the chat in **Connect**. The messages that wait stand above the box where you write.",
        "Read the reason below the message.",
        "Press **Retry** to send it again, or **Edit** to change it.",
        "Press **Copy text** to keep the words, or **Discard** to delete the message.",
        "Press **Cancel** when a message still waits and you do not want to send it.",
      ],
    },
    app: {
      where: ["Chat"],
      open: "/(tabs)/chats",
      steps: [
        "Open the chat. A clock beside a message says that it waits.",
        "Press the message to see the reason.",
        "Press **Try again** to send it, or **Edit** to change it.",
        "Press **Share the text** to use the words somewhere else, or **Delete**.",
      ],
    },
    tips: [
      "A message waits for 24 hours. After that you must send it again yourself.",
      "At most 20 messages can wait in one chat, and 50 in all chats.",
      "When one message was not sent, the later ones in this chat wait for it.",
      "When you sign out in the app, the messages that wait are lost.",
    ],
    problems: [
      { problem: "It says that it may have arrived already.", answer: "Look in the chat first. If the message is there, delete the waiting one." },
      { problem: "Edit does not work.", answer: "There is text in the message box. Send it or clear it, then press Edit again." },
      { problem: "It says that I cannot write in this chat any more.", answer: "Your access to the chat has changed. Ask the person who leads the chat." },
    ],
    related: ["work-without-internet", "sign-out"],
  },
  {
    id: "find-missing-notifications",
    topic: "problems",
    title: "Get alerts again when none come",
    summary: "Check in a few steps why you hear nothing about new messages and work.",
    words: ["no notifications", "no alerts", "silent", "nothing arrives", "missed message"],
    web: {
      where: ["Inbox", "Turn on for this browser"],
      open: "inbox",
      steps: [
        "Open **Inbox**. If you see **Turn on for this browser**, press it and allow it in the browser.",
        "Press **Test chat alert**. If you see no alert, check the settings of your computer.",
        "Open **Connect**, press **Notifications** and then **Settings**.",
        "If you see **Resume notifications**, the alerts are paused. Press it.",
      ],
    },
    app: {
      where: ["More", "Notifications"],
      open: "/notification-settings",
      steps: [
        "Open **More**, then **Notifications**.",
        "If you see a red box, press **Turn on** or **Open phone settings** and allow notifications.",
        "Under **Pause everything** choose **Not paused**.",
        "Under **Tell me about** check that the right rows are on.",
        "Press **Quiet hours** and check the times.",
      ],
    },
    tips: [
      "The settings count for one phone or one browser. Check each of them.",
      "A chat can have its own setting. Look there when only one chat is silent.",
      "With more than one company, check that the alerts from this company are on.",
    ],
    problems: [
      {
        problem: "Work alerts do not come in the evening or on Sunday.",
        answer: "Work alerts only in working time is turned on. You find it under Quiet hours.",
      },
      { problem: "The website says that notifications are blocked.", answer: "Allow notifications for this page in the settings of your browser." },
    ],
    related: ["choose-my-notifications", "pause-my-alerts", "set-quiet-hours", "fix-a-phone-that-does-not-ring"],
  },
  {
    id: "fix-a-phone-that-does-not-ring",
    topic: "problems",
    title: "Make the phone ring again",
    summary: "People call you, but the phone stays silent. Check these points one after the other.",
    words: ["does not ring", "missed call", "silent call", "ringing", "incoming call"],
    app: {
      where: ["More", "Calls on this phone"],
      open: "/call-setup",
      steps: [
        "Open **More**, then **Calls on this phone**. Turn on each row that says **Off**.",
        "Go back to **More** and open **Notifications**.",
        "Check that **Not paused** is chosen under **Pause everything**.",
        "Check that **Calls** is on.",
        "Press **Quiet hours**. In these hours the phone does not ring.",
        "Turn off silent mode and Do Not Disturb in the settings of your phone.",
      ],
    },
    tips: [
      "Meetings never ring. You get a reminder.",
      "Each phone has its own settings.",
      "When you answer on one device, the other devices stop ringing. That is right.",
    ],
    problems: [
      {
        problem: "Everything is on, but an Android phone rings only while the app is open.",
        answer: "Allow Workspace to run in the background in your phone settings.",
      },
      { problem: "It says that my company has not switched this on.", answer: "You cannot change that yourself. Ask your company admin." },
      { problem: "It says that with my role calls do not ring.", answer: "You are a Viewer. Calls never ring for this role." },
    ],
    related: ["prepare-my-phone-for-calls", "set-quiet-hours", "find-missing-notifications"],
  },
  {
    id: "fix-microphone-camera-and-sound",
    topic: "problems",
    title: "Fix the microphone, camera or sound in a call",
    summary: "Others cannot hear or see you, or you hear nothing. Most times a permission is missing or the wrong device is chosen.",
    words: ["cannot hear", "no sound", "mute", "speaker", "headset", "bluetooth", "video", "black picture"],
    web: {
      where: ["Connect", "Audio and video settings"],
      steps: [
        "In the call, open **Audio and video settings**.",
        "Choose the right **Microphone**, **Speaker** and **Camera**.",
        "If none is found, connect a headset or a camera.",
        "If the browser blocks it, allow the microphone and the camera for this page in the settings of the browser.",
        "Before a meeting, press **Test again** to check them.",
      ],
    },
    app: {
      where: ["Chat"],
      steps: [
        "In the call, look at the button of the microphone. If it says **Mic off**, press it.",
        "Press **Sound** and choose where you want to hear the call, for example the speaker or your headset.",
        "If the others do not see you, press **Video off** to turn on the camera.",
        "If the page says that the microphone is blocked, press **Open Settings** and allow it. Then come back and call.",
        "Before a meeting, press **Test sound and microphone**.",
      ],
    },
    tips: [
      "Only one app can use the microphone at a time. Close other calls first.",
      "You can join a meeting without a camera. Others then see your initials.",
      "In the app, More, then Calls on this phone shows if the microphone and the camera are allowed.",
    ],
    problems: [
      { problem: "It says that another app uses the microphone.", answer: "Close that app, then try again." },
      { problem: "The website says that no microphone was found.", answer: "Connect a microphone or a headset, then press Test again." },
      { problem: "The call was cut.", answer: "The network dropped. Check Wi-Fi or mobile data, then call or join again." },
    ],
    related: ["prepare-my-phone-for-calls", "move-a-call-to-this-device"],
  },
  {
    id: "move-a-call-to-this-device",
    topic: "problems",
    title: "Go on with a call on another device",
    summary: "You are in a call or meeting on your computer and want to go on with your phone, or the other way. The call moves and nobody must call again.",
    words: ["move here", "another device", "answered on another device", "switch phone", "computer", "two devices"],
    web: {
      where: ["Connect", "Move call here"],
      steps: [
        "Stay in the call on the other device.",
        "Open **Connect** and open the chat of the call. Join the call there.",
        "When you read that you are in this call on another device, press **Move call here**.",
        "For a meeting, open **Meetings**, press **Join** and then **Move here**.",
      ],
    },
    app: {
      where: ["Chat", "Move here"],
      steps: [
        "Stay in the call on the other device.",
        "Open the chat of the call. A line there says that a call is running.",
        "Press **Move here**.",
        "For a meeting, open **More**, then **Meetings**. Open the meeting, press **Join meeting** and then **Move here**.",
      ],
    },
    tips: [
      "The call ends on the first device by itself. The other people stay in the call.",
      "All your devices ring when somebody calls. When you answer on one, the others say that the call was answered on another device.",
    ],
    problems: [
      {
        problem: "It says that I am not in this call on another device any more.",
        answer: "The call on the other device has ended for you. Join the call in the normal way.",
      },
      { problem: "It says that the call changed the device too often.", answer: "Wait a few minutes, then try again." },
      { problem: "It says that I am in another call.", answer: "Leave that call first." },
    ],
    related: ["fix-microphone-camera-and-sound", "plan-a-meeting"],
  },
  {
    id: "open-a-page-without-access",
    topic: "problems",
    title: "Open a page when it says you have no access",
    summary: "Workspace shows only what your role may see. Something can also be deleted, or it is in another company.",
    words: ["no access", "denied", "not allowed", "cannot open", "not available", "permission", "role", "missing page"],
    web: {
      where: ["Switch company"],
      steps: [
        "Press **Refresh workspace** at the top. Your access can be new.",
        "Look at **Switch company** at the top of the menu. The page can be in your other company.",
        "Open **Settings**. Under **Company** you see **Your role**.",
        "Ask the person who manages the company to give you access.",
      ],
    },
    app: {
      where: ["Home"],
      steps: [
        "Press **Try again**. Your access can be new.",
        "Look at the name of the company at the top of **Home**. The page can be in your other company. Then use **Switch company** under **More**.",
        "Open **More**, then **My account**. Your role stands at the top.",
        "Ask the person who manages the company to give you access.",
      ],
    },
    tips: [
      "A Member has no Overview. A Viewer can read, but not change.",
      "When your access changes, pages can go away while you work.",
    ],
    problems: [
      {
        problem: "The website says you don't have access to this workspace.",
        answer: "Choose one of your available companies to open it, or ask the admin of the linked company for access.",
      },
      {
        problem: "It says that the task is no longer available, or that it was removed.",
        answer: "It was deleted, or you may not see it any more. Ask the person who sent you the link.",
      },
      { problem: "The whole company is gone.", answer: "Your access to it was removed. Ask the admin of that company." },
      { problem: "It says that my access could not be checked.", answer: "This is a problem with the internet. Check it, then press Try again." },
    ],
    related: ["switch-company", "find-your-way", "work-without-internet"],
  },
  {
    id: "save-again-when-it-failed",
    topic: "problems",
    title: "Save again when your changes were not saved",
    summary: "Your changes are saved only when Workspace says so. If somebody else changed the same task meanwhile, look at the new version first.",
    words: ["not saved", "conflict", "somebody else changed", "lost changes", "version", "error"],
    web: {
      where: ["All tasks"],
      open: "tasks",
      steps: [
        "Read the message at the top of the task. Do not close the page yet.",
        "If the task was updated while you were editing, copy the words that you want to keep.",
        "Press **Load latest version**. It takes away your own changes that are not saved. In a task it asks you first.",
        "Write your changes once more and press **Save changes**.",
      ],
    },
    app: {
      where: ["Tasks"],
      open: "/(tabs)/work",
      steps: [
        "Read the message. Your text is still in the form.",
        "Without internet, wait until you are online and press **Try again**.",
        "If somebody else changed the task, look at the places that are marked. Your own changes are still there.",
        "Press **Save changes** once more.",
        "If the app asks to leave the form, press **Keep writing** to stay.",
      ],
    },
    tips: [
      "Forms never save themselves later. You must press the button again.",
      "In the app the message about a failure stays, so you do not miss it.",
      "Do not sign out or change the company before you saved. The text in the form is then gone.",
    ],
    problems: [
      {
        problem: "Another page says that something changed since I opened it.",
        answer: "Load the page again, look at the new version, then make your change once more.",
      },
    ],
    related: ["work-without-internet", "open-a-page-without-access"],
  },
  {
    id: "fix-a-guest-link",
    topic: "problems",
    title: "Help a guest whose link does not work",
    summary: "A guest cannot open the meeting. The words on the page of the guest say why. Often you only have to send a new link.",
    words: ["guest", "link expired", "client cannot join", "invitation link", "outside", "new link"],
    who: "The organizer of the meeting makes new links.",
    web: {
      where: ["Meetings", "Guest link"],
      open: "meetings",
      steps: [
        "Ask the guest what the page says, and look at the list below.",
        "To make a new link, open **Meetings** and find the meeting.",
        "Press **Guest link**, then **Create guest link**.",
        "Press **Copy link**, **WhatsApp** or **Email** and send it to the guest.",
      ],
    },
    app: {
      where: ["More", "Meetings", "Share link"],
      open: "/meetings",
      steps: [
        "Ask the guest what the page says, and look at the list below.",
        "To make a new link, open **More**, then **Meetings**, and open the meeting.",
        "Press **Share link**.",
        "Choose how many people can use it and press **Make a link**.",
        "Press **Copy**, **Message** or **Email** and send it to the guest.",
      ],
    },
    tips: [
      "You see a link only once. Copy or send it at once.",
      "A link works until the meeting ends, or shorter if you chose that. It also has a number of people who can use it.",
      "Guests need no account and no app. They open the link in a browser, and you let each guest in.",
    ],
    problems: [
      {
        problem: "This link no longer works.",
        answer: "It was stopped, it is too old, or enough people have used it. Send a new link.",
      },
      { problem: "The meeting has not started.", answer: "Guests can ask to join from 15 minutes before the start. The page then changes by itself." },
      { problem: "Nobody has answered yet.", answer: "The guest waits for you. Join the meeting and let the guest in." },
      { problem: "The meeting is locked.", answer: "You stopped new people from joining. Unlock the meeting, then the guest can try again." },
      { problem: "Too many tries.", answer: "Ask the guest to wait as instructed on the page, then try again." },
      { problem: "Many people are trying to enter.", answer: "Ask the guest to keep the page open and try again in a moment with the same name and company." },
      { problem: "The microphone or camera is blocked in the browser of the guest.", answer: "The guest allows it in the settings of the browser. The guest can also join without it." },
    ],
    related: ["plan-a-meeting"],
  },
];
