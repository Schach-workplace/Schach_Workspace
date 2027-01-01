// M5-T01.1: what stands in the Inbox, in which part, with which icon and words, and where a tap goes.
// Pure: useInbox brings the answers of the server, InboxScreen the time. A new kind needs one row here.
import type { AttentionView } from "../../../../shared/attention/types";
import { conversationDisplayName } from "../../../../shared/communication/identity";
import { RECORDING_EXPIRING_KIND } from "../../../../shared/communication/callRecording";
import { MINUTES_READY_KIND } from "../../../../shared/communication/meetingMinutes";
import type { NotificationItem, NotificationReason } from "../../../../shared/communication/notifications";
import { formatExactMoney } from "../../../../shared/finance/money";
import { workspaceRoleLabels } from "../../../../shared/workspaceNavigation";
import { attentionRoute, type AttentionRoute } from "../../attentionRoute";
import type { Tone } from "../../ui/IconBox";
import type { IconName } from "../../ui/icons";
import { companyDate } from "../../workDates";
import { firstName } from "../home/homeParts";
import { needsYou, type HomeMoment, type WaitingItem } from "../home/listRules";
import { dueWords, type ListTask } from "../tasks/taskGroups";

export type InboxView = "unread" | "all";

/** Work that stays until it is done. It has no read mark. */
export type InboxItem = WaitingItem & { summary?: string };
/** A message of the server about work, read or unread. */
export type WorkUpdate = {
  id: string;
  title: string;
  body?: string;
  /** Older servers and the saved copy do not say it. */
  kind?: string;
  taskId?: string;
  expenseId?: string;
  /** The chat, and the date of the meeting, of a recording that will be deleted or of minutes. */
  conversationId?: string;
  meetingId?: string;
  occurrenceId?: string;
  read?: boolean;
  createdAt?: string;
};
export type CompanyInvitation = { id: string; companyName?: string; role: string };

export type InboxData = {
  items: readonly InboxItem[];
  /** Resolved and handed over. Open ones in it are ignored. */
  done: readonly InboxItem[];
  updates: readonly WorkUpdate[];
  chat: readonly NotificationItem[];
  invitations: readonly CompanyInvitation[];
};

/** The company, the time and the names that the app has already. */
export type InboxMoment = HomeMoment & {
  tasks: readonly ListTask[] | null;
  expenses: readonly { id: string; amountMinor: number; currency: string }[];
  chats: readonly { id: string; kind: string; title: string; peerId?: string; peerName?: string }[];
};

export type InboxRoute =
  | AttentionRoute
  | { pathname: (typeof LIST_OF_KIND)[string]["pathname"]; params: { company: string; view?: "from" } }
  | { pathname: "/meetings"; params: { company: string; view: "recordings"; chat: string; occurrence?: string } }
  | { pathname: "/meeting/recap"; params: { company: string; id: string; occurrence: string } }
  | {
      pathname: "/meeting/[id]";
      params: { company: string; id: string; occurrence: string; panel?: "lobby" };
    };

export type InboxLine = { icon: IconName; text: string; late?: boolean };
export type InboxRow = {
  key: string;
  icon: IconName;
  tone: Tone;
  title: string;
  lines: InboxLine[];
  /** "Decide". Empty: an arrow. */
  word: string;
  /** Empty: the row only tells something. */
  route?: InboxRoute;
  /** The row opens the sheet of this invitation. */
  invitation?: string;
  /** The ID of an open work item: it can be put off, handed over or removed. */
  item?: string;
  /** What is marked as read when the row opens, also the hidden double of an item. */
  marks: { work: string[]; chat: string[] };
  /** An update that nobody opened yet. */
  unread: boolean;
};
export type InboxRows = { answer: InboxRow[]; updates: InboxRow[]; later: InboxRow[]; done: InboxRow[] };

// --- The table: work items ------------------------------------------------------------------------------

type ItemInfo = {
  part: "answer" | "update";
  icon: IconName;
  tone: Tone;
  word: string;
  /** Without it: the title of the server. */
  title?: (item: InboxItem) => string;
  lines: (item: InboxItem, moment: InboxMoment) => (InboxLine | null)[];
};

