// @vitest-environment happy-dom
// M9-T07: the page Meetings: rows, answers, Join, Past with search, and its states.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppMessage } from "../../shell/messages";
import { MeetingsScreen } from "./MeetingsScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  request: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: { push: env.push }, useFocusEffect: () => {} }));
vi.mock("../../../client", () => ({
  client: { generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../../shareDocument", () => ({ shareDocument: vi.fn() }));
vi.mock("../useMeetingCalendar", async (original) => ({
  ...(await original<typeof import("../useMeetingCalendar")>()),
  deviceTimeZone: () => "Asia/Kolkata",
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ actions = [], floating, children }: any) =>
    createElement(
      "main",
      {},
      actions.map((one: any) =>
        createElement("button", { key: one.testID, "aria-label": one.label, onClick: one.onPress }),
      ),
      children,
      floating,
    ),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    RefreshControl: ({ onRefresh, children }: any) =>
      createElement("div", {}, createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }), children),
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const at = (local: string) => new Date(`${local}:00+05:30`).toISOString();
const row = (id: string, start: string, end: string, more: Record<string, unknown> = {}) => ({
  id,
  meetingId: `m-${id}`,
  conversationId: "room",
  recurrenceLocal: start,
  localStart: start,
  timeZone: "Asia/Kolkata",
  startAt: at(start),
  endAt: at(end),
  resolution: "exact",
  state: "scheduled",
  overridden: false,
  version: 3,
  meetingVersion: 7,
  sequence: 0,
  title: id,
  organizerId: "vikram",
  response: "accepted",
  canJoin: true,
  canRsvp: true,
  ...more,
});
const soon = row("Drawings review", "2026-12-23T16:10", "2026-12-23T17:00", { canManage: true });
const later = row("Budget round", "2026-12-23T18:00", "2026-12-23T18:30");
const question = row("Safety talk", "2026-12-24T09:30", "2026-12-24T10:00", { response: "needs_action" });
const series = row("Daily check", "2026-12-24T17:00", "2026-12-24T17:15", {
  response: "needs_action",
  recurring: true,
  kind: "recurring",
});

let answer: (path: string, method?: string, body?: any) => unknown;
const calendar = (occurrences: unknown[]) => ({ occurrences, timeZone: "Asia/Kolkata", complete: true });
const lists = () => env.request.mock.calls.map(([path]) => String(path)).filter((path) => path.includes("from="));
const workspace = (role = "manager") => ({
  company: "c",
  foreground: true,
  policyEpoch: 1,
  session: { user: { id: "me" } },
  select: vi.fn(),
  conversations: [{ id: "room", kind: "group", title: "Podium site team" }],
  work: {
    me: { id: "me", role },
    company: { id: "c", timezone: "Asia/Kolkata" },
    people: [{ id: "vikram", name: "Vikram Desai" }],
  },
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T16:00:00+05:30") });
  vi.clearAllMocks();
  env.w = workspace();
  answer = () => calendar([soon, later, question, series]);
  env.request.mockImplementation(async (path: string, method?: string, body?: unknown) => answer(path, method, body));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () =>
  act(async () => {
    root.render(<MeetingsScreen />);
    await vi.advanceTimersByTimeAsync(100);
  });
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label], button, [role=button]")]
    .filter((one) => (one.getAttribute("aria-label") ?? one.textContent) === label)
    .at(-1);
const tap = (button: HTMLElement | null | undefined, name: string) =>
  act(async () => {
    if (!button) throw new Error(`Nothing says "${name}" in ${host.textContent}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const press = (label: string) => tap(find(label), label);
const pressId = (id: string) => tap(host.querySelector<HTMLElement>(`[data-testid="${id}"]`), id);
const rows = () => [...host.querySelectorAll('[data-testid="meeting-row"]')].map((one) => one.getAttribute("aria-label"));
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;

describe("coming up", () => {
  it("shows the groups, and Join only where the meeting is open", async () => {
    await show();
    expect(rows()).toEqual([
      "Details, Drawings review, 4:10 to 5:00 pm",
      "Details, Budget round, 6:00 to 6:30 pm",
      "Details, Safety talk, 9:30 to 10:00 am, from Vikram Desai",
      "Details, Daily check, 5:00 to 5:15 pm, from Vikram Desai",
    ]);
    expect(host.textContent).toContain("Tomorrow, Thursday 24");
    expect(host.querySelectorAll('[data-testid="meeting-join"]')).toHaveLength(1);
    await press("Join Drawings review");
    expect(env.push).toHaveBeenLastCalledWith({
      pathname: "/meeting/[id]",
      params: { company: "c", id: "m-Drawings review", occurrence: "Drawings review", panel: "join" },
    });
  });

  it("saves the answer for one date at once", async () => {
    await show();
    await press("Maybe, Safety talk");
    const sent = env.request.mock.calls.find(([, method]) => method === "POST");
    expect(sent?.[2]).toEqual({ response: "tentative", occurrenceId: "Safety talk", expectedVersion: 3 });
    expect(said()).toMatchObject({ kind: "done", title: "You said maybe" });
  });

  it("asks for one date or all dates in a series", async () => {
    await show();
    await press("Yes, Daily check");
    expect(env.request.mock.calls.some(([, method]) => method === "POST")).toBe(false);
    await pressId("meeting-answer-all");
    const sent = env.request.mock.calls.find(([, method]) => method === "POST");
    expect(sent?.[2]).toEqual({ response: "accepted", expectedVersion: 7 });
  });

  it("says that an answer was not saved and sends it again only on Try again", async () => {
    await show();
    let refuse = true;
    answer = (_path, method) => {
      if (method === "POST" && refuse) throw new Error("Cannot reach the server.");
      return calendar([soon, question]);
    };
    await press("Yes, Safety talk");
    expect(said()).toMatchObject({ kind: "failed", title: "Answer not saved" });
    const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").length;
    expect(posts()).toBe(1);
    refuse = false;
    await act(async () => {
      said().action?.onPress();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(posts()).toBe(2);
    expect(said()).toMatchObject({ kind: "done", title: "You said yes" });
  });
});

describe("states", () => {
  it("says what to do next when nothing is planned", async () => {
    answer = () => calendar([]);
    await show();
    expect(host.textContent).toContain("No meetings planned");
    await pressId("meetings-new");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/meeting/new", params: { company: "c" } });
  });

  it("keeps the loaded list when a new reading fails", async () => {
    await show();
    answer = () => {
      throw new Error("Cannot reach the server.");
    };
    await press("Pull to refresh");
    expect(rows()).toHaveLength(4);
    expect(host.textContent).toContain("The meetings could not be updated.");
  });

  it("gives a viewer no Join, no answer and no New meeting", async () => {
    env.w = workspace("viewer");
    // What the server sends to a viewer
    answer = () => calendar([soon, question].map((one) => ({ ...one, canJoin: false, canRsvp: false, canManage: false })));
    await show();
    expect(rows()).toHaveLength(2);
    for (const id of ["meeting-join", "meetings-new", "meetings-start", "meeting-answer-accepted"])
      expect(host.querySelector(`[data-testid="${id}"]`)).toBeNull();
  });
});

describe("past", () => {
  const old = row("Old review", "2026-12-10T10:00", "2026-12-10T11:00");
  const older = row("Kick-off", "2026-09-10T10:00", "2026-09-10T11:00");
  beforeEach(() => {
    answer = (path) => calendar(path.includes("to=2026-12-23") ? [old] : path.includes("to=2026-10-22") ? [older] : []);
  });

  it("goes back in steps of 62 days", async () => {
    await show();
    await press("Past");
    expect(rows()).toEqual(["Details, Old review, Thu 10 Dec, 10:00 am"]);
    await pressId("meetings-more");
    expect(lists().at(-1)).toContain("from=2026-08-22");
    expect(rows()).toHaveLength(2);
  });

  it("searches in the loaded months, says which ones, and goes on earlier", async () => {
    await show();
    await press("Past");
    await press("Search");
    const field = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "kick");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.textContent).toContain("We searched Fri 23 Oct 2026 to Wed 23 Dec 2026.");
    await press("Search earlier");
    expect(rows()).toEqual(["Details, Kick-off, Thu 10 Sep, 10:00 am"]);
  });

  it("shows Company recordings only to founder, CEO and admin", async () => {
    await show();
    await press("Past");
    expect(host.querySelector('[data-testid="meetings-recordings"]')).toBeNull();
    env.w = workspace("admin");
    await show();
    await pressId("meetings-recordings");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/meetings", params: { company: "c", view: "recordings" } });
  });
});
