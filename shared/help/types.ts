// Help center (owner, 26 December 2026). Website and app show the same articles from shared/help. Words between two
// stars are the exact words of a control on the screen. scripts/help/check.mjs reads the code and fails when such a
// control is not there any more, or when the words of a screen changed and nobody looked at its article.

export const HELP_TOPICS = [
  { id: "start", title: "First steps", detail: "Sign in, find your way, and set up your account" },
  { id: "tasks", title: "Tasks", detail: "Create, do, check and approve work" },
  { id: "projects", title: "Projects and planning", detail: "Projects, milestones, calendar and workload" },
  { id: "chat", title: "Chat", detail: "Messages, groups, files and polls" },
  { id: "calls", title: "Calls", detail: "Voice and video calls with colleagues" },
  { id: "meetings", title: "Meetings and guests", detail: "Plan, join and lead meetings, also with guests" },
  { id: "requests", title: "Requests", detail: "Ask another team for work" },
  { id: "finance", title: "Finance and expenses", detail: "Receipts, approvals, budgets and payments" },
  { id: "goals", title: "Goals, KPIs and reports", detail: "Targets, results, questions and exports" },
  { id: "people", title: "People and company", detail: "Members, roles, departments and access" },
  { id: "knowledge", title: "Guides and AI help", detail: "Company guides, growth and assistance" },
  { id: "settings", title: "Inbox and settings", detail: "Notices, quiet hours, password and devices" },
  { id: "problems", title: "When something does not work", detail: "No internet, no sound, no access" },
] as const;
export type HelpTopicId = (typeof HELP_TOPICS)[number]["id"];

/** How it is done on the website or in the app. */
export interface HelpWay {
  /** Where the page is, one name for each press: ["Calendar", "Schedule meeting"]. Exact words of the screen. */
  where: readonly string[];
  /** One action for each step. **Words of a control** between two stars. */
  steps: readonly string[];
  /** The page that "Open this page" opens: a View of the website ("calendar") or a page of the app ("/meetings"). */
  open?: string;
}

export interface HelpArticle {
  /** Short and stable, because links use it: "plan-a-meeting". */
  id: string;
  topic: HelpTopicId;
  /** What the person wants to do: "Plan a meeting". */
  title: string;
  /** One or two sentences: what it is for, and what happens. */
  summary: string;
  /** More words that find it. */
  words?: readonly string[];
  /** Who can do it, when not everybody can. */
  who?: string;
  /** Leave one out when it is not possible there. The page then says so. */
  web?: HelpWay;
  app?: HelpWay;
  /** Good to know: limits, what others see, what cannot be undone. */
  tips?: readonly string[];
  problems?: readonly { problem: string; answer: string }[];
  /** Other articles, by id. */
  related?: readonly string[];
}