const PLAIN: ItemInfo = { part: "update", icon: "inbox", tone: "grey", word: "", lines: () => [] };
const answer = (info: Omit<ItemInfo, "part" | "tone">): ItemInfo => ({ part: "answer", tone: "blue", ...info });
const update = (info: Partial<ItemInfo>): ItemInfo => ({ ...PLAIN, ...info });

const line = (icon: IconName, text: string, late = false): InboxLine | null => (text ? { icon, text, late } : null);
const person = ({ ownerName }: InboxItem) => line("person", ownerName?.trim() ?? "");

/** The first words of a longer text, on one line. */
function firstWords(text = "", most = 90): string {
  const all = text.trim().replace(/\s+/g, " ");
  if (all.length <= most) return all;
  const cut = all.slice(0, most);
  return `${cut.slice(0, cut.lastIndexOf(" ") > most / 2 ? cut.lastIndexOf(" ") : most).trimEnd()}…`;
}

const ANSWER_KINDS = {
  expense_review: answer({
    icon: "approval",
    word: "Decide",
    lines: (item, moment) => [line("expense", amountOf(item, moment)), person(item)],
  }),
  task_review: answer({
    icon: "review",
    word: "Review",
    lines: (item) => [line("tasks", "Task to review"), person(item)],
  }),
  decision: answer({
    icon: "question",
    word: "Decide",
    lines: (item, moment) => [line("question", "Decision"), line("chat", roomOf(item, moment))],
  }),
  intake_triage: answer({
    icon: "requests",
    word: "Assign",
    lines: () => [line("requests", "Request, no person chosen yet")],
  }),
  receipt_review: answer({
    icon: "expense",
    word: "Check",
    title: () => "Check the receipt we read",
    lines: () => [line("expense", "Receipt")],
  }),
  duplicate_review: answer({
    icon: "expense",
    word: "Check",
    title: () => "This expense may be entered twice",
    lines: () => [line("expense", "Expense")],
  }),
  reconciliation_review: answer({
    icon: "finance",
    word: "Match",
    title: () => "Match a bank line",
    // "NEFT travel desk · INR 1200.00": which line it is. An older server does not say it.
    lines: ({ summary }) => [line("finance", firstWords(withMoney(summary)) || "Bank statement")],
  }),
} satisfies Partial<Record<AttentionView["kind"], ItemInfo>>;

const RECORD_QUESTION = answer({
  icon: "question",
  word: "Answer",
  lines: (item, moment) => {
    const room = roomOf(item, moment);
    return [line("chat", room ? `Question in ${room}` : "Question in a chat")];
  },
});
const GOAL_UPDATE = answer({
  icon: "goals",
  word: "Update",
  // "Goal update reminder" is no name. The list of goals is not loaded here.
  title: ({ title }) => (title === "Goal update reminder" ? "Update your goal" : title),
  lines: () => [line("goals", "Time to enter the new result")],
});
const TASK_YOURS = update({ icon: "tasks", lines: () => [line("tasks", "This task is yours now")] });

const UPDATE_KINDS = {
  deadline: update({
    icon: "late",
    tone: "red",
    lines: (item, moment) => [line("date", deadlineOf(item, moment), true)],
  }),
  blocker: update({
    icon: "blocked",
    tone: "red",
    lines: () => [line("tasks", "Blocked, still yours to solve")],
  }),
  saved_reminder: update({
    title: () => "Your reminder",
    lines: ({ summary }) => [line("message", firstWords(summary))],
  }),
  report_ready: update({
    icon: "reports",
    title: () => "Report ready",
    lines: () => [line("document", "The file is ready")],
  }),
} satisfies Partial<Record<AttentionView["kind"], ItemInfo>>;

const ITEM_KINDS: Record<Exclude<AttentionView["kind"], "update">, ItemInfo> = { ...ANSWER_KINDS, ...UPDATE_KINDS };

/** An unknown kind of a newer server is an update with a plain icon. */
function itemInfo({ kind = "", sourceKind }: Pick<InboxItem, "kind" | "sourceKind">): ItemInfo {
  if (kind === "update")
    return sourceKind === "record" ? RECORD_QUESTION : sourceKind === "goal" ? GOAL_UPDATE : TASK_YOURS;
  return Object.hasOwn(ITEM_KINDS, kind) ? ITEM_KINDS[kind as keyof typeof ITEM_KINDS] : PLAIN;
}

