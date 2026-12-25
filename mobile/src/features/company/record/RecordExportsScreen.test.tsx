// @vitest-environment happy-dom
// M11-T07.2 and .3: only the buttons that the server allows, a missing purpose in red, and a question before each decision.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RecordExportsScreen } from "./RecordExportsScreen";

const env = vi.hoisted(() => ({ w: {} as any, rows: [] as any[], request: vi.fn(), say: vi.fn() }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request, requestAuditCsv: vi.fn() } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key1" }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null, retry: async () => {} }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ title, strip, children }: any) =>
    createElement("main", {}, createElement("h1", {}, title), children, createElement("footer", {}, strip)),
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
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const request = (more: object) => ({
  id: "x", state: "pending", purpose: "Yearly audit", from: "2026-12-17T00:00:00Z", to: "2026-12-25T00:00:00Z",
  actionPrefix: "", requestedBy: "me", requestedAt: "2026-12-24T10:00:00Z", decideBy: "2026-12-27T10:00:00Z",
  decidedBy: "", decidedAt: null, expiresAt: null, downloads: 0, maxDownloads: 3, canDecide: false, canCancel: false,
  canDownload: false, ...more,
});
let root: Root;
let host: HTMLElement;
const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const open = () => settle(() => root.render(<RecordExportsScreen />));
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => settle(() => find(id)!.click());
const shown = () =>
  ["record-approve", "record-reject", "record-cancel", "record-share"].filter((id) => !!find(id));
const writes = () => env.request.mock.calls.filter(([, method]) => method);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.rows = [];
  env.request.mockReset().mockImplementation(async (_path: string, method?: string) => (method ? {} : { exports: env.rows }));
  env.w = {
    company: "c", foreground: true,
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" }, me: { id: "me", role: "founder" },
      people: [{ id: "me", name: "Aarav Sharma" }],
    },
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

it.each([
  ["the own request", { canCancel: true }, ["record-cancel"], "Waiting"],
  ["the request of another person", { canDecide: true }, ["record-approve", "record-reject"], "Waiting"],
  ["an approved file", { state: "approved", canDownload: true, downloads: 1 }, ["record-share"], "1 of 3 downloads used"],
  ["an expired one", { state: "expired" }, [], "Expired"],
])("shows only the allowed buttons: %s", async (_which, more, buttons, words) => {
  env.rows = [request(more)];
  await open();
  expect(shown()).toEqual(buttons);
  expect(find("record-request")?.textContent).toContain(words);
  expect(find("record-request")?.textContent).toContain("Asked by Aarav Sharma");
  // The last day, not the moment after it
  expect(find("record-request")?.textContent).toMatch(/17 Dec 2026 to .*24 Dec 2026/);
});

it("says when a day of the file starts, without codes", async () => {
  await open();
  expect(host.textContent).toContain("A day in the file starts at 5:30 am.");
  expect(host.textContent).not.toMatch(/UTC|connect_/);
});

it("needs a purpose before it asks", async () => {
  await open();
  expect(host.textContent).toContain("No requests yet");
  expect(host.textContent).not.toContain("Write what you need the file for.");
  await press("record-ask");
  expect(host.textContent).toContain("Write what you need the file for.");
  expect(writes()).toEqual([]);
});

it("asks once more before it approves", async () => {
  env.rows = [request({ canDecide: true })];
  await open();
  await press("record-approve");
  expect(writes()).toEqual([]);
  expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Approve this request?");
  await settle(() => host.querySelector<HTMLElement>('[role="dialog"] [aria-label="Approve"]')!.click());
  expect(writes()).toEqual([["/companies/c/connect/v2/policy/audit-exports/x/approve", "POST", {}]]);
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Request approved" });
});

it("opens nothing for a Member", async () => {
  env.w.work.me.role = "member";
  await open();
  expect(host.textContent).toContain("You cannot open the activity record");
  expect(env.request).not.toHaveBeenCalled();
  expect(find("record-ask")).toBeNull();
});
