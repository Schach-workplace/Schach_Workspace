import type { HelpArticle } from "../types";

export const projectsHelp: readonly HelpArticle[] = [
  {
    id: "find-a-project",
    topic: "projects",
    title: "Find and open a project",
    summary: "All projects that you may see are in one list. Search by name, or show only one department or one status.",
    words: ["search", "filter", "archived", "completed", "on hold", "site", "list"],
    web: {
      where: ["Projects"],
      open: "projects",
      steps: [
        "Open **Projects** in the menu on the left.",
        "Write a part of the name in **Search projects**.",
        "Or choose a department in **Filter projects by department**, or a status in **Filter projects by status**.",
        "Press the card of the project to open it. **All projects** brings you back to the list.",
      ],
    },
    app: {
      where: ["More", "Projects"],
      open: "/(tabs)/project-list",
      steps: [
        "Open **More**, then **Projects**. First you see only the active projects.",
        "Tap **Search projects** at the top and write the name, the owner or the department.",
        "Tap **Active**, **On hold**, **Completed** or **Archived** to choose the status. Tap the same one again to see all.",
        "Tap **Department** to see one department only.",
        "Tap a project to see its end date, owner and department. Then tap **Open project**.",
      ],
    },
    tips: [
      "You see a project when you are in its team or in its department, when you or somebody you lead owns it, or when you can open one of its tasks.",
      "The founder, CEO, admins and viewers see all projects.",
    ],
    problems: [
      {
        problem: "I cannot find a project.",
        answer: "Take the filters away first. In the app the list starts with active projects only. If it is still not there, ask the owner of the project to add you to the team.",
      },
    ],
    related: ["see-how-a-project-is-going", "create-a-project"],
  },
  {
    id: "create-a-project",
    topic: "projects",
    title: "Create a project",
    summary: "A project keeps tasks, people and dates that belong together. You also choose who owns and checks new tasks in it.",
    words: ["new", "make", "add", "team", "site", "reviewer"],
    who: "The founder, CEO, admins, heads and managers. A head makes projects in the own department, a manager with an owner from the own people.",
    web: {
      where: ["Projects", "New project"],
      open: "projects",
      steps: [
        "Open **Projects** and press **New project**.",
        "Write the name and a **Description**.",
        "Choose the people in **Project team**. Choose the **Owner**, the **Department** and the **Target date**.",
        "In **Task owner default** choose who owns a new task in this project.",
        "If somebody must check the work, choose a person in **Default independent reviewer** and turn on **Require independent task review**.",
        "Press **Create project**.",
      ],
    },
    app: {
      where: ["More", "Projects", "New project"],
      open: "/(tabs)/project-list",
      steps: [
        "Open **More**, then **Projects**, and tap **New project**.",
        "Write the **Project name** and a **Description**.",
        "Choose the **Department**, the **Owner** and the **Team**.",
        "Choose the **Start date** and the **End date**.",
        "Under **Who owns a new task?** choose who gets new tasks.",
        "If somebody must check the work, turn on **A reviewer must accept the work** and choose the **Reviewer**.",
        "Tap **Create project**.",
      ],
    },
    tips: [
      "The people in the team can see the project as soon as it is saved. The owner stays responsible.",
      "A project can have up to 100 people in the team.",
      "The reviewer cannot be the person who owns the new tasks. Nobody checks the own work.",
      "The start date can be set only in the app.",
    ],
    problems: [
      {
        problem: "There is no button for a new project.",
        answer: "Your role cannot make projects. Ask your manager.",
      },
      {
        problem: "The app says: We do not know if the project was created.",
        answer: "The internet was lost while sending. Tap Send again. It never makes a second project.",
      },
    ],
    related: ["change-a-project", "add-a-milestone"],
  },
  {
    id: "change-a-project",
    topic: "projects",
    title: "Change, pause or close a project",
    summary: "Change the name, people, dates or status of a project. A finished project gets the status Completed.",
    words: ["edit", "status", "archive", "finish", "on hold", "stop", "delete", "team", "owner"],
    who: "The founder, CEO and admins, the head of its department, and a manager when the owner is one of the own people.",
    web: {
      where: ["Projects", "Edit"],
      open: "projects",
      steps: [
        "Open **Projects** and press the project.",
        "Press **Edit** beside its name.",
        "Change what you need. In **Status** choose **Active**, **On hold**, **Completed** or **Archived**.",
        "Press **Save changes**.",
      ],
    },
    app: {
      where: ["More", "Projects", "Open project", "Edit project"],
      open: "/(tabs)/project-list",
      steps: [
        "Open **More**, then **Projects**. Tap the project and then **Open project**.",
        "Tap **Edit project** at the top.",
        "Change what you need. In **Status** choose **Active**, **On hold**, **Completed** or **Archived**.",
        "Tap **Save**.",
      ],
    },
    tips: ["A project has no delete button. Choose Archived when you do not need it any more."],
    problems: [
      {
        problem: "Somebody else changed the project at the same time.",
        answer: "Load the newest version, then make your change again. In the app tap Load the newest version.",
      },
      {
        problem: "I do not see Edit in a project.",
        answer: "Heads can change only projects of the own department, managers only projects of the own people. Ask the owner of the project or an admin.",
      },
    ],
    related: ["create-a-project", "move-dates-of-tasks"],
  },
  {
    id: "see-how-a-project-is-going",
    topic: "projects",
    title: "See how a project is going",
    summary: "The page of a project shows how much work is accepted, what is late or blocked, its milestones and its tasks.",
    words: ["health", "progress", "percent", "late", "overdue", "blocked", "status", "delay"],
    web: {
      where: ["Projects"],
      open: "projects",
      steps: [
        "Open **Projects**. Each card shows how many tasks are accepted. A card with late or blocked work says how many.",
        "Press a card. At the top you see **Authorized tasks**, **Accepted**, **Overdue** and **Blocked**.",
        "Look at **Project milestones** for the big steps, and at **Project work** for all tasks.",
        "Press a task to open it. **Add task** makes a new task in this project.",
      ],
    },
    app: {
      where: ["More", "Projects", "Open project"],
      open: "/(tabs)/project-list",
      steps: [
        "Open **More**, then **Projects**. Under each name you see how much is done. Red words mean late or blocked tasks, or a project past its end date.",
        "Tap the project, then **Open project**.",
        "At the top you see the dates, **Tasks accepted**, **Late tasks** and **Blocked tasks**.",
        "Below are the **Milestones** and the **Tasks**. The next date comes first. Tap one to open it.",
        "**New task** makes a task in this project.",
      ],
    },
    tips: [
      "Only accepted tasks count as done. Work that waits for a check does not count yet.",
      "The numbers count only tasks that you may see. Two people can see different numbers.",
    ],
    related: ["find-a-project", "send-a-milestone-for-review", "check-the-plan"],
  },
  {
    id: "add-a-milestone",
    topic: "projects",
    title: "Add a milestone to a project",
    summary:
      "A milestone is a big step of a project, for example a finished floor. It has tasks, a list of what must be true, and a person who checks it.",
    words: ["phase", "step", "stage", "criteria", "deadline", "handover"],
    who: "The founder, CEO and admins, the head of the department of the project, and a manager when the owner of the project is one of the own people.",
    web: {
      where: ["Projects", "New project milestone"],
      open: "projects",
      steps: [
        "Open **Projects** and press the project.",
        "Press **New project milestone**.",
        "Write the **Milestone title**. Choose the **Milestone owner** and the **Independent milestone reviewer**.",
        "In **Acceptance criteria, one per line** write what must be true at the end.",
        "Choose the day in **Milestone all-day deadline**.",
        "Tick the tasks that belong to it.",
        "Press **Save milestone criteria**.",
      ],
    },
    app: {
      where: ["More", "Projects", "Open project", "New milestone"],
      open: "/(tabs)/project-list",
      steps: [
        "Open the project and tap **More** at the top, then **New milestone**.",
        "Write the **Title**.",
        "Under **What must be true** write one thing in each line. **Add line** gives you one more.",
        "Choose the **Tasks**, the **Owner** and the **Reviewer**.",
        "Choose the **End date**. Turn on **Set a time** if the hour is important.",
        "Tap **Save**.",
      ],
    },
    tips: [
      "The owner cannot be the reviewer.",
      "The project needs tasks first. A milestone has 1 to 100 tasks and 1 to 100 lines.",
      "The reviewer must be able to see the project and all chosen tasks.",
    ],
    problems: [
      {
        problem: "The reviewer is not accepted.",
        answer: "Choose an active person who is not a viewer and can open the project and every chosen task. You can add the person to the project team first.",
      },
    ],
    related: ["send-a-milestone-for-review", "change-a-milestone"],
  },
  {
    id: "change-a-milestone",
    topic: "projects",
    title: "Change a milestone or open it again",
    summary: "A milestone can be changed until it is sent for review. An accepted one must be opened again first.",
    words: ["edit", "reopen", "postpone", "move", "date", "deadline"],
    who: "The owner of the milestone, and the people who can change the project.",
    web: {
      where: ["Projects", "Edit milestone criteria"],
      open: "projects",
      steps: [
        "Open **Projects**, press the project and then the milestone.",
        "Is it accepted? Write why in **Milestone reopen reason** and press **Reopen milestone for fresh review**.",
        "Press **Edit milestone criteria** and make your change.",
        "If you move the date, write why in **Milestone deadline change reason**.",
        "Press **Save milestone criteria**.",
      ],
    },
    app: {
      where: ["More", "Projects", "Open project", "Edit milestone"],
      open: "/(tabs)/project-list",
      steps: [
        "Open the project and tap the milestone.",
        "Is it accepted? Tap **More** at the top, then **Open again**, and write why.",
        "Tap **Edit milestone** at the top and make your change.",
        "If you move the date, write why in **Why does the date change?**",
        "Tap **Save**.",
      ],
    },
    tips: [
      "The first date stays on the page, so everybody sees that it moved.",
      "After opening it again, the milestone must be sent for review once more. The owner and the reviewer get a notice.",
    ],
    problems: [
      {
        problem: "I cannot change it while it is in review.",
        answer: "Ask the reviewer to send it back. Then you can change it.",
      },
    ],
    related: ["add-a-milestone", "send-a-milestone-for-review"],
  },
  {
    id: "send-a-milestone-for-review",
    topic: "projects",
    title: "Send a milestone for review",
    summary: "When all its tasks are done, the owner writes why each line is true. Then the reviewer decides.",
    words: ["submit", "finish", "complete", "accept", "approval", "criteria"],
    who: "Only the owner of the milestone.",
    web: {
      where: ["Projects", "Submit milestone for independent review"],
      open: "projects",
      steps: [
        "Open **Projects**, press the project and then the milestone.",
        "Under each line of **Acceptance criteria** write how you know that it is true.",
        "Press **Inspect current submission basis**. It checks that all tasks are accepted.",
        "Press **Submit milestone for independent review**.",
      ],
    },
    app: {
      where: ["More", "Projects", "Open project", "Send for review"],
      open: "/(tabs)/project-list",
      steps: [
        "Open the project and tap the milestone.",
        "Tap **Send for review**. The app checks that all tasks are done.",
        "Write for each line how you know that it is true.",
        "Tap **Send for review** again.",
      ],
    },
    tips: ["The reviewer gets a notice.", "While it is in review, the milestone cannot be changed."],
    problems: [
      {
        problem: "It says that a task is not finished yet.",
        answer: "Every task of the milestone must be done and accepted first. Finish the task, or take it out of the milestone.",
      },
    ],
    related: ["review-a-milestone", "change-a-milestone"],
  },
  {
    id: "review-a-milestone",
    topic: "projects",
    title: "Accept a milestone or send it back",
    summary: "Read what the owner wrote and look at the tasks. Then accept the milestone, or say what must change.",
    words: ["approve", "reject", "check", "reviewer", "decision", "request changes"],
    who: "The reviewer of the milestone, and the founder, CEO and admins. Never the owner of the milestone, and not viewers.",
    web: {
      where: ["Projects", "Accept milestone independently"],
      open: "projects",
      steps: [
        "Open **Projects**, press the project and then the milestone.",
        "Read the lines and open the tasks under **Selected tasks**.",
        "All right? You can write an **Independent milestone review note**. Press **Accept milestone independently**.",
        "Not right? Write what is missing in **Milestone change request reason** and press **Request milestone changes**.",
      ],
    },
    app: {
      where: ["More", "Projects", "Open project", "Approve"],
      open: "/(tabs)/project-list",
      steps: [
        "Open the project and tap the milestone.",
        "Read the lines under **What must be true** and open the **Tasks**.",
        "All right? Tap **Approve**, add a **Note** if you like, and tap **Approve milestone**.",
        "Not right? Tap **Send back**, write what should change, and tap **Send back**.",
      ],
    },
    tips: ["The owner gets a notice of your decision.", "Your note and your reason stay in the history of the milestone."],
    problems: [
      {
        problem: "I cannot accept it, because something changed.",
        answer: "A task or the project was changed after the milestone was sent. Send it back, so that the owner looks at it and sends it again. In the app, Show what changed tells you what it is.",
      },
    ],
    related: ["send-a-milestone-for-review", "change-a-milestone"],
  },
  {
    id: "see-deadlines-in-the-calendar",
    topic: "projects",
    title: "See deadlines and meetings in the calendar",
    summary: "The calendar shows on which day tasks are due and when your meetings are.",
    words: ["agenda", "month", "week", "day", "date", "due", "schedule"],
    web: {
      where: ["Calendar"],
      open: "calendar",
      steps: [
        "Open **Calendar** in the menu on the left.",
        "Choose **Month** or **Week**. Go on with **Previous period** and **Next period**. **Today** brings you back.",
        "Press the number of a day. Its meetings and tasks are listed below the calendar.",
        "To see less, choose a department in **Calendar department** or a person in **Calendar owner**.",
        "Turn off **Open work only** to see finished tasks too.",
      ],
    },
    app: {
      where: ["More", "Calendar"],
      open: "/calendar",
      steps: [
        "Open **More**, then **Calendar**.",
        "Choose **Month** and tap a day, or choose **List** to see the days one after the other.",
        "Tap a meeting or a task to open it. **Today** brings you back.",
        "Tap **Filter deadlines** at the top to choose a department, an owner or a project. Then tap **Show deadlines**.",
      ],
    },
    tips: [
      "You see only tasks that you may open.",
      "Deadlines are in the time of the company. Meetings are in the time of your phone or computer.",
      "The filters change only the tasks. All your meetings stay in the calendar.",
      "Tasks without a date are not in the calendar.",
    ],
    problems: [
      {
        problem: "A task is missing in the calendar.",
        answer: "Look at the filters first. Finished tasks are hidden at the start, and a task without a date never shows.",
      },
    ],
    related: ["export-the-calendar", "see-the-next-seven-days", "plan-a-meeting"],
  },
  {
    id: "export-the-calendar",
    topic: "projects",
    title: "Put the deadlines in another calendar",
    summary: "Make a calendar file with the titles and deadlines of tasks. Other calendar programs can open it.",
    words: ["export", "download", "share", "ics", "google calendar", "outlook", "file"],
    web: {
      where: ["Calendar", "Export calendar"],
      open: "calendar",
      steps: [
        "Open **Calendar** and choose the month or week and the filters that you want.",
        "Press **Export calendar**.",
        "Check the list of deadlines.",
        "Tick **I reviewed the export fields and external audience**.",
        "Press **Download calendar file**.",
      ],
    },
    app: {
      where: ["More", "Calendar", "Share deadlines as a calendar file"],
      open: "/calendar",
      steps: [
        "Open **More**, then **Calendar**, and choose the month.",
        "Tap **Share deadlines as a calendar file** at the top.",
        "Check the list and tick **I checked what is in the file and who will get it**.",
        "Tap **Share file** and choose where it goes.",
      ],
    },
    tips: [
      "The file is a copy. It does not change when a deadline moves later.",
      "You cannot take a file back after you gave it to somebody.",
      "Meetings, messages, files, people and money are not in it.",
      "One file has 84 days at most.",
    ],
    problems: [
      {
        problem: "The app says that the file cannot follow the project filter.",
        answer: "Open Filter deadlines, set Project to All projects, and share again.",
      },
      {
        problem: "It says that the calendar or the deadlines changed.",
        answer: "Somebody changed a task in the meantime. Check the new list and tick the box again.",
      },
    ],
    related: ["see-deadlines-in-the-calendar"],
  },
  {
    id: "see-the-next-seven-days",
    topic: "projects",
    title: "See what is planned in the next seven days",
    summary: "Planning in the app shows tasks, milestones and meetings of today and the next six days, day by day.",
    words: ["planning", "week", "today", "tomorrow", "agenda", "upcoming"],
    app: {
      where: ["More", "Planning"],
      open: "/planning",
      steps: [
        "Open **More**, then **Planning**.",
        "Look through the days. Red means that a task is late or blocked.",
        "Tap a task, a milestone or a meeting to open it.",
        "Tap **Check the plan** at the top to find problems in the plan.",
      ],
    },
    tips: [
      "Within a day, things with an hour come first. Then comes what is for the whole day.",
      "A meeting that you declined is not in the list.",
      "On the website, open Calendar and choose Week.",
    ],
    related: ["check-the-plan", "see-deadlines-in-the-calendar"],
  },
  {
    id: "see-who-has-too-much-work",
    topic: "projects",
    title: "See who has too much work",
    summary: "Workload compares the hours of open tasks with the hours that each person works in a week.",
    words: ["workload", "capacity", "hours", "overload", "busy", "free", "utilization", "people"],
    web: {
      where: ["Workload"],
      open: "workload",
      steps: [
        "Open **Workload** in the menu on the left.",
        "Choose the days in **From** and **Through**. You can also choose one person or one department.",
        "Search by name, employee ID or department. Choose a load to see people who match in any selected week. Scroll for more or choose the button below the list.",
        "Look at **Weekly capacity by person**. Above 100% means too much work.",
        "Press the number of a person to see the tasks of that week. Press a task to open it.",
      ],
    },
    app: {
      where: ["More", "Workload"],
      open: "/workload",
      steps: [
        "Open **More**, then **Workload**. You see this week, and people with too much work come first, in red.",
        "Tap **Week before** or **Week after** to see another week.",
        "Search by name, employee ID or department. Tap a workload filter to narrow the list. Scroll down to see more people.",
        "Tap a person to see the tasks behind the hours.",
        "Tap **Filter by person or department** to see less.",
      ],
    },
    tips: [
      "You see only people and tasks that you may see.",
      "The estimate is for the whole task. With 20 hours and 25% progress, 15 hours remain. Logging time alone does not change progress.",
      "Workload divides each person's remaining hours across the weekdays from today or the start date, whichever comes later, through the deadline. Weekend-only work counts on the deadline.",
      "Overdue tasks stay on their deadline. A task with only a deadline counts on that date.",
      "The numbers are planned hours. They do not say who is present or has free time.",
      "The hours a week of a person are set in People.",
    ],
    problems: [
      {
        problem: "A person is not in the list.",
        answer: "Only people with open tasks in this week are shown. A task needs a date to be counted.",
      },
      {
        problem: "The hours look too low.",
        answer: "Tasks without planned hours or without a date are missing in the sum. Check the plan shows you which ones.",
      },
    ],
    related: ["check-the-plan", "move-dates-of-tasks"],
  },
  {
    id: "check-the-plan",
    topic: "projects",
    title: "Check the plan for problems",
    summary:
      "Find tasks without a date or hours, people with too much work, and tasks that start before the work they wait for is finished.",
    words: ["dependencies", "conflict", "warning", "overlap", "missing", "waits for", "advisories", "coverage"],
    web: {
      where: ["Workload"],
      open: "workload",
      steps: [
        "Open **Workload** and choose the days in **From** and **Through**.",
        "Look at **Coverage gaps**. It counts tasks without a date, without hours or without an owner.",
        "Look at **Planning advisories**. Press a line to see the tasks in it.",
        "Press **Inspect** to open the list of tasks. Press a task to correct it.",
        "To move dates, tick the tasks in the list and press **Review selected schedule**.",
      ],
    },
    app: {
      where: ["More", "Planning", "Check the plan"],
      open: "/planning",
      steps: [
        "Open **More**, then **Planning**, and tap **Check the plan** at the top.",
        "Tap **Time and filters** to choose the days, a person, a department or a project. Then tap **Show**.",
        "Look at **What needs attention**. Every line is one problem.",
        "Tap a line to see its tasks. Tick the tasks that must move and tap **Move dates**.",
        "Under **Weeks** you see for each week the planned hours and the hours that people have.",
      ],
    },
    tips: [
      "These are only hints. Nothing changes by itself.",
      "The app shows eight weeks at the start. You can choose 84 days at most.",
      "The website shows the same part below the calendar.",
    ],
    problems: [
      {
        problem: "It says that the time is too long or that there are too many tasks.",
        answer: "Choose fewer days, or only one person, department or project.",
      },
    ],
    related: ["move-dates-of-tasks", "see-who-has-too-much-work"],
  },
  {
    id: "move-dates-of-tasks",
    topic: "projects",
    title: "Move the dates of many tasks",
    summary: "Move several tasks together, for example when a site starts later. You see every old and new date before anything changes.",
    words: ["reschedule", "delay", "postpone", "shift", "later", "earlier", "deadline", "rain"],
    who: "Everybody who can change the tasks: the owner of a task, the person who created it, those who lead them, and the founder, CEO and admins. Not viewers.",
    web: {
      where: ["Projects", "Review project task schedule"],
      open: "projects",
      steps: [
        "Open **Projects**, press the project and then **Review project task schedule**.",
        "All open tasks are ticked. Take away the tick of tasks that must stay.",
        "In **Schedule method** choose **Manual reviewed dates** to set each date, or **Company-calendar day shift** to move all by the same days.",
        "For the day shift, write the days in **Move by how many days**: 3 is three days later, -3 is three days earlier.",
        "Write a **Reason** for each task and press **Preview schedule**.",
        "Check the old and new dates. Press **Confirm reviewed schedule**.",
      ],
    },
    app: {
      where: ["More", "Projects", "Open project", "Move dates"],
      open: "/(tabs)/project-list",
      steps: [
        "Open the project, tap **More** at the top and then **Move dates**.",
        "Tick the tasks that must move.",
        "Choose **Move all by days** and write the days, or choose **Choose each date**.",
        "Write a **Reason** for each task. **Use this reason for all** copies it to the others.",
        "Tap **Show the change** and check the old and new dates.",
        "Tap **Move dates**.",
      ],
    },
    tips: [
      "All chosen tasks move together, or none of them.",
      "Weekends count too when you move by days.",
      "At most 100 tasks and 366 days in one go.",
      "The first deadline of a task is kept, so reports still show that it moved.",
    ],
    problems: [
      {
        problem: "The preview is too old.",
        answer: "A preview is good for 30 minutes. Make a new one. Nothing was moved.",
      },
      {
        problem: "A task does not move by days.",
        answer: "Tasks with an hour or without a date cannot be moved by days. Choose their date by hand.",
      },
      {
        problem: "A task cannot be chosen in the app.",
        answer: "It is done or cancelled, or you may not change it. Tap Show them to read the reason.",
      },
    ],
    related: ["check-the-plan", "change-a-project"],
  },
];