/** In these kinds the server says with canDecide if this person may decide. */
const DECISIONS = new Set(["expense_review", "task_review", "decision", "intake_triage"]);

function money(amountMinor: number, currency: string): string {
  try {
    return formatExactMoney(amountMinor, currency);
  } catch {
    return ""; // a currency that the app does not know
  }
}
/** An amount inside the words of the server: "EXP-0020 · Training week · INR 520000.00". */
const EXACT_AMOUNT = /\b([A-Z]{3}) (\d+)\.(\d{2})\b/g;
const withMoney = (words?: string) =>
  words?.replace(EXACT_AMOUNT, (exact, currency, whole, part) => money(Number(whole) * 100 + Number(part), currency) || exact);
/** The loaded expense, or the summary of a newer server: "INR 12500.00". */
function amountOf(item: InboxItem, { expenses }: InboxMoment): string {
  const expense = expenses.find(({ id }) => id === item.sourceId);
  if (expense) return money(expense.amountMinor, expense.currency);
  const [, currency, whole, part] = /^([A-Z]{3}) (\d+)\.(\d{2})$/.exec(item.summary ?? "") ?? [];
  return currency ? money(Number(whole) * 100 + Number(part), currency) : "";
}

const chatName = (id: string, { chats, people }: InboxMoment): { name: string; one: boolean } => {
  const chat = chats.find((one) => one.id === id);
  if (!chat) return { name: "", one: false };
  const name = conversationDisplayName(chat, people);
  return { name: name === "Direct message" ? "" : name, one: chat.kind === "dm" };
};
const roomOf = (item: InboxItem, moment: InboxMoment) => {
  const route = attentionRoute(moment.company, item.sourceKind, item.sourceId, item.link);
  return route?.pathname === "/chat/[id]" ? chatName(route.params.id, moment).name : "";
};

const lowerFirst = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);
const WORDS_FOR_DAYS = /^(Today|Tomorrow)/;

/** dueAt of the item is the moment of the reminder, not the deadline: only the task knows that. */
function deadlineOf(item: InboxItem, { tasks, zone, now }: InboxMoment): string {
  const task = tasks?.find(({ id }) => id === item.sourceId);
  if (!task?.dueDate) return "Due soon or late";
  const { text, late } = dueWords(task, zone, now);
  return late ? text : `Due ${WORDS_FOR_DAYS.test(text) ? lowerFirst(text) : text}`;
}

/** "12:26 pm", and on another day "Wed 23 Dec, 4:30 pm". */
export function whenWords(at: string | undefined | null, { zone, now }: Pick<InboxMoment, "zone" | "now">): string {
  const time = Date.parse(at ?? "");
  if (!Number.isFinite(time)) return "";
  const instant = new Date(time);
  // A finished task is never late, so this gives only the day and the time
  const { text } = dueWords(
    {
      id: "", title: "", status: "done", ownerId: "", reviewerId: "",
      deadlineMode: "timed", dueAt: instant.toISOString(), dueDate: companyDate(instant, zone),
    },
    zone,
    now,
  );
  return text.replace(/^Today, /, "");
}
/** The same after "until": "tomorrow, 9:00 am". */
export function untilWords(...when: Parameters<typeof whenWords>): string {
  const words = whenWords(...when);
  return WORDS_FOR_DAYS.test(words) ? lowerFirst(words) : words;
}

// --- The table: work updates ----------------------------------------------------------------------------

type Look = { icon: IconName; tone: Tone };
const WORK_KINDS = {
  assignment: { icon: "tasks", tone: "grey" },
  review: { icon: "review", tone: "grey" },
  comment: { icon: "message", tone: "grey" },
  nudge: { icon: "edit", tone: "grey" },
  deadline: { icon: "late", tone: "red" },
  automation: { icon: "repeat", tone: "grey" },
  work_request: { icon: "requests", tone: "grey" },
  finance: { icon: "expense", tone: "grey" },
  blocker: { icon: "blocked", tone: "red" },
  milestone: { icon: "priority", tone: "grey" }, // the flag
  recording_expiring: { icon: "record", tone: "red" },
  minutes_ready: { icon: "minutes", tone: "green" },
  content_report: { icon: "notAllowed", tone: "red" },
  content_report_answer: { icon: "done", tone: "green" },
  account_deleted: { icon: "removedPerson", tone: "grey" },
} as const satisfies Record<string, Look>;
type WorkKind = keyof typeof WORK_KINDS;

