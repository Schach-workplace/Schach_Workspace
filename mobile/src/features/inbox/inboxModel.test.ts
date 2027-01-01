// U-INBOX-01, U-INBOX-02 and U-INBOX-04: every kind has its place, one event is one row, and the number is right.
import { describe, expect, it } from "vitest";
import type { AttentionView } from "../../../../shared/attention/types";
import {
  badgeText,
  NOTIFICATION_REASONS,
  type NotificationItem,
  type NotificationReason,
} from "../../../../shared/communication/notifications";
import { needsYou } from "../home/listRules";
import {
  inboxNumber,
  inboxRows,
  leftWords,
  spokenRow,
  whenWords,
  type InboxData,
  type InboxItem,
  type InboxMoment,
  type InboxView,
  type WorkUpdate,
} from "./inboxModel";

const now = new Date("2026-12-24T07:00:00Z"); // 12:30 pm in India
const moment: InboxMoment = {
  company: "c",
  zone: "Asia/Kolkata",
  now,
  me: "me",
  people: [{ id: "me", name: "Rohan Mehta" }, { id: "aditi", name: "Aditi Rao" }],
  tasks: [
    { id: "late", title: "Reconcile receivables", status: "in_progress", ownerId: "me", reviewerId: "", dueDate: "2026-12-22" },
    { id: "today", title: "Load test", status: "todo", ownerId: "me", reviewerId: "", dueDate: "2026-12-24" },
  ],
  expenses: [{ id: "e", amountMinor: 1250000, currency: "INR" }],
  chats: [
    { id: "dm", kind: "dm", title: "Direct message", peerId: "aditi" },
    { id: "group", kind: "group", title: "Podium drawings" },
  ],
};
const none: InboxData = { items: [], done: [], updates: [], chat: [], invitations: [] };
const rows = (data: Partial<InboxData>, view: InboxView = "unread", more = false) =>
  inboxRows({ ...none, ...data }, moment, view, more);
const count = (data: Partial<InboxData>, rest?: { total: number; more: boolean }) =>
  inboxNumber({ ...none, ...data }, moment, rest);

const item = (kind: string, sourceKind: string, sourceId: string, more: Partial<InboxItem> = {}): InboxItem => ({
  id: `${kind}-${sourceId}`, title: "A title", kind, sourceKind, sourceId, state: "open", canDecide: false,
  ownerName: "Ananya Nair", snoozedUntil: null, dueAt: null, ...more,
});
const work = (title: string, more: Partial<WorkUpdate> = {}): WorkUpdate => ({
  id: title, title, body: "T-1 · Load test", read: false, createdAt: "2026-12-24T06:00:00Z", taskId: "t", ...more,
});
const chat = (reason: NotificationReason, conversationId = "dm", more: Partial<NotificationItem> = {}): NotificationItem => ({
  eventId: `${reason}-${conversationId}`, conversationId, kind: "", reason, read: false,
  createdAt: "2026-12-24T06:56:00Z", messageId: "m", ...more,
});

const CHAT_LINK = "#connect?conversation=group&message=m&record=r";
/** One item of each kind of the server. A new kind makes this list an error for TypeScript. */
const EVERY: Record<AttentionView["kind"], InboxItem> = {
  expense_review: item("expense_review", "expense", "e", { canDecide: true }),
  task_review: item("task_review", "task", "t", { canDecide: true }),
  decision: item("decision", "record", "r", { canDecide: true, link: CHAT_LINK }),
  intake_triage: item("intake_triage", "intake", "i", { canDecide: true }),
  receipt_review: item("receipt_review", "finance_extraction", "x"),
  duplicate_review: item("duplicate_review", "finance_duplicate", "x"),
  reconciliation_review: item("reconciliation_review", "finance_reconciliation", "x", { link: "#finance?company=c&import=i" }),
  update: item("update", "task", "t"),
  deadline: item("deadline", "task", "late"),
  blocker: item("blocker", "task", "t"),
  saved_reminder: item("saved_reminder", "bookmark", "m", { link: "#connect?conversation=dm&message=m", summary: "Call the vendor" }),
  report_ready: item("report_ready", "report_export", "job"),
};

