// @vitest-environment happy-dom
// C-KPI-06: only leaders see the reports of people who left; Pause and Delete work there.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { LeftPeopleReports } from "./LeftPeopleReports";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), say: vi.fn() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return { icons: new Proxy({}, { get: (_target, name) => (made[String(name)] ??= () => createElement("i")) }) };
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
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

let orphans: any[];
let lost: boolean;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  vi.resetAllMocks();
  clearAllBusinessAttempts();
  orphans = [
    { id: "rd_1", ownerId: "sana", version: 4, state: "active" },
    { id: "rd_2", ownerId: "unknown", version: 1, state: "paused" },
  ];
  lost = false;
  env.request.mockImplementation(async (_path: string, method = "GET") => {
    if (method === "GET") return { orphans };
    if (lost) throw new Error("Lost answer");
    return {};
  });
  env.w = {
    company: "co",
    session: { user: { id: "me" } },
    foreground: true,
    work: {
      readBasis: "basis",
      me: { id: "me", role: "admin" },
      people: [{ id: "sana", name: "Sana Shaikh", active: false }],
      company: { id: "co", timezone: "Asia/Kolkata" },
    },
    refresh: vi.fn().mockResolvedValue(undefined),
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () =>
  act(async () => {
    root.render(<LeftPeopleReports />);
    await vi.advanceTimersByTimeAsync(0);
  });
const press = (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll<HTMLElement>("[aria-label]")]
      .filter((one) => one.getAttribute("aria-label") === label)
      .at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const openRow = (at: number) =>
  act(async () => {
    host.querySelectorAll<HTMLElement>('[data-testid="left-report-row"]')[at].click();
    await vi.advanceTimersByTimeAsync(500);
  });
const patches = () => env.request.mock.calls.filter(([, method]) => method === "PATCH");

it.each(["head", "member", "finance", "viewer"])("shows a %s nothing, and asks the server nothing", async (role) => {
  env.w.work.me.role = role;
  await show();
  expect(host.textContent).toBe("");
  expect(env.request).not.toHaveBeenCalled();
});

it.each(["founder", "ceo", "admin"])("shows a %s the owners, without any ID", async (role) => {
  env.w.work.me.role = role;
  await show();
  expect(host.textContent).toContain("Reports of people who left");
  expect(host.textContent).toContain("Sana Shaikh");
  expect(host.textContent).toContain("A person who left");
  expect(host.textContent).not.toContain("rd_");
});

it("pauses and deletes after a question", async () => {
  await show();
  await openRow(0);
  await press("Pause");
  expect(patches()).toHaveLength(0);
  await press("Pause report");
  expect(patches()[0]).toEqual([
    "/companies/co/reports/definitions/rd_1/orphan-state",
    "PATCH",
    { expectedVersion: 4, state: "paused", retryKey: expect.any(String) },
  ]);
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "done", title: "Report paused" }));

  await openRow(1);
  expect(host.querySelector('[data-testid="left-report-pause"]')).toBeNull(); // it is paused already
  await press("Delete");
  await press("Delete report");
  expect(patches()[1][2]).toMatchObject({ expectedVersion: 1, state: "deleted" });
});

it("sends the same again after a lost answer", async () => {
  lost = true;
  await show();
  await openRow(0);
  await press("Delete");
  await press("Delete report");
  expect(host.textContent).toContain("We do not know yet if it worked.");
  lost = false;
  orphans[0].version = 9;
  await press("Delete report");
  expect(patches()).toHaveLength(2);
  expect(patches()[1][2]).toEqual(patches()[0][2]);
});

it("says that there are none", async () => {
  orphans = [];
  await show();
  expect(host.textContent).toContain("There are none.");
});