/** Titles of the server. They say the kind where it is missing. */
const TITLE_KIND: Record<string, WorkKind> = {
  "Task assigned": "assignment",
  "Recurring task created": "assignment",
  "Review requested": "review",
  "Task approved": "review",
  "Changes requested": "review",
  "Review evidence changed": "review",
  "New comment": "comment",
  "Update requested": "nudge",
  "Deadline approaching": "deadline",
  "Task overdue": "deadline",
  "Recurring task needs a reviewer": "automation",
  "New work request for your team": "work_request",
  "Your work request has a timeline": "work_request",
  "New requested work assigned to you": "work_request",
  "Your work request was declined": "work_request",
  "Expense awaiting approval": "finance",
  "Expense approved": "finance",
  "Expense rejected": "finance",
  "Expense paid": "finance",
  "Expense void": "finance",
  "Task blocked": "blocker",
  "Milestone sent for review": "milestone",
  "Milestone approved": "milestone",
  "Milestone sent back": "milestone",
  "Milestone reopened": "milestone",
};
/** A result has its own shape and colour. The title says the word. */
const TITLE_LOOK: Record<string, Look> = {
  "Task approved": { icon: "done", tone: "green" },
  "Changes requested": { icon: "undo", tone: "grey" },
  "Expense approved": { icon: "done", tone: "green" },
  "Expense paid": { icon: "done", tone: "green" },
  "Expense rejected": { icon: "refused", tone: "red" },
  "Your work request was declined": { icon: "refused", tone: "red" },
  "Milestone approved": { icon: "done", tone: "green" },
  "Milestone sent back": { icon: "undo", tone: "grey" },
};
const own = <T>(table: Record<string, T>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

const kindOf = ({ kind, title }: WorkUpdate): string => kind || (own(TITLE_KIND, title) ?? "");

/** The server names no record in these, only its words do. So a tap opens the list. */
const LIST_OF_KIND: Record<string, { pathname: "/team-requests" | "/(tabs)/project-list" | "/company/reported" | "/people"; icon: IconName }> = {
  work_request: { pathname: "/team-requests", icon: "requests" },
  milestone: { pathname: "/(tabs)/project-list", icon: "projects" },
  content_report: { pathname: "/company/reported", icon: "info" },
  account_deleted: { pathname: "/people", icon: "people" },
};

function updateRoute(one: WorkUpdate, company: string): InboxRoute | undefined {
  if (one.expenseId) return attentionRoute(company, "expense", one.expenseId);
  if (one.taskId) return attentionRoute(company, "task", one.taskId);
  if (kindOf(one) === RECORDING_EXPIRING_KIND && one.conversationId)
    return {
      pathname: "/meetings",
      params: { company, view: "recordings", chat: one.conversationId, ...(one.occurrenceId ? { occurrence: one.occurrenceId } : {}) },
    };
  if (kindOf(one) === MINUTES_READY_KIND && one.meetingId && one.occurrenceId)
    return { pathname: "/meeting/recap", params: { company, id: one.meetingId, occurrence: one.occurrenceId } };
  const page = own(LIST_OF_KIND, kindOf(one));
  // What this person asked for stands under "From us", not under "For us"
  const mine = page?.pathname === "/team-requests" && one.title.startsWith("Your ");
  return page && { pathname: page.pathname, params: mine ? { company, view: "from" } : { company } };
}

function workRow(one: WorkUpdate, moment: InboxMoment): InboxRow {
  const kind = kindOf(one);
  const look: Look =
    own(TITLE_LOOK, one.title) ??
    own<Look>(WORK_KINDS, kind) ??
    { icon: one.expenseId ? "expense" : one.taskId ? "tasks" : "inbox", tone: "grey" };
  let { title } = one;
  let detail = firstWords(withMoney(one.body));
  // "Vikram Shah marked T-12 as blocked · Review the causes"
  const blocked = kind === "blocker" ? /^(.+) marked \S+ as blocked · (.+)$/.exec(detail) : null;
  if (blocked) {
    title = `${firstName(blocked[1])} marked a task as Blocked`;
    detail = blocked[2];
  }
  const about: IconName = one.expenseId ? "expense" : one.taskId ? "tasks" : (own(LIST_OF_KIND, kind)?.icon ?? "info");
  return {
    key: `work:${one.id}`,
    ...look,
    title,
    lines: found([line(about, detail), line("time", whenWords(one.createdAt, moment))]),
    word: "",
    route: updateRoute(one, moment.company),
    marks: { work: one.read ? [] : [one.id], chat: [] },
    unread: !one.read,
  };
}

// --- The table: chats, calls and meetings ---------------------------------------------------------------

type ChatInfo = Look & {
  part: "answer" | "update";
  word: string;
  /** In a chat with one person the name is known, in a group only the group is. */
  title: (name: string, one: boolean) => string;
  /** The title has no name, so the second line says the chat. */
  room?: boolean;
};
const newMessage = (name: string, one: boolean) =>
  !name ? "New message" : one ? `New message from ${firstName(name)}` : `New message in ${name}`;

export const CHAT_REASONS: Record<NotificationReason, ChatInfo> = {
  mention: {
    part: "update", icon: "mention", tone: "grey", word: "",
    title: (name, one) =>
      !name ? "Mentioned you" : one ? `${firstName(name)} mentioned you` : `You were mentioned in ${name}`,
  },
  mention_all: {
    part: "update", icon: "mention", tone: "grey", word: "",
    title: (name) => (name ? `Everyone was mentioned in ${name}` : "Mentioned you"),
  },
  thread_reply: {
    part: "update", icon: "chat", tone: "grey", word: "",
    title: (name, one) =>
      !name ? "Replied to you" : one ? `${firstName(name)} replied to you` : `New reply in ${name}`,
  },
  direct: { part: "update", icon: "chat", tone: "grey", word: "", title: newMessage },
  message: { part: "update", icon: "chat", tone: "grey", word: "", title: newMessage },
  call: {
    part: "update", icon: "missedCall", tone: "red", word: "",
    title: (name, one) =>
      !name ? "Missed call" : one ? `Missed call from ${firstName(name)}` : `Missed call in ${name}`,
  },
  meeting_reminder: {
    part: "update", icon: "meetings", tone: "grey", word: "", room: true, title: () => "Meeting soon",
  },
  meeting_invitation: {
    part: "answer", icon: "meetings", tone: "blue", word: "Answer", room: true, title: () => "Meeting invitation",
  },
  meeting_lobby: {
    part: "answer", icon: "letIn", tone: "blue", word: "See", room: true,
    title: () => "Someone waits to join your meeting",
  },
};

/** The same places as a tap on a notification of the phone (notificationTarget.ts). */
function chatRoute(one: NotificationItem, company: string): InboxRoute {
  if (one.meetingId && one.occurrenceId)
    return {
      pathname: "/meeting/[id]",
      params: {
        company, id: one.meetingId, occurrence: one.occurrenceId,
        ...(one.reason === "meeting_lobby" ? { panel: "lobby" as const } : {}),
      },
    };
  return {
    pathname: "/chat/[id]",
    params: { company, id: one.conversationId, messageId: one.threadRootId ?? one.messageId ?? "", recordId: "" },
  };
}

function chatRow(one: NotificationItem, moment: InboxMoment): InboxRow {
  const info = CHAT_REASONS[one.reason];
  const { name, one: single } = chatName(one.conversationId, moment);
  return {
    key: `chat:${one.eventId}`,
    icon: info.icon,
    tone: info.tone,
    title: info.title(name, single),
    lines: found([info.room ? line("chat", name) : null, line("time", whenWords(one.createdAt, moment))]),
    // An answered one is only history
    word: one.read ? "" : info.word,
    route: chatRoute(one, moment.company),
    marks: { work: [], chat: one.read ? [] : [one.eventId] },
    unread: !one.read,
  };
}

// --- Which rows, and how many ---------------------------------------------------------------------------

const found = (lines: readonly (InboxLine | null)[]) => lines.filter((one): one is InboxLine => one !== null);
const NO_MARKS = { work: [], chat: [] };

const isOpen = ({ state }: InboxItem) => (state ?? "open") === "open";
const isLater = ({ snoozedUntil }: InboxItem, now: Date) => Date.parse(snoozedUntil ?? "") > now.getTime();
/** Home and the Inbox have one rule for what waits. So everything that Home counts stands here on top. */
const waitsOnHome = (item: InboxItem, moment: HomeMoment) => !!needsYou([item], { tasks: null }, moment).first;
const needsAnswer = (item: InboxItem, moment: HomeMoment) =>
  itemInfo(item).part === "answer" || waitsOnHome(item, moment);

/**
 * The server writes an item and an update for one event (G-INBOX-D01). The same words here mean the same
 * event. Empty: this one never comes twice.
 */
function eventOfItem({ kind = "", sourceKind, sourceId }: InboxItem): string {
  if (sourceKind === "task" && ["task_review", "deadline", "update"].includes(kind)) return `${kind}:${sourceId}`;
  return kind === "expense_review" ? `${kind}:${sourceId}` : "";
}
function eventOfUpdate(one: WorkUpdate): string {
  if (one.expenseId) return one.title === "Expense awaiting approval" ? `expense_review:${one.expenseId}` : "";
  if (!one.taskId) return "";
  if (one.title === "Review requested") return `task_review:${one.taskId}`;
  if (one.title === "Task assigned") return `update:${one.taskId}`;
  return kindOf(one) === "deadline" ? `deadline:${one.taskId}` : "";
}

/** Everything of the Inbox in its part, each event once. The rows and the number both come from here. */
function split(data: InboxData, moment: HomeMoment, view: InboxView) {
  const open = data.items.filter(isOpen);
  const active = open.filter((item) => !isLater(item, moment.now));

  const known = new Set<string>();
  const updateItems = active.filter((item) => {
    if (needsAnswer(item, moment)) return false;
    // A task that is due and later overdue can have two items. The newest is first.
    const same = `${item.kind}:${item.sourceKind}:${item.sourceId}`;
    if (known.has(same)) return false;
    known.add(same);
    return true;
  });

  const events = new Set(open.map(eventOfItem).filter(Boolean));
  const doubles = new Map<string, string[]>();
  const work = data.updates.filter((one) => {
    const event = eventOfUpdate(one);
    if (event && events.has(event)) {
      if (!one.read) doubles.set(event, [...(doubles.get(event) ?? []), one.id]);
      return false;
    }
    return view === "all" || !one.read;
  });

  const asks = (one: NotificationItem) => !one.read && CHAT_REASONS[one.reason].part === "answer";
  return {
    doubles,
    lobby: data.chat.filter((one) => asks(one) && one.reason === "meeting_lobby"),
    answerItems: active.filter((item) => needsAnswer(item, moment)),
    meetings: data.chat.filter((one) => asks(one) && one.reason !== "meeting_lobby"),
    updateItems,
    work,
    chat: data.chat.filter((one) => !asks(one) && (view === "all" || !one.read)),
    later: open.filter((item) => isLater(item, moment.now)),
  };
}

export type UnreadRest = {
  /** Unread updates of the server. */
  total: number;
  /** Not all of them are loaded. */
  more: boolean;
};

/**
 * The number on the switch and on the tab (D-INBOX-01): what waits for an answer and what is not read yet,
 * each thing once. What is set to later is not in it.
 */
export function inboxNumber(data: InboxData, moment: HomeMoment, rest: UnreadRest = { total: 0, more: false }): number {
  const parts = split(data, moment, "unread");
  const loaded = data.updates.filter(({ read }) => !read).length;
  return (
    data.invitations.length +
    parts.lobby.length +
    parts.answerItems.length +
    parts.meetings.length +
    parts.updateItems.length +
    parts.work.length +
    parts.chat.length +
    (rest.more ? Math.max(0, rest.total - loaded) : 0)
  );
}

function itemRow(item: InboxItem, moment: InboxMoment, doubles: ReadonlyMap<string, string[]>): InboxRow {
  const info = itemInfo(item);
  const { kind = "" } = item;
  const waits = needsAnswer(item, moment);
  const word = !waits ? "" : info.word && (item.canDecide || !DECISIONS.has(kind)) ? info.word : "Open";
  return {
    key: `item:${item.id}`,
    icon: info.icon,
    tone: waits ? "blue" : info.tone,
    title: info.title?.(item) || item.title,
    lines: found(info.lines(item, moment)),
    word,
    route: attentionRoute(moment.company, item.sourceKind, item.sourceId, item.link),
    ...(isOpen(item) ? { item: item.id } : {}),
    marks: { work: doubles.get(eventOfItem(item)) ?? [], chat: [] },
    unread: false,
  };
}

const at = (row: { createdAt?: string }) => Date.parse(row.createdAt ?? "") || 0;

export function inboxRows(
  data: InboxData,
  moment: InboxMoment,
  view: InboxView,
  /** Older updates are not loaded yet. */
  more = false,
): InboxRows {
  const parts = split(data, moment, view);
  const rowOf = (item: InboxItem) => itemRow(item, moment, parts.doubles);

  // A chat update that is older than the last loaded page waits for its place. If not, the next page
  // would push rows in above the ones that the person reads now.
  const last = more && data.updates.length ? Math.min(...data.updates.map(at)) : 0;
  const news = [
    ...parts.work.map((one) => ({ at: at(one), row: workRow(one, moment) })),
    ...parts.chat.filter((one) => at(one) >= last).map((one) => ({ at: at(one), row: chatRow(one, moment) })),
  ].sort((a, b) => b.at - a.at);

  const quiet = (item: InboxItem, extra: InboxLine | null): InboxRow => {
    const row = rowOf(item);
    return { ...row, tone: "grey", word: "", lines: found([extra, ...row.lines]) };
  };
  return {
    answer: [
      ...data.invitations.map(invitationRow),
      ...parts.lobby.map((one) => chatRow(one, moment)),
      ...parts.answerItems.map(rowOf),
      ...parts.meetings.map((one) => chatRow(one, moment)),
    ],
    updates: [...parts.updateItems.map(rowOf), ...news.map(({ row }) => row)],
    later:
      view === "all"
        ? parts.later.map((item) => quiet(item, line("time", `Until ${untilWords(item.snoozedUntil, moment)}`)))
        : [],
    done:
      view === "all"
        ? data.done
            .filter(({ state }) => state === "resolved" || state === "routed")
            .map((item) => quiet(item, item.state === "routed" ? line("person", "Handed over") : line("done", "Done")))
        : [],
  };
}

function invitationRow({ id, companyName, role }: CompanyInvitation): InboxRow {
  return {
    key: `invitation:${id}`,
    icon: "invite",
    tone: "blue",
    title: companyName ? `Join ${companyName}` : "Join a company",
    lines: found([line("person", roleName(role))]),
    word: "Answer",
    invitation: id,
    marks: NO_MARKS,
    unread: false,
  };
}
export const roleName = (role: string) => own(workspaceRoleLabels, role) ?? role;

/** One sentence for the screen reader: title, facts, new or not, and what a tap does. */
export function spokenRow(row: InboxRow, view: InboxView): string {
  const act = row.word || (row.route ? "Open" : "");
  return [row.title, ...row.lines.map(({ text }) => text), view === "all" && row.unread ? "New" : "", act]
    .filter(Boolean)
    .join(", ");
}

const things = (count: number) => (count === 1 ? "1 thing still needs" : `${count} things still need`);

/** After "Mark all read": what is left, so that nobody thinks the work is done too (G-INBOX-D03). */
export function leftWords({ answer: waits, updates }: Pick<InboxRows, "answer" | "updates">): string | undefined {
  const stays = updates.filter(({ key }) => key.startsWith("item:")).length;
  const words = [
    waits.length ? `${things(waits.length)} your answer.` : "",
    stays ? `${stays === 1 ? "1 update stays" : `${stays} updates stay`} until the work is done.` : "",
  ].filter(Boolean);
  return words.length ? words.join(" ") : undefined;
}