describe("work items", () => {
  const place = (one: InboxItem) => {
    const { answer, updates } = rows({ items: [one] });
    const [row] = [...answer, ...updates];
    return [answer.length ? "answer" : "update", row.icon, row.word, row.route?.pathname, row.title, ...row.lines.map(({ text }) => text)];
  };

  it.each<[AttentionView["kind"], ReturnType<typeof place>]>([
    ["expense_review", ["answer", "approval", "Decide", "/expense/[id]", "A title", "₹12,500.00", "Ananya Nair"]],
    ["task_review", ["answer", "review", "Review", "/task/[id]", "A title", "Task to review", "Ananya Nair"]],
    ["decision", ["answer", "question", "Decide", "/chat/[id]", "A title", "Decision", "Podium drawings"]],
    ["intake_triage", ["answer", "requests", "Assign", "/intake/[id]", "A title", "Request, no person chosen yet"]],
    ["receipt_review", ["answer", "expense", "Check", "/finance/assistance", "Check the receipt we read", "Receipt"]],
    ["duplicate_review", ["answer", "expense", "Check", "/finance/assistance", "This expense may be entered twice", "Expense"]],
    ["reconciliation_review", ["answer", "finance", "Match", "/finance/assistance", "Match a bank line", "Bank statement"]],
    ["update", ["update", "tasks", "", "/task/[id]", "A title", "This task is yours now"]],
    ["deadline", ["update", "late", "", "/task/[id]", "A title", "2 days late"]],
    ["blocker", ["update", "blocked", "", "/task/[id]", "A title", "Blocked, still yours to solve"]],
    ["saved_reminder", ["update", "inbox", "", "/chat/[id]", "Your reminder", "Call the vendor"]],
    ["report_ready", ["update", "reports", "", "/report/[id]", "Report ready", "The file is ready"]],
  ])("has a place, words and a page for %s", (kind, expected) => {
    expect(place(EVERY[kind])).toEqual(expected);
  });

  it("knows three kinds of update", () => {
    expect(place(item("update", "record", "r", { link: CHAT_LINK })))
      .toEqual(["answer", "question", "Answer", "/chat/[id]", "A title", "Question in Podium drawings"]);
    expect(place(item("update", "goal", "g", { title: "Goal update reminder" })))
      .toEqual(["answer", "goals", "Update", "/goals/[id]", "Update your goal", "Time to enter the new result"]);
  });

  it("opens the chat at the record", () => {
    expect(rows({ items: [EVERY.decision] }).answer[0].route)
      .toEqual({ pathname: "/chat/[id]", params: { company: "c", id: "group", messageId: "m", recordId: "r" } });
  });

  it("shows a kind of a newer server as a plain update, and as an answer when this person must decide", () => {
    expect(place(item("something_new", "unknown", "x"))).toEqual(["update", "inbox", "", undefined, "A title"]);
    expect(place(item("something_new", "task", "t", { canDecide: true }))).toEqual(["answer", "inbox", "Open", "/task/[id]", "A title"]);
    expect(place(item("constructor", "task", "t"))[0]).toBe("update");
  });

  it("says Open to a person who may not decide", () => {
    const { answer } = rows({
      items: [EVERY.expense_review, EVERY.task_review, EVERY.decision, EVERY.intake_triage].map((one) => ({ ...one, canDecide: false })),
    });
    expect(answer.map(({ word }) => word)).toEqual(["Open", "Open", "Open", "Open"]);
  });

  it("takes the amount of a newer server when the expense is not loaded, and else shows only the person", () => {
    const words = (summary?: string) =>
      rows({ items: [item("expense_review", "expense", "other", { canDecide: true, summary })] }).answer[0].lines.map(({ text }) => text);
    expect(words("INR 990.50")).toEqual(["₹990.50", "Ananya Nair"]);
    expect(words("Some words")).toEqual(["Ananya Nair"]);
    expect(words()).toEqual(["Ananya Nair"]);
  });

  it("says which bank line it is", () => {
    const words = (summary?: string) =>
      rows({ items: [item("reconciliation_review", "finance_reconciliation", "x", { summary })] }).answer[0].lines.map(({ text }) => text);
    expect(words("NEFT travel desk · INR 1200.50")).toEqual(["NEFT travel desk · ₹1,200.50"]);
    expect(words("Bank interest · INR 42.05 received")).toEqual(["Bank interest · ₹42.05 received"]);
    expect(words("")).toEqual(["Bank statement"]);
  });

  it("does not take the moment of a reminder for the deadline", () => {
    const words = (sourceId: string) =>
      rows({ items: [item("deadline", "task", sourceId, { dueAt: "2026-12-20T00:00:00Z" })] }).updates[0].lines[0].text;
    expect([words("late"), words("today"), words("not loaded")]).toEqual(["2 days late", "Due today", "Due soon or late"]);
  });

  it("has everything that Home counts under Needs your answer", () => {
    const items = [
      ...Object.values(EVERY),
      item("something_new", "task", "n", { canDecide: true }),
      item("deadline", "task", "review", { canDecide: true }),
      item("task_review", "task", "put off", { canDecide: true, snoozedUntil: "2026-12-25T00:00:00Z" }),
      item("task_review", "task", "finished", { canDecide: true, state: "resolved" }),
    ];
    const onHome = items.filter((one) => needsYou([one], { tasks: null }, moment).first);
    const here = rows({ items }).answer.map(({ key }) => key);
    expect(onHome).toHaveLength(6);
    for (const { id } of onHome) expect(here).toContain(`item:${id}`);
  });
});

