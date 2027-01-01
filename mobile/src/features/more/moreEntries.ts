// M11-T01.1: the pages of More, the words that find them and who sees them.
// The rules and the search words come from the old menu (ModuleDirectory.tsx).
import { overviewAvailable } from "../../overviewModel";
import type { IconName } from "../../ui/icons";

export type MorePath =
  | "/(tabs)/chats"
  | "/(tabs)/my-work"
  | "/(tabs)/work"
  | "/(tabs)/project-list"
  | "/(tabs)/inbox"
  | "/account"
  | "/call-setup"
  | "/calls"
  | "/calendar"
  | "/company-settings"
  | "/company/reported"
  | "/finance"
  | "/goals"
  | "/growth"
  | "/help"
  | "/intelligence/[id]"
  | "/knowledge"
  | "/kpis"
  | "/meetings"
  | "/notification-settings"
  | "/overview"
  | "/people"
  | "/planning"
  | "/reports"
  | "/requests"
  | "/task/review-list"
  | "/team-requests"
  | "/workload";

export const MORE_GROUPS = ["My work", "Company", "Settings"] as const;
export type MoreGroup = (typeof MORE_GROUPS)[number];

export type MoreEntry = {
  id: string; // the test name of the tile is "module-" + id
  title: string;
  icon: IconName;
  group: MoreGroup;
  words: string; // more words that find it, also the names and groups of the old menu
  opens: MorePath | "switch-company" | "sign-out";
  searchOnly?: true; // its place is a tab, so it gets no tile
  always?: true; // it also works without company data
};

