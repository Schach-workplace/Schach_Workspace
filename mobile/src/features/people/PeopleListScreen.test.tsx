// @vitest-environment happy-dom
// M11-T09.2 and .3: rows, states and the two menus of People. The rules of the list are in usePeopleList.test.ts.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PeopleListScreen } from "./PeopleListScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  read: {} as any,
  say: vi.fn(),
  push: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../../client", () => ({ client: { generation: 1 } }));
vi.mock("../../execution", () => ({ useExecutionRead: () => env.read }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ subtitle, actions = [], floating, children }: any) =>
    createElement(
      "main",
      {},
      createElement("h2", {}, subtitle),
      actions.map((one: any) =>
        createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress }),
      ),
      children,
      floating,
    ),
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
    RefreshControl: ({ onRefresh, children }: any) =>
      createElement("div", {}, createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }), children),
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const person = (id: string, name: string, more = {}) => ({
  id, name, email: `${id}@schach.demo`, employeeId: "", role: "member", title: "Engineer",
  departmentId: "d1", managerId: "", active: true, capacityHours: 40, ...more,
});
const workspace = (role = "founder") => {
  const me = person("me", "Rohan Mehta", { role });
  return {
    company: "c",
    foreground: true,
    error: "",
    session: { user: { id: "me" }, companies: [{ id: "c", name: "Schach Engineers" }] },
    refresh: vi.fn(async () => {}),
    work: {
      me,
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [me, person("dev", "Dev Kulkarni"), person("old", "Vani Shah", { active: false })],
      departments: [{ id: "d1", name: "Operations" }],
      peopleBulkImportEnabled: true,
    } as any,
  };
};
const invited = { id: "i1", email: "new@schach.demo", role: "member", title: "", status: "pending", expiresAt: "" };

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.w = workspace();
  env.read = { data: { invitations: [invited] }, error: "", ready: true, retry: vi.fn() };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () => act(async () => root.render(<PeopleListScreen />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label).at(-1);
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const tap = (what: () => HTMLElement | null | undefined, name: string) =>
  act(async () => {
    const button = what();
    if (!button) throw new Error(`No "${name}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const press = (label: string) => tap(() => find(label), label);
const pressId = (id: string) => tap(() => byId(id), id);
const rows = () =>
  [...host.querySelectorAll('[data-testid="people-row"]')].map((row) => row.getAttribute("aria-label"));

it("speaks each person as one sentence and opens the page", async () => {
  await show();
  expect(rows()).toEqual([
    "Dev Kulkarni, Engineer", "Vani Shah, Engineer, Inactive", "Rohan Mehta (you), Engineer",
    "new@schach.demo, Member, Invited",
  ]);
  expect(host.querySelector("h2")?.textContent).toBe("2 people in Schach Engineers");
  await press("Dev Kulkarni, Engineer");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/people/[id]", params: { id: "dev", company: "c" } });
  await press("new@schach.demo, Member, Invited");
  expect(env.push).toHaveBeenLastCalledWith({ pathname: "/people/invite", params: { id: "i1", company: "c" } });
});

it("filters, shows the filter above the list, and takes it away with one tap", async () => {
  await show();
  await press("Filters");
  await press("Inactive");
  await press("Show people");
  expect(rows()).toEqual(["Vani Shah, Engineer, Inactive"]);
  expect(find("Filters, 1 set")).toBeTruthy();
  await press("Status: Inactive");
  expect(rows()).toHaveLength(4);
});

it("says No person found, and Clear brings everybody back", async () => {
  env.w.work.departments.push({ id: "d2", name: "Finance" });
  await show();
  await press("Filters");
  await press("Finance");
  await press("Show people");
  expect(host.textContent).toContain("No person found");
  await press("Clear");
  expect(rows()).toHaveLength(4);
});

it("gives a leader Add with the pages of today", async () => {
  await show();
  await pressId("people-add");
  for (const row of ["people-add-person", "people-invite", "people-import", "people-presets", "people-reviews"])
    expect(byId(row)).toBeTruthy();
  await pressId("people-add-person");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/people/onboard", params: { company: "c" } });
  await pressId("people-add");
  await pressId("people-invite");
  expect(env.push).toHaveBeenLastCalledWith({ pathname: "/people/invite", params: { company: "c" } });
  env.w = workspace();
  env.w.work.peopleBulkImportEnabled = false;
  await show();
  await pressId("people-add");
  expect(byId("people-presets")).toBeTruthy();
  expect(byId("people-import")).toBeNull();
});

it("takes the open sheet Add and the invited people away when the leader role is gone", async () => {
  await show();
  await pressId("people-add");
  expect(byId("people-invite")).toBeTruthy();
  env.w = workspace("member");
  await show();
  await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
  expect(byId("people-invite")).toBeNull();
  expect(byId("people-add")).toBeNull();
  expect(rows()).toHaveLength(3);
});

it("gives a member no Add, and only Departments and Reporting lines", async () => {
  env.w = workspace("member");
  await show();
  expect(byId("people-add")).toBeNull();
  await press("More for people");
  expect(byId("people-departments")).toBeTruthy();
  expect(byId("people-reporting")).toBeTruthy();
  expect(byId("people-chat-rules")).toBeNull();
  await pressId("people-reporting");
  expect(env.push).toHaveBeenCalledWith({
    pathname: "/people/departments",
    params: { company: "c", show: "reporting" },
  });
});

it("opens the page of the chat and recording rules for a leader", async () => {
  await show();
  await press("More for people");
  await pressId("people-chat-rules");
  expect(env.push).toHaveBeenCalledExactlyOnceWith({ pathname: "/company/chat-rules", params: { company: "c" } });
});

it("keeps the people when only the invitations fail", async () => {
  env.read = { data: null, error: "No answer", ready: false, retry: vi.fn() };
  await show();
  expect(rows()).toHaveLength(3);
  expect(host.textContent).toContain("The invited people could not be loaded.");
  await press("Try again");
  expect(env.read.retry).toHaveBeenCalledTimes(1);
});

it("tells a failed refresh and a failed first loading, each with Try again", async () => {
  env.w.refresh.mockRejectedValueOnce(Object.assign(new Error("No answer"), { status: 0 }));
  await show();
  await press("Pull to refresh");
  expect(env.say.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "failed", title: "No internet" });
  env.w = { ...workspace(), work: null, error: "No answer" };
  await show();
  expect(host.textContent).toContain("We could not load the people");
  await press("Try again");
  expect(env.w.refresh).toHaveBeenCalledTimes(1);
});