describe("updates about work", () => {
  const look = (one: WorkUpdate) => {
    const [row] = rows({ updates: [one] }).updates;
    return [row.icon, row.tone, row.route?.pathname];
  };

  it("has an icon and a page for all eight kinds of the server", () => {
    const kinds = {
      assignment: "tasks", review: "review", comment: "message", nudge: "edit",
      deadline: "late", automation: "repeat", work_request: "requests", finance: "expense",
    };
    for (const [kind, icon] of Object.entries(kinds)) {
      const target = kind === "finance" ? { taskId: "", expenseId: "e" } : {};
      expect(look(work("Words of the server", { kind, ...target })))
        .toEqual([icon, kind === "deadline" ? "red" : "grey", kind === "finance" ? "/expense/[id]" : "/task/[id]"]);
    }
  });

  it("knows the kind by the title in the saved copy", () => {
    expect(look(work("Task overdue"))).toEqual(["late", "red", "/task/[id]"]);
    expect(look(work("Your work request was declined", { taskId: "" }))).toEqual(["refused", "red", "/team-requests"]);
    expect(look(work("New work request for your team", { taskId: undefined }))).toEqual(["requests", "grey", "/team-requests"]);
  });

  it("opens the own request under From us, and the one of another team under For us", () => {
    const params = (title: string) => rows({ updates: [work(title, { taskId: "" })] }).updates[0].route?.params;
    expect(params("Your work request was declined")).toMatchObject({ view: "from" });
    expect(params("New work request for your team")).not.toHaveProperty("view");
  });

  it.each([
    ["Milestone sent for review", "priority", "grey"],
    ["Milestone approved", "done", "green"],
    ["Milestone sent back", "undo", "grey"],
    ["Milestone reopened", "priority", "grey"],
  ])("shows %s and opens the projects, also from the saved copy", (title, icon, tone) => {
    // The server names neither the milestone nor the project
    for (const kind of ["milestone", undefined])
      expect(look(work(title, { kind, taskId: "" }))).toEqual([icon, tone, "/(tabs)/project-list"]);
  });

  it("opens the recordings of the meeting, or of the chat, that a notice is about", () => {
    const notice = { kind: "recording_expiring", taskId: "", conversationId: "room" };
    const [meeting, call] = rows({
      updates: [
        work("A recording will be deleted soon", { ...notice, occurrenceId: "occ" }),
        work("A recording will be deleted soon", notice),
      ],
    }).updates.map(({ route }) => route);
    expect(meeting).toEqual({ pathname: "/meetings", params: expect.objectContaining({ view: "recordings", chat: "room", occurrence: "occ" }) });
    expect(call?.params).not.toHaveProperty("occurrence");
  });

  it("opens the minutes that are ready, and only tells it when the server names no meeting", () => {
    const notice = { kind: "minutes_ready", taskId: "", conversationId: "room", occurrenceId: "occ" };
    const [ready, old] = rows({
      updates: [work("Minutes are ready", { ...notice, meetingId: "m1" }), work("Minutes are ready", notice)],
    }).updates;
    expect([ready.icon, ready.tone]).toEqual(["minutes", "green"]);
    expect(ready.route).toEqual({ pathname: "/meeting/recap", params: { company: expect.any(String), id: "m1", occurrence: "occ" } });
    expect(old.route).toBeUndefined();
  });

  it("gives a result its own shape", () => {
    expect(look(work("Task approved", { kind: "review" }))).toEqual(["done", "green", "/task/[id]"]);
    expect(look(work("Expense rejected", { kind: "finance", taskId: "", expenseId: "e" }))).toEqual(["refused", "red", "/expense/[id]"]);
  });

  it("shows an unknown one with a plain icon, also without a page", () => {
    expect(look(work("Something new", { kind: "new_kind", taskId: "" }))).toEqual(["inbox", "grey", undefined]);
  });

  it("writes an amount in the words of the server like everywhere else", () => {
    const words = (body: string) => rows({ updates: [work("Expense update", { expenseId: "e", body })] }).updates[0].lines[0].text;
    expect(words("EXP-0020 · Training week · INR 520000.00")).toBe("EXP-0020 · Training week · ₹5,20,000.00");
    expect(words("Order ABC 12.50 is here")).toBe("Order ABC 12.50 is here");
  });

  it("says who marked a task as Blocked", () => {
    const [row] = rows({
      updates: [work("Task blocked", { kind: "blocker", body: "Vikram Shah marked T-12 as blocked · Review rework causes" })],
    }).updates;
    expect([row.icon, row.title, row.lines[0].text]).toEqual(["blocked", "Vikram marked a task as Blocked", "Review rework causes"]);
  });
});

