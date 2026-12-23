// @vitest-environment happy-dom
// U-HOME-03: order and rules of the lists of Home, and three answers that load and fail on their own.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanningPerson, PlanningView } from "../../../../shared/planning/types";
import type { ListTask } from "../tasks/taskGroups";
import type { HomeSource } from "./homeParts";
import { actionOf, lateList, needsYou, teamWeek, yourDay, type HomeMeeting, type WaitingItem } from "./listRules";
import { useHomeLists, type HomeLists } from "./useHomeLists";

const env = vi.hoisted(() => {
  class NativeApiError extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  }
  return {
    NativeApiError,
    save: vi.fn(),
    client: { endpoint: "https://fixture.test", generation: 1, request: vi.fn() },
    w: {} as Record<string, unknown>,
  };
});
vi.mock("../../client", () => ({ client: env.client, NativeApiError: env.NativeApiError }));
vi.mock("../shell/savedData", () => ({ savedData: { save: env.save } }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const ZONE = "Asia/Kolkata";
const now = new Date("2026-12-23T10:50:00Z"); // 4:20 pm in India
const people = [{ id: "me", name: "Asha Verma" }, { id: "dev", name: "Dev Kapoor" }];
const moment = { company: "c", zone: ZONE, now, me: "me", people };
const task = (id: string, more: Partial<ListTask> = {}): ListTask => ({
  id, title: id, status: "todo", ownerId: "dev", reviewerId: "", dueDate: "", ...more,
});
const item = (id: string, more: Partial<WaitingItem> = {}): WaitingItem => ({
  id, title: id, sourceKind: "expense", sourceId: `e-${id}`, kind: "expense_review", state: "open",
  canDecide: true, ownerName: "Dev Kapoor", dueAt: null, snoozedUntil: null, ...more,
});

describe("needs you now", () => {
  const first = (items: WaitingItem[], tasks: ListTask[] = []) => needsYou(items, { tasks }, moment).first;

  it("takes the earliest date, and items without a date last", () => {
    const items = [
      item("none"),
      item("later", { dueAt: "2026-12-26T10:00:00Z" }),
      item("earlier", { dueAt: "2026-12-22T10:00:00Z" }),
    ];
    expect(first(items)).toMatchObject({ id: "earlier", late: "1 day late", waits: "Dev waits for your review" });
    expect(needsYou(items, { tasks: [] }, moment).others).toBe("2 more wait for your answer");
  });

  it("knows the date of a review from its task, because the server sends none", () => {
    const review = item("review", { kind: "task_review", sourceKind: "task", sourceId: "t" });
    const items = [item("dated", { dueAt: "2026-12-23T09:00:00Z" }), review];
    expect(first(items, [task("t", { status: "in_review", dueDate: "2026-12-21" })])).toMatchObject({
      id: "review",
      late: "2 days late",
      route: { pathname: "/task/[id]", params: { company: "c", id: "t" } },
    });
  });

  it("has the word for each kind, and Open for a kind of a newer server", () => {
    expect(["task_review", "expense_review", "decision", "intake_triage", "blocker", "something_new", undefined].map((kind) => actionOf(kind).word))
      .toEqual(["Review now", "Review now", "Decide", "Decide", "Open", "Open", "Open"]);
    expect(first([item("new", { kind: "something_new", sourceKind: "unknown" })])).toMatchObject({ action: "Open", route: undefined });
  });

  it("leaves out what this person cannot decide, what is finished and what is put off", () => {
    const { first: urgent, others } = needsYou([
      item("other", { canDecide: false }),
      item("finished", { state: "resolved" }),
      item("put off", { snoozedUntil: "2026-12-24T10:00:00Z" }),
      item("back again", { snoozedUntil: "2026-12-23T10:00:00Z" }),
    ], { tasks: null }, moment);
    expect([urgent?.id, others]).toEqual(["back again", ""]);
  });

  it("says no name when the server has none, and not the own name", () => {
    expect(first([item("a", { ownerName: "" })])?.waits).toBe("Waits for your review");
    expect(first([item("a", { ownerName: "Asha Verma", kind: "decision" })])?.waits).toBe("Waits for your decision");
  });

  it("counts honestly", () => {
    const words = (count: number, hasMore = false) =>
      needsYou(Array.from({ length: count }, (_, i) => item(String(i))), { hasMore, tasks: null }, moment).others;
    expect([words(1), words(2), words(5), words(100, true)]).toEqual([
      "", "1 more waits for your answer", "4 more wait for your answer", "100 or more wait for your answer",
    ]);
    expect(needsYou([], { tasks: null }, moment)).toEqual({ first: null, others: "" });
  });
});

const meeting = (id: string, start: string, end: string, more: Partial<HomeMeeting> = {}): HomeMeeting => ({
  id, meetingId: `m-${id}`, title: id, startAt: `2026-12-${start}:00Z`, endAt: `2026-12-${end}:00Z`, state: "scheduled", ...more,
});

describe("your day", () => {
  const rows = (meetings: HomeMeeting[]) => yourDay(meetings, { zone: ZONE, now }).rows;

  it("leaves out cancelled, declined and ended meetings, and other days", () => {
    expect(rows([
      meeting("good", "23T12:30", "23T12:45"),
      meeting("cancelled", "23T12:30", "23T12:45", { state: "cancelled" }),
      meeting("series cancelled", "23T12:30", "23T12:45", { meetingState: "cancelled" }),
      meeting("declined", "23T12:30", "23T12:45", { response: "declined" }),
      meeting("over", "23T08:00", "23T09:00"),
      meeting("ended early", "23T10:30", "23T11:30", { endedAt: "2026-12-23T10:40:00Z" }),
      meeting("tomorrow", "23T19:00", "23T20:00"), // half past midnight in India
    ]).map(({ id }) => id)).toEqual(["good"]);
  });

  it("says when each one starts, in order", () => {
    expect(rows([
      meeting("evening", "23T12:30", "23T12:45"),
      meeting("soon", "23T11:00", "23T12:30"),
      meeting("running", "23T10:30", "23T11:30"),
    ])).toMatchObject([
      { id: "running", clock: "4:00", half: "pm", when: "Now", join: true },
      { id: "soon", clock: "4:30", half: "pm", when: "In 10 minutes", join: true },
      { id: "evening", clock: "6:00", half: "pm", when: "15 minutes", join: false },
    ]);
  });

  it("offers Join only near the start and only to people who may join", () => {
    expect(rows([meeting("half an hour", "23T11:20", "23T12:00")])[0]).toMatchObject({ when: "In 30 minutes", join: false });
    expect(rows([meeting("not mine", "23T11:00", "23T12:00", { canRsvp: false })])[0].join).toBe(false);
    expect(yourDay([meeting("saved", "23T11:00", "23T12:00")], { zone: ZONE, now }, { live: false }).rows[0].join).toBe(false);
  });

  it("shows three and says how many more", () => {
    const many = ["12:00", "13:00", "14:00", "15:00", "16:00"].map((at) => meeting(at, `23T${at}`, "23T18:00"));
    expect(yourDay(many, { zone: ZONE, now })).toMatchObject({ rows: [{}, {}, {}], more: 2 });
  });
});

describe("late work", () => {
  it("shows three, late before blocked, and links to the late ones", () => {
    const late = ["22", "20", "21", "18", "19"].map((day) => task(day, { dueDate: `2026-12-${day}` }));
    expect(lateList(late, moment)).toMatchObject({
      title: "Late work",
      rows: [{ id: "18", bad: "5 days late", who: "with Dev" }, { id: "19" }, { id: "20" }],
      link: { label: "See all 5", late: true },
    });
    expect(lateList(late, moment, true)?.link).toEqual({ label: "See all", late: true }); // not every task is here
  });

  it("names blocked tasks", () => {
    expect(lateList([
      task("stuck", { status: "blocked", ownerId: "me" }),
      task("both", { status: "blocked", dueDate: "2026-12-21", ownerId: "gone" }),
    ], moment)).toEqual({
      title: "Late or blocked",
      rows: [
        { id: "both", title: "both", owner: undefined, bad: "Blocked, 2 days late", who: "" },
        { id: "stuck", title: "stuck", owner: people[0], bad: "Blocked", who: "with you" },
      ],
      link: null,
    });
  });

  it("is hidden when nothing is late", () => {
    expect(lateList([task("fine", { dueDate: "2026-12-24" }), task("done", { status: "done", dueDate: "2026-12-01" })], moment)).toBeNull();
  });
});

const person = (id: string, remainingHours: number, recordedCapacity: number, more: Partial<PlanningPerson> = {}) =>
  ({ id, name: id, remainingHours, recordedCapacity, capacityState: "recorded_positive", ...more }) as PlanningPerson;
const week = (list: PlanningPerson[]) => ({ weeks: [{ people: list }] }) as unknown as PlanningView;

describe("the team", () => {
  it("is red only over the own weekly hours, never without them", () => {
    const team = teamWeek(week([
      person("full time", 38, 40),
      person("part time", 25, 20),
      person("exact", 40, 40),
      person("no hours", 60, 0, { capacityState: "recorded_zero" }),
      person("wrong hours", 50, 40, { capacityState: "invalid" }),
    ]));
    expect(team.map(({ id, tooMuch, share }) => [id, tooMuch, share])).toEqual([
      ["part time", true, 1],
      ["no hours", false, 0],
      ["wrong hours", false, 0],
      ["exact", false, 1],
      ["full time", false, 0.95],
    ]);
    expect(team[0].spoken).toBe("part time, 25 hours left, 20 hours a week, too much work");
    expect(team[1].spoken).toBe("no hours, 60 hours left, weekly hours are not set");
  });

  it("shows five people at most and is empty without planned work", () => {
    expect(teamWeek(week(Array.from({ length: 8 }, (_, i) => person(`p${i}`, i, 40))))).toHaveLength(5);
    expect(teamWeek({ weeks: [] })).toEqual([]);
  });
});

describe("the three answers", () => {
  const source = (more: Partial<HomeSource> = {}): HomeSource => ({
    live: true, zone: ZONE, me: { id: "me", name: "Asha Verma", role: "founder" }, people, tasks: [], cut: false, claims: null, ...more,
  });
  const attention = { items: [item("a")], hasMore: false };
  const calendar = { occurrences: [], timeZone: ZONE, complete: true };
  let answers: Record<string, () => Promise<unknown>>;
  let lists: HomeLists;
  let root: Root;

  let offline: boolean;
  function Home({ of, visible, offline }: { of: HomeSource | null; visible: boolean; offline: boolean }) {
    const result = useHomeLists(of, now, visible, offline);
    useLayoutEffect(() => {
      lists = result;
    });
    return null;
  }
  const show = (of: HomeSource | null = source(), visible = true) =>
    act(async () => root.render(<Home of={of} visible={visible} offline={offline} />));
  const asked = (part: string) => env.client.request.mock.calls.filter(([path]) => String(path).includes(part)).length;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    env.w = { company: "c", policyEpoch: 1, attentionEpoch: 1, recordEpoch: 1, saved: null };
    env.client.generation = 1;
    env.save.mockReset();
    offline = false;
    answers = {
      "/attention": async () => attention,
      "/meetings": async () => calendar,
      "/planning": async () => week([person("p", 10, 40)]),
    };
    env.client.request.mockReset().mockImplementation((path: string) => {
      const part = Object.keys(answers).find((one) => path.includes(one));
      return part ? answers[part]() : Promise.reject(new Error(`Nobody asked for ${path}`));
    });
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
  });

  it("asks for each list once, for this company and this week", async () => {
    await show();
    expect(lists.needs).toMatchObject({ state: "ready", data: { first: { id: "a" } } });
    expect(lists.day).toMatchObject({ state: "ready", data: { rows: [] } });
    expect(lists.team).toMatchObject({ state: "ready", data: [{ id: "p" }] });
    const paths = env.client.request.mock.calls.map(([path]) => String(path));
    expect(paths).toHaveLength(3);
    expect(paths.every((path) => path.startsWith("/companies/c/"))).toBe(true);
    expect(paths.find((path) => path.includes("/planning"))).toContain("from=2026-12-21&to=2026-12-27");
  });

  it("lets one fail without the others, and tries only that one again", async () => {
    answers["/meetings"] = async () => { throw new Error("down"); };
    await show();
    expect([lists.needs.state, lists.day.state, lists.team.state]).toEqual(["ready", "failed", "ready"]);
    answers["/meetings"] = async () => calendar;
    await act(async () => {
      if (lists.day.state === "failed") lists.day.retry();
    });
    expect(lists.day.state).toBe("ready");
    expect([asked("/attention"), asked("/meetings"), asked("/planning")]).toEqual([1, 2, 1]);
  });

  it("asks only for the lists of the role", async () => {
    await show(source({ me: { id: "me", name: "", role: "member" } }));
    expect([asked("/attention"), asked("/meetings"), asked("/planning")]).toEqual([1, 1, 0]);
    env.client.request.mockClear();
    env.w = { ...env.w, policyEpoch: 2 };
    await show(source({ me: { id: "me", name: "", role: "viewer" } }));
    expect(asked("/attention")).toBe(0);
  });

  it("keeps the list when a later request fails, but not when the right is gone", async () => {
    await show();
    answers["/attention"] = async () => { throw new Error("slow"); };
    env.w = { ...env.w, attentionEpoch: 2 };
    await show();
    expect(lists.needs.state).toBe("ready");
    answers["/attention"] = async () => { throw new env.NativeApiError(403, "forbidden", "No"); };
    env.w = { ...env.w, attentionEpoch: 3 };
    await show();
    expect(lists.needs.state).toBe("failed");
  });

  it("never shows the answer of another company", async () => {
    let late!: (value: unknown) => void;
    answers["/attention"] = () => new Promise((resolve) => (late = resolve));
    await show();
    env.w = { ...env.w, company: "d" };
    answers["/attention"] = async () => ({ items: [], hasMore: false });
    await show();
    await act(async () => late(attention));
    expect(lists.needs).toMatchObject({ state: "ready", data: { first: null } });
  });

  it("asks nothing while Home is not open, keeps the lists, and reads again after the return", async () => {
    await show();
    await show(source(), false);
    env.w = { ...env.w, attentionEpoch: 2 };
    await show(source(), false);
    expect([asked("/attention"), lists.needs.state]).toEqual([1, "ready"]);
    await show();
    expect(asked("/attention")).toBe(2);
  });

  it("reads all three again on pull to refresh", async () => {
    await show();
    await act(async () => lists.reload());
    expect([asked("/attention"), asked("/meetings"), asked("/planning")]).toEqual([2, 2, 2]);
  });

  it("waits, and does not speak of missing internet, while the access is checked after a return", async () => {
    await show(source({ live: false }));
    expect([lists.needs.state, lists.day.state, lists.team.state]).toEqual(["loading", "loading", "loading"]);
  });

  it("keeps a copy of what waits and of today for the time without internet, but not of an old company", async () => {
    await show();
    expect(env.save).toHaveBeenCalledWith("inbox", { rows: [expect.objectContaining({ id: "a" })] }, "", false);
    expect(env.save).toHaveBeenCalledWith("calendar", { rows: [], from: "2026-12-23", to: "2026-12-23", timeZone: expect.any(String) });
    env.save.mockClear();
    let late!: (value: unknown) => void;
    answers["/attention"] = () => new Promise((resolve) => (late = resolve));
    env.w = { ...env.w, attentionEpoch: 2 };
    await show();
    env.client.generation = 2;
    await act(async () => late(attention));
    expect(env.save).not.toHaveBeenCalled();
  });

  it("never says that nothing waits when the copy is not complete", async () => {
    offline = true;
    env.w = { ...env.w, saved: { inbox: { data: { rows: [] }, cut: true } } };
    await show(source({ live: false }));
    expect(lists.needs.state).toBe("offline");
    env.w = { ...env.w, saved: { inbox: { data: { rows: [item("kept"), item("too")] }, cut: true } } };
    await show(source({ live: false }));
    expect(lists.needs).toMatchObject({ state: "ready", data: { others: "More may wait for your answer" } });
  });

  it("asks nothing without internet and uses what is saved", async () => {
    offline = true;
    await show(source({ live: false }));
    expect([lists.needs.state, lists.day.state, lists.team.state]).toEqual(["offline", "offline", "offline"]);
    env.w = {
      ...env.w,
      saved: {
        inbox: { data: { rows: [item("kept")] } },
        calendar: { data: { rows: [meeting("kept", "23T12:30", "23T12:45")], from: "2026-12-01", to: "2026-12-31" } },
      },
    };
    await show(source({ live: false }));
    expect(lists.needs).toMatchObject({ state: "ready", data: { first: { id: "kept" } } });
    expect(lists.day.state).toBe("ready");
    expect(env.client.request).not.toHaveBeenCalled();
  });
});