const ENTRIES: readonly MoreEntry[] = [
  {
    id: "my-work", title: "My tasks", icon: "tasks", group: "My work", opens: "/(tabs)/my-work",
    words: "Tasks you own or review my work assignments Workspace",
  },
  {
    id: "meetings", title: "Meetings", icon: "meetings", group: "My work", opens: "/meetings",
    words: "video meeting schedule invitation",
  },
  {
    id: "calendar", title: "Calendar", icon: "calendar", group: "My work", opens: "/calendar",
    words: "Deadlines and your upcoming agenda meeting schedule Workspace",
  },
  {
    id: "call-setup", title: "Calls on this phone", icon: "call", group: "My work", opens: "/call-setup",
    words: "ring microphone camera permission",
  },
  {
    id: "project-list", title: "Projects", icon: "projects", group: "My work", opens: "/(tabs)/project-list",
    words: "Initiatives, milestones and related tasks Workspace",
  },
  {
    id: "goals", title: "Goals", icon: "goals", group: "My work", opens: "/goals",
    words: "Measured outcomes and supporting evidence Organisation",
  },
  {
    id: "team-requests", title: "Team requests", icon: "requests", group: "My work", opens: "/team-requests",
    words: "Request work from another team or review requests to yours Workspace",
  },
  {
    id: "review-list", title: "Requests to review", icon: "review", group: "My work", opens: "/task/review-list",
    words: "tasks that wait for a check approve approval",
  },
  // Calls start in a chat, so there is no tile (decision D-CALL-PAGE). The old word still leads there
  {
    id: "calls", title: "Calls", icon: "history", group: "My work", opens: "/calls", searchOnly: true,
    words: "Start or join an audio or video call history Tools",
  },
  // Not in the drawing. It stays until its work has a place in Team requests ("From chat")
  {
    id: "requests", title: "Requests from chat", icon: "message", group: "My work", opens: "/requests",
    words: "Requests to review Review incoming work and expense requests request intake Tools",
  },
  {
    id: "work", title: "All tasks", icon: "tasks", group: "My work", opens: "/(tabs)/work", searchOnly: true,
    words: "Search and filter the tasks you can access Workspace",
  },
  {
    id: "chats", title: "Chat", icon: "chat", group: "My work", opens: "/(tabs)/chats", searchOnly: true,
    words: "Direct messages, groups and company channels connect conversations messaging Workspace",
  },
  {
    id: "inbox", title: "Inbox", icon: "inbox", group: "My work", opens: "/(tabs)/inbox", searchOnly: true,
    words: "Notifications, actions and chat updates Tools",
  },

  {
    id: "kpis", title: "KPIs", icon: "kpis", group: "Company", opens: "/kpis",
    words: "numbers results score performance",
  },
  {
    id: "reports", title: "Reports", icon: "reports", group: "Company", opens: "/reports",
    words: "Delivery trends, saved reports and exports Organisation",
  },
  {
    id: "finance", title: "Finance", icon: "finance", group: "Company", opens: "/finance",
    words: "Expenses, budgets and financial decisions receipt claim reimbursement Organisation",
  },
  {
    id: "people", title: "People", icon: "people", group: "Company", opens: "/people",
    words: "Company members, onboarding and access department directory invite employee staff Organisation",
  },
  {
    id: "workload", title: "Workload", icon: "workload", group: "Company", opens: "/workload",
    words: "Recorded capacity and upcoming commitments Organisation",
  },
  {
    id: "planning", title: "Planning", icon: "planning", group: "Company", opens: "/planning",
    words: "Review schedules, dependencies and conflicts Tools",
  },
  {
    id: "knowledge", title: "Knowledge", icon: "knowledge", group: "Company", opens: "/knowledge",
    words: "Reviewed guidance, lessons and selected-source citations guides Tools",
  },
  {
    id: "growth", title: "Development", icon: "development", group: "Company", opens: "/growth",
    words: "Career competencies, learning plans and mentor feedback growth training Tools",
  },
  // Not in the drawing (D-ACCT-01)
  {
    id: "overview", title: "Overview", icon: "smallGroups", group: "Company", opens: "/overview",
    words: "Company delivery and work needing attention Workspace",
  },

  {
    id: "account", title: "My account", icon: "account", group: "Settings", opens: "/account", always: true,
    words: "Sign-in security, devices and preferences profile password notifications Personal",
  },
  {
    id: "notification-settings", title: "Notifications", icon: "inbox", group: "Settings",
    opens: "/notification-settings", always: true,
    words: "alerts sounds quiet hours mentions",
  },
  {
    id: "company-settings", title: "Company settings", icon: "place", group: "Settings", opens: "/company-settings",
    words: "Company details, branding, financial year and workflow Tools",
  },
  // For the founder and the administrators. Its place is Company settings
  {
    id: "reported", title: "Reported content", icon: "notAllowed", group: "Settings", opens: "/company/reported",
    searchOnly: true, words: "report message person AI answer abuse harassment spam complaint safety",
  },
  // Not in the drawing (owner, 26 December 2026)
  {
    id: "help", title: "Help", icon: "question", group: "Settings", opens: "/help", always: true,
    words: "how to guide support learn instructions where find control problem question",
  },
  {
    id: "switch-company", title: "Switch company", icon: "switchCompany", group: "Settings", opens: "switch-company",
    always: true, words: "change another company",
  },
  {
    id: "ai-history", title: "AI history", icon: "askAi", group: "Settings", opens: "/intelligence/[id]", always: true,
    words: "Local assistance history Your selected-source assistance jobs AI assistant Personal",
  },
  {
    id: "sign-out", title: "Sign out", icon: "signOut", group: "Settings", opens: "sign-out", always: true,
    words: "log out leave",
  },
];

export type MoreRights = {
  ready: boolean; // the data of the open company is there
  role?: string;
  companies: number; // how many companies the person can open
};

/** The pages that this person has. The server still decides what each of them shows. */
export function moreEntries({ ready, role, companies }: MoreRights): MoreEntry[] {
  return ENTRIES.filter(({ opens, always }) => {
    if (!ready && !always) return false;
    if (opens === "/finance") return role !== "viewer";
    if (opens === "/overview" || opens === "/kpis") return !!role && overviewAvailable(role);
    if (opens === "/company/reported") return ["founder", "ceo", "admin"].includes(role ?? "");
    if (opens === "switch-company") return companies > 1;
    return true;
  });
}

export type MoreSection = { title: MoreGroup; entries: MoreEntry[] };

/** The sections of the page. With a search text also the pages that have a tab. A section without a page is left out. */
export function moreSections(entries: readonly MoreEntry[], query = ""): MoreSection[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const found = entries.filter((entry) => {
    if (!terms.length) return !entry.searchOnly;
    const text = `${entry.title} ${entry.words} ${entry.group}`.toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
  return MORE_GROUPS.map((title) => ({ title, entries: found.filter(({ group }) => group === title) })).filter(
    (section) => section.entries.length > 0,
  );
}
