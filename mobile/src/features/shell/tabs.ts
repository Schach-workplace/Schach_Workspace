// M2-T02.1: for every address of the app: which tab is active, where back goes,
// what the back arrow says and whether the tab bar shows.
//
// A new route file needs a row in PAGES; tabs.test.ts fails without it.

export type TabId = "home" | "work" | "chats" | "inbox" | "more";

export const TABS = [
  { id: "home", label: "Home", href: "/(tabs)/home" },
  { id: "work", label: "Tasks", href: "/(tabs)/work" },
  { id: "chats", label: "Chat", href: "/(tabs)/chats" },
  { id: "inbox", label: "Inbox", href: "/(tabs)/inbox" },
  { id: "more", label: "More", href: "/(tabs)/more" },
] as const satisfies readonly { id: TabId; label: string; href: string }[];

/** A form can hold typed text, so its arrow says what happens. */
export const FORM_BACK_LABEL = "Go back without saving";

interface PageRow {
  tab: TabId;
  /** The name after "Back to". */
  title: string;
  /** The page above this one; null: Android back leaves the app. */
  back: string | null;
  /** The tab bar shows. Never on forms, chats and calls. */
  bar: boolean;
  form?: true;
  /** Only where the design says something else than the title of the page above. */
  backLabel?: string;
}

const page = (tab: TabId, title: string, back: string | null, backLabel?: string): PageRow => ({
  tab, title, back, bar: true, ...(backLabel ? { backLabel } : {}),
});
/** A page without the tab bar. */
const alone = (tab: TabId, title: string, back: string | null, backLabel?: string): PageRow => ({
  ...page(tab, title, back, backLabel), bar: false,
});
const form = (tab: TabId, title: string, back: string): PageRow => ({
  tab, title, back, bar: false, form: true,
});

