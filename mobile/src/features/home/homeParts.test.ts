// U-HOME-02: the greeting, the parts and the shortcuts of each role, and whose data Home shows.
import { describe, expect, it } from "vitest";
import { greeting, homeNumber, homeParts, homePieces, homeShortcuts, homeSource } from "./homeParts";

type Workspace = Parameters<typeof homeSource>[0];

const ZONE = "Asia/Kolkata";
const now = new Date("2026-12-23T10:00:00Z");
const tasks = [
  { id: "t1", title: "Panels", status: "done", ownerId: "u", reviewerId: "", dueDate: "2026-12-10" },
  { id: "t2", title: "Props", status: "todo", ownerId: "u", reviewerId: "", dueDate: "2026-12-30" },
];
const workspace = (more: object = {}, role = "founder") =>
  ({
    company: "c",
    session: { user: { id: "u", name: "Asha Verma" } },
    foreground: true,
    work: {
      company: { id: "c", timezone: ZONE },
      me: { id: "u", name: "Asha Verma", role },
      people: [],
      tasks,
      financeScope: "company",
      expenses: [
        { status: "submitted", createdBy: "other" },
        { status: "submitted", createdBy: "u" },
        { status: "paid", createdBy: "other" },
      ],
    },
    saved: null,
    ...more,
  }) as unknown as Workspace;
const saved = (more: object = {}) => ({
  home: { data: { company: { id: "c", timezone: ZONE }, me: { id: "u", name: "Asha Verma", role: "member" } }, savedAt: 1, cut: false },
  tasks: { data: { rows: tasks }, savedAt: 1, cut: false },
  inbox: null, calendar: null, chats: null,
  ...more,
});

describe("roles", () => {
  it("gives a viewer Projects and Calendar, and nothing to decide", () => {
    expect(homeShortcuts("viewer")).toEqual(["projects", "calendar"]);
    expect(homeParts("viewer")).toEqual(["day", "late", "team"]);
  });

  it("gives finance the shortcut Finance instead of New task, and no team", () => {
    expect(homeShortcuts("finance")).toEqual(["finance", "expense", "meeting", "projects"]);
    expect(homeParts("finance")).toEqual(["needs", "day"]);
  });

  it("gives a member their own tasks and no team", () => {
    expect(homeParts("member")).toEqual(["needs", "day", "mine"]);
    expect(homeShortcuts("member")[0]).toBe("task");
  });

  it.each(["founder", "ceo", "admin", "head", "manager"])("gives a %s everything", (role) => {
    expect(homeParts(role)).toEqual(["needs", "day", "late", "team"]);
  });
});

describe("the greeting", () => {
  it.each([
    ["2026-12-23T06:29:00Z", "Good morning, Asha"], // 11:59 in India
    ["2026-12-23T06:30:00Z", "Good afternoon, Asha"],
    ["2026-12-23T11:30:00Z", "Good evening, Asha"],
  ])("follows the clock of the company: %s", (at, words) => {
    expect(greeting("Asha Verma", ZONE, new Date(at))).toBe(words);
  });

  it("is short with large text", () => {
    expect(greeting("Asha Verma", ZONE, now, true)).toBe("Hello, Asha");
  });

  it("stands alone without a name", () => {
    expect(greeting("  ", ZONE, now)).toBe("Good afternoon");
    expect(greeting("", ZONE, now, true)).toBe("Hello");
  });
});

describe("the data", () => {
  it("counts the claims of other people, and only for finance", () => {
    expect(homeSource(workspace({}, "finance"))?.claims).toBe(1);
    expect(homeSource(workspace())?.claims).toBeNull();
  });

  it("is empty for another company or another person", () => {
    expect(homeSource(workspace({ company: "d" }))).toBeNull();
    expect(homeSource(workspace({ session: { user: { id: "other" } } }))).toBeNull();
    expect(homeSource(workspace({ session: null }))).toBeNull();
  });

  it("is the saved copy until the access is checked", () => {
    const source = homeSource(workspace({ foreground: false, saved: saved() }))!;
    expect(source).toMatchObject({ live: false, me: { role: "member" }, claims: null });
    expect(homeNumber(source, now)).toMatchObject({ done: 1, total: 2 });
    expect(homeSource(workspace({ foreground: false }))).toBeNull();
    expect(homeSource(workspace({ foreground: false, company: "d", saved: saved() }))).toBeNull();
  });

  it("has no number when the saved copy does not have all tasks", () => {
    for (const copy of [null, { data: { rows: tasks }, savedAt: 1, cut: true }]) {
      const source = homeSource(workspace({ foreground: false, saved: saved({ tasks: copy }) }))!;
      expect(homeNumber(source, now)).toBeNull();
    }
  });

  it("gives the opening the pieces of Home", () => {
    expect(homePieces(workspace(), now)).toEqual({ fixed: 9, next: true });
    expect(homePieces(workspace({ session: null }), now)).toEqual({ fixed: 0, next: false });
  });
});
