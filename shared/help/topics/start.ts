import type { HelpArticle } from "../types";

export const startHelp: readonly HelpArticle[] = [
  {
    id: "sign-in-to-workplace",
    topic: "start",
    title: "Sign in",
    summary: "Sign in with your email or your employee ID and your password. The same account works on the website and in the app.",
    words: ["login", "log in", "password", "employee ID", "account", "open"],
    web: {
      where: ["Sign in"],
      steps: [
        "Open the website of your company.",
        "Write your email or your employee ID in **Email address or employee ID**.",
        "Write your **Password**. Press the eye to see what you typed.",
        "Press **Sign in**.",
      ],
    },
    app: {
      where: ["Sign in"],
      steps: [
        "Open the app.",
        "Write your email or your employee ID in **Email or employee ID**.",
        "Write your **Password**.",
        "Press **Sign in**.",
      ],
    },
    tips: [
      "On your phone you stay signed in for up to 30 days. Then the app asks for your password again.",
      "When you delete the app and install it again, you have to sign in again.",
      "You cannot make an account yourself. Your company adds or invites you.",
    ],
    problems: [
      {
        problem: "It says that the email, employee ID or password is incorrect.",
        answer: "Look at each letter again. If you do not know the password any more, ask for a new one.",
      },
      { problem: "It says: Too many attempts.", answer: "Wait 15 minutes, then try again." },
      {
        problem: "It says that the account has no active company membership.",
        answer: "Your access to the company has ended. Ask the person who manages the company.",
      },
    ],
    related: ["reset-forgotten-password", "sign-in-with-a-code", "join-with-an-invitation"],
  },
  {
    id: "reset-forgotten-password",
    topic: "start",
    title: "Get a new password when you forgot it",
    summary: "We send a link to your email. With the link you choose a new password.",
    words: ["forgot", "reset", "lost password", "link", "cannot sign in"],
    web: {
      where: ["Sign in", "Forgot password?"],
      steps: [
        "On the page where you sign in, press **Forgot password?**",
        "Write the email that you sign in with in **Email address**.",
        "Press **Email me a reset link**.",
        "Open the newest link in your email.",
        "Write the password two times, in **New password** and **Repeat new password**.",
        "Press **Change password**, then **Go to sign in**.",
      ],
    },
    app: {
      where: ["Sign in", "Forgot password?"],
      steps: [
        "On the page where you sign in, press **Forgot password?**",
        "Write your **Work email** and press **Send the link**.",
        "Open the link in your email and choose a new password.",
        "Or copy the link, press **Forgot password?** again and then **I have a link**. Paste it in **Reset link**.",
        "Write the password two times, in **New password** and **Repeat new password**.",
        "Press **Save password**, then **Sign in**.",
      ],
    },
    tips: [
      "The link works for 30 minutes and only one time.",
      "A password needs at least 8 characters.",
      "You are signed out on every device. Sign in again with the new password.",
    ],
    problems: [
      { problem: "I do not see Forgot password.", answer: "Your company cannot send emails yet. Ask your company admin for a new password." },
      {
        problem: "No email comes.",
        answer: "Look in the spam folder and check the email address. For safety the page says the same words when no account has this email.",
      },
      { problem: "The link does not work any more.", answer: "Ask for a new link. Only the newest one works." },
    ],
    related: ["sign-in-to-workplace", "change-my-password"],
  },
  {
    id: "choose-first-password",
    topic: "start",
    title: "Choose your own password the first time",
    summary: "Your company gave you a temporary password. After the first sign-in you must choose your own. Then Workspace opens.",
    words: ["temporary password", "new employee", "first time", "set password"],
    web: {
      where: ["Sign in"],
      steps: [
        "Sign in with the temporary password.",
        "Write it once more in **Temporary password**.",
        "Write your own password in **New password** and in **Repeat new password**.",
        "Press **Set password and continue**.",
      ],
    },
    app: {
      where: ["Sign in"],
      steps: [
        "Sign in with the temporary password.",
        "Write it once more in **Temporary password**.",
        "Write your own password in **New password** and in **Repeat new password**.",
        "Press **Save password**.",
      ],
    },
    tips: ["At least 8 characters.", "It must be another password than the temporary one."],
    problems: [
      {
        problem: "The password is saved, but Workspace does not open.",
        answer: "Press Continue on the website, or Check again in the app. If that does not help, sign in with the new password.",
      },
    ],
    related: ["sign-in-to-workplace", "change-my-password"],
  },
  {
    id: "join-with-an-invitation",
    topic: "start",
    title: "Join with an invitation from your email",
    summary: "Your company sends you an email with a link. With the link you make your account and join the company.",
    words: ["invite", "invitation link", "new account", "register", "sign up", "join company"],
    web: {
      where: ["Sign in"],
      steps: [
        "Open the link in the email.",
        "Check the company, then write **Your name**. If your company has set it, you cannot change it.",
        "Write a password in **Choose a password** and in **Repeat password**.",
        "Press **Create account and join**.",
        "If you have an account already, press **Sign in to answer** and accept the invitation after you sign in.",
      ],
    },
    app: {
      where: ["Sign in", "Use an invitation link"],
      steps: [
        "Copy the link from the email.",
        "On the page where you sign in, press **Use an invitation link**.",
        "Paste it in **Invitation link**.",
        "Check the company, then write **Your name**. If your company has set it, you cannot change it.",
        "Write a password in **Choose a password** and press **Join**.",
        "If you have an account already, press **Sign in** and answer the invitation after you sign in.",
      ],
    },
    tips: ["An invitation works for 14 days.", "A password needs at least 8 characters."],
    problems: [
      {
        problem: "It says that the invitation has expired, was withdrawn or was already answered.",
        answer: "Ask the person who invited you to send a new one.",
      },
      { problem: "The app says: Paste the whole link.", answer: "A part of the link is missing. Copy it again from the start to the end." },
    ],
    related: ["answer-company-invitation", "sign-in-to-workplace"],
  },
  {
    id: "answer-company-invitation",
    topic: "start",
    title: "Join one more company",
    summary: "You have an account and another company invites you. Accept or decline after you sign in. You keep one account for all companies.",
    words: ["second company", "invitation", "accept", "decline", "no company"],
    web: {
      where: ["Inbox"],
      steps: [
        "Sign in. The invitation stands at the top of every page.",
        "Check the company and the role.",
        "Press **Accept and join**, or **Decline**.",
        "Choose the new company in **Switch company**, at the top of the menu.",
      ],
    },
    app: {
      where: ["Inbox"],
      steps: [
        "Open **Inbox**. The invitation stands at the top, under **Needs your answer**.",
        "Press the invitation.",
        "Press **Accept**, or **Decline**.",
        "If you are in no company yet, the invitation opens after you sign in. Press **Join**.",
      ],
      open: "/(tabs)/inbox",
    },
    tips: ["Your role and your rights are separate in every company.", "After Decline, the company must invite you again."],
    problems: [
      {
        problem: "It says that I am in no company, and there is no invitation.",
        answer: "Ask the company admin to invite exactly the email that you sign in with.",
      },
    ],
    related: ["switch-company", "join-with-an-invitation"],
  },
  {
    id: "sign-in-with-a-code",
    topic: "start",
    title: "Sign in with the code from your phone",
    summary: "When two-step sign-in is on, Workspace asks for a code after your password. The code is in your authenticator app.",
    words: ["two-step", "authenticator", "6 digits", "OTP", "recovery code", "lost phone"],
    who: "Only people who turned on two-step sign-in.",
    web: {
      where: ["Sign in"],
      steps: [
        "Sign in with your password.",
        "Open your authenticator app and read the 6 digits for Workspace.",
        "Write them in **Authenticator code**.",
        "Press **Verify and sign in**.",
        "Without your phone, press **Use a recovery code** and write one of the codes that you saved.",
      ],
    },
    app: {
      where: ["Sign in"],
      steps: [
        "Sign in with your password.",
        "Open your authenticator app and read the 6 digits for Workspace.",
        "Write them in **Code**.",
        "Press **Sign in**.",
        "Without your authenticator app, press **Use a recovery code** and write one of the codes that you saved.",
      ],
    },
    tips: ["Each recovery code works only one time."],
    problems: [
      { problem: "The code is not accepted.", answer: "Wait for the next code in your authenticator app and write that one." },
      { problem: "It says: Too many attempts.", answer: "Wait 15 minutes, then try again." },
    ],
    related: ["turn-on-two-step", "sign-in-to-workplace"],
  },
  {
    id: "find-your-way",
    topic: "start",
    title: "Find your way in the menu",
    summary: "The website has a menu on the left. The app has five tabs at the bottom, and all other pages are under More.",
    words: ["menu", "navigation", "tabs", "where is", "page", "more", "sidebar"],
    web: {
      where: ["My work"],
      steps: [
        "Press a name in the menu on the left. The first group is for daily work: **Connect** is the chat, **My work** has your own tasks, and **Meetings** has all your meetings.",
        "The second group is for the company: **Workload**, **Goals**, **Finance**, **Reports** and **People**.",
        "Below them are **Inbox**, **Settings** and **Help**.",
        "Press **Collapse sidebar** at the top left to make the menu small.",
        "On a small screen the menu is at the bottom. Press **More** to see all pages.",
      ],
    },
    app: {
      where: ["More"],
      open: "/(tabs)/more",
      steps: [
        "Use the five tabs at the bottom: **Home**, **Tasks**, **Chat**, **Inbox** and **More**.",
        "Open **More** for all other pages. They are in the groups **My work**, **Company** and **Settings**.",
        "Write a word in **Find a page** when you do not see the page. For example, write receipt to find Finance.",
        "Press the arrow at the top left to go back.",
      ],
    },
    tips: [
      "You see only the pages that your role may open. A Member has no Overview.",
      "A number beside a name says how much is new or open there.",
    ],
    problems: [
      {
        problem: "The app shows only a few pages under More.",
        answer: "The app could not check your access yet. Check your internet and press Try again.",
      },
    ],
    related: ["search-everything", "see-my-day", "open-a-page-without-access"],
  },
  {
    id: "see-my-day",
    topic: "start",
    title: "See what is important today in the app",
    summary: "Home shows what waits for you, your meetings of today and the work that is late. What you see depends on your role.",
    words: ["home", "today", "start page", "dashboard", "late work", "shortcuts"],
    app: {
      where: ["Home"],
      open: "/(tabs)/home",
      steps: [
        "Open **Home**. The big number says how many tasks are finished this month. Press **See all KPIs** for more.",
        "Use the round buttons to start something, for example **New task**, **Expense** or **Meeting**.",
        "Look at **Needs you now**. It shows the most urgent thing that waits for you.",
        "Look at **Your day** for the meetings of today. Press **Join** beside a meeting to enter it.",
        "Pull the page down to load it again.",
      ],
    },
    tips: [
      "A Member sees the own tasks, and **My priorities** under the round buttons. A manager sees the late work and the hours of the team.",
      "A Viewer can read, but not change.",
    ],
    problems: [
      { problem: "It says that the number of this month needs internet.", answer: "The phone does not have all tasks. Connect to the internet and pull the page down." },
    ],
    related: ["read-the-overview", "read-my-inbox", "work-without-internet"],
  },
  {
    id: "read-the-overview",
    topic: "start",
    title: "See how the company is doing",
    summary: "Overview shows open, late and finished work, the departments and the projects on one page.",
    words: ["overview", "dashboard", "late tasks", "departments", "project health", "company"],
    who: "Everybody except people with the role Member.",
    web: {
      where: ["Overview"],
      open: "overview",
      steps: [
        "Open **Overview** in the menu on the left.",
        "Select a priority or a row under Delivery, Workload or Blockers. Search the details and open a task to see what it needs. Select the same number again to close the list.",
        "Press a number at the top, for example **Overdue tasks**, to see these tasks.",
        "Go to **Needs your attention** and choose **Overdue**, **Blocked**, **To review** or **Due soon**.",
        "Press a task to open it, or **View all** for the whole list.",
        "Below you find the finished work of the last 7 days, **Across departments** and **Project health**.",
      ],
    },
    app: {
      where: ["More", "Overview"],
      open: "/overview",
      steps: [
        "Open **More**, then **Overview**.",
        "Tap a priority for its supporting records. Tap Back to return and More for additional measures. Members see their own priorities on Home.",
        "The four numbers at the top show **Open tasks**, **Late tasks**, **To review** and **Finished on time**.",
        "Under **Needs attention** press a task to open it. Press **See all** for the whole list.",
        "Below you find the finished work of the last 7 days, **Departments**, **Projects** and **Latest activity**.",
      ],
    },
    tips: [
      "Original commitments include open late work. The other on-time measure counts only finished tasks. Both use the original deadline, including a specific time when set.",
      "Finished on time counts with the first deadline of a task, also when the date was moved later.",
      "The website also shows the budget here, when you may see the money of the company or of your department.",
    ],
    problems: [
      { problem: "I do not see Overview.", answer: "Your role is Member. You find your tasks in My work on the website, or in My tasks in the app." },
    ],
    related: ["see-my-day", "find-your-way"],
  },
  {
    id: "search-everything",
    topic: "start",
    title: "Find a task, a person or a message",
    summary: "The search of the app finds tasks, people, projects, chats and messages. The search at the top of the website finds tasks.",
    words: ["search", "find", "look for", "task code", "old message"],
    web: {
      where: ["Search tasks…"],
      steps: [
        "Press the field **Search tasks…** at the top. On a small screen press **Open search** first.",
        "Write a part of the title or the code of the task.",
        "Press the task in the list. The list shows at most 5 tasks.",
        "Press **Search all task details** to see all tasks that fit.",
      ],
    },
    app: {
      where: ["Home", "Search"],
      open: "/search",
      steps: [
        "Press **Search**, the magnifying glass at the top of Home, Tasks, Chat, Inbox or More.",
        "Write a name, a word or the code of a task.",
        "Press a result to open it. Press **See all** when a group has more than 3.",
        "For messages you can also write from: and a name, in: and a chat, or has:file.",
      ],
    },
    tips: [
      "The search looks only in the company that is open, and shows only what you may see.",
      "Before you type, the app shows what you opened recently and your last searches.",
      "On the keyboard of a computer, press Ctrl and K to start a search.",
    ],
    problems: [
      { problem: "The app finds no people, chats and messages.", answer: "They need internet. Without internet the app searches only what is saved on your phone." },
      { problem: "It says that more than one person fits.", answer: "Write more of the name after from:, for example the last name too." },
    ],
    related: ["find-your-way", "work-without-internet"],
  },
  {
    id: "switch-company",
    topic: "start",
    title: "Change to another company",
    summary: "When you work for more than one company, you see one company at a time. Change it with one press.",
    words: ["other company", "change company", "second company", "wrong company"],
    who: "People who are in two or more companies.",
    web: {
      where: ["Switch company"],
      steps: [
        "Press the name of the company at the top of the menu on the left. This is **Switch company**.",
        "Choose the other company.",
      ],
    },
    app: {
      where: ["More", "Switch company"],
      steps: [
        "Open **More**, then **Switch company**. You can also press the name of the company at the top of a tab.",
        "Press the other company.",
        "If the app asks, press **Switch company** once more.",
      ],
    },
    tips: [
      "In the app, a change of the company clears forms that you did not save, and it ends your call. The app asks you first.",
      "Tasks, chats and people are separate in every company. Your role can be different too.",
      "The app opens in the company that you used last. Schach Engineers and KaroTrip have their own logo and pictures, so you see at once where you are.",
    ],
    problems: [
      { problem: "The company is not in the list.", answer: "You did not accept the invitation yet, or your access has ended. Ask the admin of that company." },
    ],
    related: ["answer-company-invitation", "open-a-page-without-access"],
  },
  {
    id: "sign-out",
    topic: "start",
    title: "Sign out",
    summary: "Sign out when another person uses this computer or phone. You can sign in again at any time.",
    words: ["log out", "leave", "exit", "shared computer"],
    web: {
      where: ["Sign out"],
      steps: [
        "Press **Sign out**, the small door beside your name at the bottom of the menu.",
        "Press **Sign out** in the question.",
      ],
    },
    app: {
      where: ["More", "My account", "Sign out"],
      open: "/account",
      steps: [
        "Open **More**, then **My account**.",
        "Press **Sign out**. The same button is also at the end of the page **More**.",
        "Read what would be lost, then press **Sign out**. To stay, press **Stay signed in**.",
      ],
    },
    tips: [
      "In the app, messages that still wait to be sent are lost, forms that are not saved are cleared, and your call ends.",
      "You can sign out another phone or browser from here too, for example a lost phone.",
    ],
    related: ["sign-out-a-lost-device", "send-waiting-messages"],
  },
];