/** Addresses without the group "(tabs)", as usePathname gives them. */
export const PAGES: Readonly<Record<string, PageRow>> = {
  "/": page("home", "Home", null),
  "/login": alone("home", "Sign in", null),

  // Main pages, and the two hidden tab pages.
  "/home": page("home", "Home", null),
  "/work": page("work", "Tasks", "/home"),
  "/chats": page("chats", "chats", "/home"),
  "/inbox": page("inbox", "Inbox", "/home"),
  "/more": page("more", "More", "/home"),
  "/my-work": page("work", "Tasks", "/home"),
  "/project-list": page("more", "Projects", "/more"),

  // Home
  "/search": page("home", "Search", "/home"),
  "/ai-chat": alone("home", "Ask AI", "/home"),
  "/ui-gallery": alone("home", "Shared parts", "/home"),
  "/calendar": page("home", "Calendar", "/home"),
  "/kpis": page("home", "KPIs", "/home"),
  "/goals": page("home", "Goals", "/kpis"),
  "/goals/[id]": page("home", "goal", "/kpis"),
  "/goals/form": form("home", "goal form", "/goals"),

  // Tasks
  "/task/[id]": page("work", "task", "/work"),
  "/task/new": form("work", "New task", "/work"),
  "/task/edit": form("work", "Edit task", "/task/[id]"),
  "/task/activity": page("work", "Comments and history", "/task/[id]"),
  "/task/review-list": page("work", "Requests to review", "/work"),
  "/task/proof": alone("work", "report", "/task/review-list"),
  "/task/import": form("work", "Add tasks from a file", "/work"),
  "/task/templates": page("work", "Task templates", "/work"),

  // Chat and calls
  "/chat/new": form("chats", "New conversation", "/chats"),
  "/chat/new-group": form("chats", "New group", "/chat/new"),
  "/chat/spaces": page("chats", "Spaces and channels", "/chats"),
  "/chat/space": form("chats", "Space", "/chat/spaces"),
  "/chat/channel": form("chats", "New channel", "/chat/spaces"),
  "/chat/[id]": alone("chats", "chat", "/chats"),
  "/chat/settings": alone("chats", "Chat settings", "/chat/[id]"),
  "/chat/access": alone("chats", "Who can join", "/chat/[id]"),
  "/chat/guests": alone("chats", "People from outside", "/chat/[id]"),
  "/chat/automations": alone("chats", "Automations", "/chat/[id]"),
  "/chat/automation": form("chats", "Automation", "/chat/automations"),
  "/chat/export": form("chats", "Export messages", "/chat/[id]"),
  "/calls": alone("chats", "calls", "/chats"),

  // Inbox and expenses
  "/expense/[id]": page("inbox", "Expense", "/inbox"),
  "/expense/receipt": alone("inbox", "Receipt", "/expense/[id]"),
  "/expense/new": form("home", "New expense", "/home"),

  // More
  "/account": page("more", "My account", "/more"),
  "/account/devices": page("more", "My devices", "/account"),
  "/account/two-step": alone("more", "Two-step sign-in", "/account"),
  "/account/email": alone("more", "Change email", "/account", "Back to Account"),
  "/account/password": alone("more", "Change password", "/account", "Back to Account"),
  "/account/storage": alone("more", "My storage", "/account", "Back to Account"),
  "/account/delete": alone("more", "Delete my account", "/account", "Back to Account"),
  "/help": page("more", "Help", "/more"),
  "/help/topic": page("more", "topic", "/help"),
  "/help/[id]": page("more", "help article", "/help", "Back"),
  "/last-seen": alone("more", "Last seen", "/account"),
  "/notification-settings": page("more", "Notifications", "/account"),
  "/quiet-hours": page("more", "Quiet hours", "/notification-settings"),
  "/call-setup": alone("more", "Calls on this phone", "/more"),
  "/company-settings": page("more", "Company settings", "/more"),
  "/company/activity-record": page("more", "Activity record", "/company-settings"),
  "/company/chat-rules": page("more", "Chat and recording rules", "/company-settings"),
  "/company/reported": page("more", "Reported content", "/company-settings"),
  "/company/edit": form("more", "Company details", "/company-settings"),
  "/overview": page("more", "Overview", "/more"),
  "/meetings": page("more", "Meetings", "/more"),
  "/meeting/[id]": page("more", "meeting", "/meetings"),
  "/meeting/recap": page("more", "After the meeting", "/meetings"),
  "/meeting/new": form("more", "New meeting", "/meetings"),
  "/meeting/join": form("more", "Join meeting", "/meeting/[id]"),
  "/meeting/webinar": alone("chats", "Webinar", "/chat/[id]"),
  "/reports": page("more", "Reports", "/more"),
  "/report/[id]": page("more", "report", "/reports"),
  "/report/questions": page("more", "Ask about tasks", "/reports"),
  "/report/saved": page("more", "Saved reports", "/reports"),
  "/finance": page("more", "Finance", "/more"),
  "/finance/assistance": page("more", "receipts and bank files", "/finance"),
  "/finance/summary": page("more", "Money summary", "/finance"),
  "/finance/budget": form("more", "Budget", "/finance/summary"),
  "/finance/categories": page("more", "Categories", "/finance"),
  "/finance/history": page("more", "Finance history", "/finance"),
  "/people": page("more", "People", "/more"),
  "/people/[id]": page("more", "person", "/people"),
  "/people/access/[id]": form("more", "Change access", "/people/[id]"),
  "/people/departure/[id]": form("more", "Person leaves", "/people/[id]"),
  "/people/departments": page("more", "Departments", "/people"),
  "/people/import": form("more", "Add many people", "/people"),
  "/people/invite": form("more", "Invite a person", "/people"),
  "/people/onboard": form("more", "Add a person", "/people"),
  "/people/presets": page("more", "Presets", "/people"),
  "/people/reviews": page("more", "Access review", "/people"),
  "/projects": page("more", "Projects", "/more"),
  "/project/[id]": page("more", "project", "/project-list"),
  "/project-form": form("more", "project form", "/project-list"),
  "/milestone/[id]": page("more", "milestone", "/project-list"),
  "/planning": page("more", "Planning", "/more"),
  "/planning-check": page("more", "Check the plan", "/planning"),
  "/move-dates": form("more", "Move dates", "/planning-check"),
  "/workload": page("more", "Workload", "/more"),
  "/requests": page("more", "Requests", "/more"),
  "/intake/[id]": page("more", "request", "/requests"),
  "/team-requests": page("more", "Team requests", "/more"),
  "/knowledge": page("more", "Knowledge", "/more"),
  "/knowledge/[id]": page("more", "guide", "/knowledge"),
  "/growth": page("more", "Development", "/more"),
  // The address /intelligence/history is a page of /intelligence/[id].
  "/intelligence/history": page("more", "AI history", "/more"),
  "/intelligence/[id]": page("more", "AI help", "/intelligence/history"),
};

