// @vitest-environment happy-dom
// C-REQ-04: the server answers with an error. The page says it, typed words stay, and Try again works.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { keptForms } from "../shell/keepForm";
import { RequestsScreen } from "./RequestsScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  request: vi.fn(),
  client: { endpoint: "https://fixture.test", generation: 1, request: (..._all: unknown[]): unknown => undefined },
}));
vi.mock("expo-router", () => ({ router: { push: () => {} } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ floating, children }: any) => createElement("main", {}, children, floating),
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
    RefreshControl: ({ children }: any) => createElement("div", {}, children),
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const open = {
  id: "r1", title: "Frame for hall 2", requestedByName: "Meera Iyer", fromDepartmentName: "Engineering",
  departmentId: "mfg", departmentName: "Manufacturing", details: "", neededBy: "", state: "open", version: 3,
  assigneeName: "", taskId: "", taskStatus: "", committedStart: "", committedDue: "", commitNote: "", declineReason: "",
  canTriage: true, laterThanNeeded: false,
};
const works = async () => ({ incoming: [structuredClone(open)], mine: [], pipelines: { mfg: [] } });
const fails = (status: number, code: string, words = "The server said no.") => async () => {
  throw new NativeApiError(status, code, words);
};
let read: () => Promise<unknown>;
let send: () => Promise<unknown>;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  keptForms.clear();
  env.client.request = env.request;
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, session: { user: { id: "me" } },
    work: { company: { id: "c", timezone: "Asia/Kolkata" }, me: { id: "me", role: "head", departmentId: "mfg" } },
  };
  read = works;
  send = async () => ({ ok: true });
  env.request.mockImplementation((_path: string, method?: string) => (method === "POST" ? send() : read()));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = () => settle(() => root.render(<RequestsScreen onAsk={() => {}} timeline={() => null} />));
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const field = () => all("Tell Meera why").at(-1) as HTMLTextAreaElement;
const write = (words: string) =>
  settle(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field()), "value")!.set!.call(field(), words);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });

it("says that the list did not load, and Try again loads it", async () => {
  read = fails(500, "internal");
  await show();
  expect(host.textContent).toContain("We could not load the requests");
  expect(all("Ask a team")).toHaveLength(0);
  read = works;
  await press("Try again");
  expect(host.textContent).not.toContain("We could not load the requests");
  expect(host.textContent).toContain("Frame for hall 2");
});

it("keeps the typed reason when the server fails, and sends it with the next tap", async () => {
  send = fails(500, "internal");
  await show();
  await press("Decline, Frame for hall 2");
  await write("No free machine.");
  await press("Decline request");
  expect(host.textContent).toContain("Request not declined. The server said no.");
  expect(field().value).toBe("No free machine.");
  // Also after the sheet was closed
  await press("Go back");
  await press("Decline, Frame for hall 2");
  expect(host.textContent).not.toContain("Request not declined");
  expect(field().value).toBe("No free machine.");
  send = async () => ({ ok: true });
  await press("Decline request");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "Request declined" }));
});

it("says that there is no internet when no answer came", async () => {
  send = fails(0, "network", "Network request failed");
  await show();
  await press("Decline, Frame for hall 2");
  await write("No free machine.");
  await press("Decline request");
  expect(host.textContent).toContain("No internet. Try again when you are online.");
});

it("shows nothing of the requests when the access is gone", async () => {
  await show();
  await press("Decline, Frame for hall 2");
  await write("No free machine.");
  send = fails(404, "not_found");
  read = fails(404, "not_found");
  await press("Decline request");
  expect(env.say).toHaveBeenCalledWith({ kind: "failed", title: "This request is not available any more" });
  expect(host.textContent).toContain("You cannot open Team requests");
  expect(host.textContent).not.toContain("Frame for hall 2");
  expect(all("Ask a team")).toHaveLength(0);
});
