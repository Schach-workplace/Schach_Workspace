// @vitest-environment happy-dom
// C-PEOPLE-01: the page of a person for others, for yourself, for an inactive person and without access.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PersonScreen } from "./PersonScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  dismissTo: vi.fn(),
  hours: {} as any,
  there: undefined as object | undefined,
}));
vi.mock("../chat/details/usePeerPresence", () => ({
  usePeerPresence: (_company: string, id?: string) => (id ? env.there : undefined),
}));
vi.mock("expo-router", () => ({ router: { push: env.push, dismissTo: env.dismissTo } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../client", () => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../CallRuntime", () => ({ supportsNativeCalls: () => true, startChatCall: vi.fn() }));
vi.mock("../calls/engine/useRecordingConsent", () => ({
  useRecordingConsent: () => ({ ask: vi.fn(), view: null, answer: vi.fn() }),
}));
vi.mock("../calls/incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string, enabled: boolean) =>
    !enabled
      ? { data: null, error: "", ready: false }
      : path.startsWith("/planning/")
        ? env.hours
        : { data: { invitations: [] }, error: "", ready: true },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, children }: any) =>
    createElement("main", {}, createElement("h1", {}, title), createElement("h2", {}, subtitle), children),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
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
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const person = (id: string, name: string, more = {}) => ({
  id, name, email: `${id}@schach.demo`, employeeId: "", role: "member", title: "Finance Manager",
  departmentId: "d1", managerId: "", active: true, capacityHours: 40, ...more,
});
const task = (id: string) => ({
  id, title: `Task ${id}`, status: "todo", ownerId: "dev", reviewerId: "me", dueDate: "2026-12-26",
});
const workspace = (role = "founder") => {
  const me = person("me", "Rohan Mehta", { role });
  return {
    company: "c",
    foreground: true,
    session: { user: { id: "me" }, companies: [] },
    device: "phone",
    call: null,
    setCall: vi.fn(),
    refresh: vi.fn(async () => {}),
    conversations: [{ id: "chat", kind: "dm", peerId: "dev" }],
    work: {
      me,
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [me, person("dev", "Dev Kulkarni", { managerId: "me", employeeId: "E-7" })],
      departments: [{ id: "d1", name: "Finance" }],
      tasks: [task("1")],
    },
  };
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.w = workspace();
  env.there = undefined;
  env.hours = {
    data: {
      weeks: [{ people: [{ id: "dev", recordedCapacity: 40, capacityState: "recorded_positive", remainingHours: 38 }] }],
    },
    error: "",
    ready: true,
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (id = "dev") => act(async () => root.render(<PersonScreen id={id} />));
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) =>
  act(async () => {
    const button = byId(id);
    if (!button) throw new Error(`No "${id}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const contacts = () => ["message", "audio", "video"].filter((what) => byId(`person-${what}`));
const says = (label: string) =>
  [...host.querySelectorAll("[aria-label]")].some((one) => one.getAttribute("aria-label") === label);

describe("another person", () => {
  it("has Message, Call and Video with this person, for every role that may write", async () => {
    for (const role of ["founder", "ceo", "admin", "head", "manager", "finance", "member"]) {
      env.w = workspace(role);
      await show();
      expect(contacts()).toEqual(["message", "audio", "video"]);
    }
    expect(says("Message Dev Kulkarni")).toBe(true);
    expect(says("Video call with Dev Kulkarni")).toBe(true);
    await press("person-message");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "chat", company: "c" } });
  });

  it("says when the person was last here, but not for yourself", async () => {
    env.there = { status: "offline", lastSeenAt: new Date("2026-12-23T10:00:00").toISOString() };
    await show();
    expect(byId("person-last-seen")?.textContent).toBe("Last seen yesterday at 10:00 am");
    await show("me");
    expect(byId("person-last-seen")).toBeNull();
  });

  it("shows the facts that are known, and no line for the others", async () => {
    await show();
    for (const fact of [
      "Email, dev@schach.demo", "This week, 38 of 40 hours planned", "Role, Member", "Department, Finance",
      "Reports to, Rohan Mehta", "Hours a week, 40", "Employee ID, E-7",
    ])
      expect(says(fact)).toBe(true);
    env.hours = { data: null, error: "Failed", ready: false };
    env.w = workspace();
    env.w.work.people[1] = person("dev", "Dev Kulkarni", { departmentId: "" });
    await show();
    expect(host.textContent).not.toMatch(/This week|Department|Reports to|Employee ID/);
  });

  it("opens an open task, and shows the first ten of many", async () => {
    await show();
    expect(host.textContent).toContain("Dev owns this task");
    await press("person-task");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "1", company: "c" } });
    env.w = workspace();
    env.w.work.tasks = Array.from({ length: 12 }, (_, at) => task(String(at)));
    await show();
    expect(host.querySelectorAll('[data-testid="person-task"]')).toHaveLength(10);
    expect(says("Show all 12 open tasks")).toBe(true);
    env.w = workspace();
    env.w.work.tasks = [];
    await show();
    expect(host.textContent).toContain("No open tasks that you can see.");
  });
});

describe("no calls", () => {
  it("for yourself", async () => {
    await show("me");
    expect(host.textContent).toContain("Rohan Mehta (you)");
    expect(contacts()).toEqual([]);
  });

  it("for an inactive person, who has a status word", async () => {
    env.w.work.people[1].active = false;
    await show();
    expect(contacts()).toEqual([]);
    expect(host.textContent).toContain("Inactive");
    expect(byId("person-leaves")).toBeNull();
    // A leader brings the person back here
    expect(byId("person-access")).toBeTruthy();
  });
});

it("says that this person cannot be seen, and goes back to People", async () => {
  await show("somebody");
  expect(host.textContent).toContain("You cannot see this person");
  const button = [...host.querySelectorAll<HTMLElement>("[aria-label]")].find(
    (one) => one.getAttribute("aria-label") === "Back to People",
  );
  await act(async () => button!.click());
  expect(env.dismissTo).toHaveBeenCalledWith({ pathname: "/people", params: { company: "c" } });
});

it("waits for the data before it says that", async () => {
  env.w.work = null;
  await show();
  expect(host.textContent).not.toContain("You cannot see this person");
  expect(says("Loading the person")).toBe(true);
});

describe("a leader", () => {
  it("opens Change access, which has the password link, and Person leaves", async () => {
    await show();
    await press("person-access");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/people/access/[id]", params: { id: "dev", company: "c" } });
    expect(host.textContent).toContain("password link");
    await press("person-leaves");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/people/departure/[id]", params: { id: "dev", company: "c" } });
  });

  it("does not see Person leaves where the server refuses it", async () => {
    env.w = workspace("admin");
    env.w.work.people[1].role = "admin"; // the same level
    await show();
    expect(byId("person-access")).toBeTruthy();
    expect(byId("person-leaves")).toBeNull();
    env.w.session = { user: { id: "me", isPlatformAdmin: true }, companies: [] };
    env.w = { ...env.w };
    await show();
    expect(byId("person-leaves")?.textContent).toContain("Close the account");
  });

  it("is needed: a member sees no such row", async () => {
    env.w = workspace("member");
    await show();
    for (const row of ["person-access", "person-leaves"]) expect(byId(row)).toBeNull();
  });
});