/** These pages live in the tab layout; the group keeps the link exact. */
const IN_TABS = new Set(["/home", "/work", "/chats", "/inbox", "/more", "/my-work", "/project-list"]);
const MAIN = new Set(["/home", "/work", "/chats", "/inbox", "/more"]);
const patterns = Object.keys(PAGES).filter((key) => key.includes("["));

const isGroup = (segment: string) => /^\(.*\)$/.test(segment);

/** "/(tabs)/work?view=late" becomes "/work". */
export function plainAddress(address: string): string {
  const path = address.split(/[?#]/, 1)[0];
  return "/" + path.split("/").filter((segment) => segment && !isGroup(segment)).join("/");
}

export interface PageInfo extends PageRow {
  /** The row in PAGES, for example "/task/[id]". */
  key: string;
  /** The ID in the address, when it has one. */
  id?: string;
  /** false: the address has no row; it behaves like a page above Home. */
  known: boolean;
}

export function pageOf(address: string): PageInfo {
  const plain = plainAddress(address);
  if (Object.hasOwn(PAGES, plain)) return { ...PAGES[plain], key: plain, known: true };
  const parts = plain.split("/");
  for (const key of patterns) {
    const wanted = key.split("/");
    if (wanted.length !== parts.length) continue;
    if (!wanted.every((part, i) => part.startsWith("[") || part === parts[i])) continue;
    return { ...PAGES[key], key, id: parts[wanted.findIndex((part) => part.startsWith("["))], known: true };
  }
  return { ...page("home", "page", "/home"), key: plain, known: false };
}

export const activeTab = (address: string): TabId => pageOf(address).tab;
export const showsTabBar = (address: string): boolean => pageOf(address).bar;
/** Where a tap on a tab goes, also a tap on the active one: its first page. */
export const tabHref = (tab: TabId): string => TABS.find((t) => t.id === tab)!.href;

export interface BackTarget {
  /** true: go back in the history; false: replace this page with the target. */
  history: boolean;
  /** For router.replace. Add the company to the params: most routes ask for it. */
  pathname: string;
  params: Record<string, string>;
  /** What a screen reader says for the arrow. */
  label: string;
}

const href = (key: string) => (IN_TABS.has(key) ? "/(tabs)" + key : key);

/**
 * Where the back arrow and the Android back key go. null: there is no arrow,
 * and Android back leaves the app (Home and Sign in).
 *
 * @param from the page before this one in the history, when there is one. The
 * main pages ignore it: they always go to Home.
 * @param id the record of pages such as /task/edit, which carry it as a param.
 */
export function backTarget(address: string, { from, id }: { from?: string; id?: string } = {}): BackTarget | null {
  const here = pageOf(address);
  if (here.back === null) return null;
  const before = from ? pageOf(from) : null;
  if (
    from && before?.known && !before.form && !MAIN.has(here.key) &&
    before.key !== "/" && before.key !== "/login" && plainAddress(from) !== plainAddress(address)
  ) {
    const same = before.key === here.back;
    return {
      history: true,
      pathname: href(before.key),
      params: before.id ? { id: before.id } : {},
      label: here.form ? FORM_BACK_LABEL : (same && here.backLabel) || "Back to " + before.title,
    };
  }
  let up = here.back;
  let backLabel = here.backLabel;
  const record = here.id ?? id;
  // Without the ID of the record, its list is the nearest page that can open.
  if (up.includes("[") && !record) {
    up = PAGES[up].back ?? "/home";
    backLabel = undefined;
  }
  return {
    history: false,
    pathname: href(up),
    params: up.includes("[") && record ? { id: record } : {},
    label: here.form ? FORM_BACK_LABEL : (backLabel ?? "Back to " + PAGES[up].title),
  };
}