describe("chats, calls and meetings", () => {
  it("puts what somebody waits for on top, and the rest under Updates", () => {
    const { answer, updates } = rows({ chat: NOTIFICATION_REASONS.map((reason) => chat(reason)) });
    expect(answer.map(({ title, word }) => [title, word]))
      .toEqual([["Someone waits to join your meeting", "See"], ["Meeting invitation", "Answer"]]);
    expect(updates).toHaveLength(NOTIFICATION_REASONS.length - 2);
  });

  it("names the person in a chat of two, and only the group in a group", () => {
    const titles = (id: string) =>
      rows({ chat: (["thread_reply", "mention", "direct", "call"] as const).map((reason) => chat(reason, id)) })
        .updates.map(({ title }) => title);
    expect(titles("dm")).toEqual(["Aditi replied to you", "Aditi mentioned you", "New message from Aditi", "Missed call from Aditi"]);
    expect(titles("group"))
      .toEqual(["New reply in Podium drawings", "You were mentioned in Podium drawings", "New message in Podium drawings", "Missed call in Podium drawings"]);
    expect(titles("not loaded")).toEqual(["Replied to you", "Mentioned you", "New message", "Missed call"]);
  });

  it("opens the meeting, the lobby or the message", () => {
    const meeting = { meetingId: "meet", occurrenceId: "occ" };
    const routes = rows({
      chat: [chat("meeting_lobby", "dm", meeting), chat("meeting_invitation", "dm", meeting), chat("thread_reply", "dm", { threadRootId: "root" })],
    });
    expect(routes.answer.map(({ route }) => route?.params)).toEqual([
      { company: "c", id: "meet", occurrence: "occ", panel: "lobby" },
      { company: "c", id: "meet", occurrence: "occ" },
    ]);
    expect(routes.updates[0].route).toMatchObject({ pathname: "/chat/[id]", params: { id: "dm", messageId: "root" } });
  });

  it("keeps an answered invitation only as history", () => {
    const read = [chat("meeting_invitation", "dm", { read: true })];
    expect(rows({ chat: read })).toMatchObject({ answer: [], updates: [] });
    expect(rows({ chat: read }, "all")).toMatchObject({ answer: [], updates: [{ word: "", unread: false }] });
  });
});

describe("one event is one row", () => {
  it.each([
    [item("task_review", "task", "t", { canDecide: true }), work("Review requested")],
    [item("expense_review", "expense", "e", { canDecide: true }), work("Expense awaiting approval", { taskId: "", expenseId: "e" })],
    [item("update", "task", "t"), work("Task assigned")],
    [item("deadline", "task", "t"), work("Task overdue", { kind: "deadline" })],
  ])("joins $kind with its update, and opening marks both", (one, double) => {
    const { answer, updates } = rows({ items: [one], updates: [double] });
    expect([...answer, ...updates].map(({ key, marks }) => [key, marks.work])).toEqual([[`item:${one.id}`, [double.id]]]);
    expect(count({ items: [one], updates: [double] })).toBe(1);
    // Without the item the update stands alone
    expect(count({ updates: [double] })).toBe(1);
  });

  it("keeps another event of the same task", () => {
    expect(count({ items: [EVERY.task_review], updates: [work("Review requested"), work("New comment")] })).toBe(2);
    expect(count({ items: [EVERY.task_review], updates: [work("Review requested", { taskId: "other" })] })).toBe(2);
  });

  it("shows two reminders of one deadline once", () => {
    const items = [item("deadline", "task", "late", { id: "new" }), item("deadline", "task", "late", { id: "old" })];
    expect(rows({ items }).updates.map(({ key }) => key)).toEqual(["item:new"]);
    expect(count({ items })).toBe(1);
  });
});

describe("the number", () => {
  const data = {
    items: Object.values(EVERY),
    updates: [work("New comment"), work("Old one", { read: true })],
    chat: [chat("mention"), chat("meeting_invitation"), chat("direct", "dm", { read: true })],
    invitations: [{ id: "i", companyName: "Meridian", role: "member" }],
  };

  it("is the number of rows under Unread", () => {
    const { answer, updates } = rows(data);
    expect(count(data)).toBe(answer.length + updates.length);
    expect(count(data)).toBe(12 + 1 + 2 + 1);
    expect(answer[0]).toMatchObject({ title: "Join Meridian", word: "Answer", invitation: "i", lines: [{ text: "Member" }] });
  });

  it("leaves out what is set to later, also its hidden double", () => {
    const later = { ...EVERY.task_review, snoozedUntil: "2026-12-25T03:30:00Z" };
    const put = { items: [later], updates: [work("Review requested")] };
    expect(count(put)).toBe(0);
    expect(rows(put)).toMatchObject({ answer: [], updates: [], later: [] });
    expect(rows(put, "all").later[0].lines[0].text).toBe("Until tomorrow, 9:00 am");
    // The time is over: it is back
    expect(count({ items: [{ ...later, snoozedUntil: "2026-12-24T06:00:00Z" }] })).toBe(1);
  });

  it("adds the unread updates that are not loaded yet, and shows 99+ above 99", () => {
    const page = { items: [EVERY.task_review], updates: [work("Review requested"), work("New comment")] };
    expect(count(page, { total: 120, more: true })).toBe(1 + 1 + 118);
    expect(count(page, { total: 120, more: false })).toBe(2); // everything is loaded: an old total does not count
    expect(badgeText(count(page, { total: 120, more: true }))).toBe("99+");
  });
});

describe("the tab All", () => {
  it("has read updates, and what is done at the end with its word", () => {
    const done = [
      { ...EVERY.task_review, id: "a", state: "resolved" },
      { ...EVERY.expense_review, id: "b", state: "routed" },
      { ...EVERY.decision, id: "c", state: "open" },
    ];
    const all = rows({ done, updates: [work("Old one", { read: true })] }, "all");
    expect(all.updates).toMatchObject([{ title: "Old one", unread: false, marks: { work: [] } }]);
    expect(all.done.map(({ lines, word }) => [lines[0].text, word])).toEqual([["Done", ""], ["Handed over", ""]]);
    expect(rows({ done }).done).toEqual([]);
  });

  it("offers more actions only for an open item", () => {
    const later = { ...EVERY.blocker, id: "l", snoozedUntil: "2026-12-25T03:30:00Z" };
    const all = rows({
      items: [EVERY.task_review, later],
      done: [{ ...EVERY.decision, id: "d", state: "resolved" }],
      updates: [work("New comment")],
    }, "all");
    expect([all.answer[0].item, all.later[0].item, all.done[0].item, all.updates[0].item])
      .toEqual([EVERY.task_review.id, "l", undefined, undefined]);
  });

  it("sorts work and chat by time, and keeps older chat back until its page is there", () => {
    const data = {
      updates: [work("New comment", { createdAt: "2026-12-24T05:00:00Z" })],
      chat: [
        chat("mention", "dm", { createdAt: "2026-12-24T06:00:00.123Z" }),
        chat("direct", "dm", { createdAt: "2026-12-23T06:00:00Z" }),
      ],
    };
    const titles = (more: boolean) => rows(data, "all", more).updates.map(({ title }) => title);
    expect(titles(false)).toEqual(["Aditi mentioned you", "New comment", "New message from Aditi"]);
    expect(titles(true)).toEqual(["Aditi mentioned you", "New comment"]);
  });
});

describe("words", () => {
  it("says the time today, and the day before that", () => {
    expect(whenWords("2026-12-24T06:56:00Z", moment)).toBe("12:26 pm");
    expect(whenWords("2026-12-23T11:00:00Z", moment)).toBe("Wed 23 Dec, 4:30 pm");
    expect(whenWords("", moment)).toBe("");
  });

  it("speaks title, facts and action in one sentence", () => {
    const [row] = rows({ items: [EVERY.expense_review] }).answer;
    expect(spokenRow(row, "unread")).toBe("A title, ₹12,500.00, Ananya Nair, Decide");
    const [news] = rows({ chat: [chat("thread_reply")] }).updates;
    expect(spokenRow(news, "unread")).toBe("Aditi replied to you, 12:26 pm, Open");
    expect(spokenRow(news, "all")).toBe("Aditi replied to you, 12:26 pm, New, Open");
  });

  it("says after Mark all read what is left", () => {
    expect(leftWords(rows({ items: [EVERY.decision, EVERY.task_review, EVERY.expense_review] })))
      .toBe("3 things still need your answer.");
    expect(leftWords(rows({ items: [EVERY.decision, EVERY.deadline] })))
      .toBe("1 thing still needs your answer. 1 update stays until the work is done.");
    expect(leftWords(rows({}))).toBeUndefined();
  });
});
