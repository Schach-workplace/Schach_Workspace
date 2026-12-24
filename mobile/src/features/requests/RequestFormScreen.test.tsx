// @vitest-environment happy-dom
// M11-T25.4: what is missing, the project only when somebody chose one, one request for a lost answer, and leaving.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { keptForms } from "../shell/keepForm";
import { RequestFormScreen } from "./RequestFormScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  request: vi.fn(),
  strip: null as { state: string } | null,
  keys: 0,
  client: { endpoint: "https://fixture.test", generation: 1, request: (..._all: unknown[]): unknown => undefined },
  router: { back: vi.fn(), canGoBack: vi.fn(() => true), replace: vi.fn(), push: vi.fn() },
  held: false,
  leave: (_options: { repeat: () => void }) => {},
  free: vi.fn(),
}));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean, callback: typeof env.leave) => {
    env.held = held;
    env.leave = callback;
    return env.free;
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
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
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ strip, onBack, children }: any) =>
    createElement("main", {}, createElement("button", { "aria-label": "Back", onClick: onBack }), children, strip),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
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

let departments: { id: string; name: string }[];
let send: () => Promise<unknown>;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  keptForms.clear();
  env.router.canGoBack.mockReturnValue(true);
  env.keys = 0;
  env.strip = null;
  env.client.request = env.request;
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, session: { user: { id: "me" } },
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" },
      me: { id: "me", role: "member", departmentId: "eng" },
      projects: [{ id: "p1", name: "Phoenix Tower" }],
    },
  };
  departments = [{ id: "eng", name: "Engineering" }, { id: "mfg", name: "Manufacturing" }];
  send = async () => ({ id: "r1" });
  env.request.mockImplementation((_path: string, method?: string) =>
    method === "POST" ? send() : Promise.resolve({ incoming: [], mine: [], pipelines: {}, departments }),
  );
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
const show = () => settle(() => root.render(<RequestFormScreen />));
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const field = (label: string) => all(label).at(-1) as HTMLInputElement;
const write = (label: string, words: string) =>
  settle(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field(label)), "value")!.set!.call(field(label), words);
    field(label).dispatchEvent(new Event("input", { bubbles: true }));
  });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([path, , body]) => [path, body]);
async function fill() {
  await show();
  await press("Which team");
  await press("Manufacturing");
  await write("What do you need?", " Panels ");
}

it("says what is missing and sends nothing", async () => {
  await show();
  expect(host.textContent).toContain("2 things are missing");
  await press("Send request");
  expect(posts()).toEqual([]);
  expect(env.say).toHaveBeenCalledWith({
    kind: "missing", title: "2 things are missing", detail: "Choose which team you ask.",
  });
  expect(host.textContent).toContain("Write what you need.");
  // Nobody asks the own team
  await press("Which team");
  expect(all("Engineering")).toHaveLength(0);
});

it("sends without a project field when nobody chose one, then goes back to the list", async () => {
  await fill();
  await press("Send request");
  expect(posts()).toEqual([
    ["/companies/c/work-requests", {
      retryKey: "key-1", departmentId: "mfg", title: "Panels", details: "", neededBy: "",
    }],
  ]);
  expect(env.say).toHaveBeenCalledWith({
    kind: "done", title: "Request sent", detail: "Manufacturing can see it now.",
  });
  expect(env.free).toHaveBeenCalledOnce();
  expect(env.router.back).toHaveBeenCalledOnce();
  expect(keptForms.unsaved).toBe(false);
});

it("sends the project, the day and the details that the person chose", async () => {
  await fill();
  await write("Details", "Twelve of them.");
  await press("Tomorrow");
  await press("Project");
  await press("Phoenix Tower");
  await press("Send request");
  expect(posts()[0][1]).toMatchObject({ projectId: "p1", neededBy: "2026-12-25", details: "Twelve of them." });
});

it("keeps the text after a failure, and makes only one request of the same values", async () => {
  await fill();
  send = async () => {
    throw new NativeApiError(0, "network", "Network request failed");
  };
  env.strip = { state: "off" };
  await show();
  await press("Send request");
  expect(env.say).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "failed", title: "No internet", action: expect.objectContaining({ label: "Try again" }) }),
  );
  expect(field("What do you need?").value).toBe(" Panels ");
  await press("Send request");
  await write("What do you need?", "More panels");
  send = async () => ({ id: "r1" });
  await settle(() => env.say.mock.lastCall![0].action.onPress());
  // The same key for the same values, a new one for other values
  expect(posts().map(([, body]) => [body.retryKey, body.title])).toEqual([
    ["key-1", "Panels"], ["key-1", "Panels"], ["key-2", "More panels"],
  ]);
  expect(env.router.back).toHaveBeenCalledOnce();
});

it("asks before a changed form closes, and forgets it then", async () => {
  await show();
  expect(env.held).toBe(false);
  await write("What do you need?", "Panels");
  expect(env.held).toBe(true);
  const repeat = vi.fn();
  await settle(() => env.leave({ repeat }));
  expect(host.textContent).toContain("Leave this form?");
  await press("Keep writing");
  expect(repeat).not.toHaveBeenCalled();
  await settle(() => env.leave({ repeat }));
  await press("Leave");
  expect(repeat).toHaveBeenCalledOnce();
  expect(keptForms.unsaved).toBe(false);
});

it("opens the list when there is no page before", async () => {
  env.router.canGoBack.mockReturnValue(false);
  await show();
  await press("Back");
  expect(env.router.replace).toHaveBeenCalledWith({ pathname: "/team-requests", params: { company: "c", view: "from" } });
});

it("has a text for a Viewer, for a company with one team, and for an error", async () => {
  env.w = { ...env.w, work: { ...env.w.work, me: { id: "me", role: "viewer" } } };
  await show();
  expect(host.textContent).toContain("You cannot ask for work");
  expect(all("Send request")).toHaveLength(0);

  departments = [{ id: "eng", name: "Engineering" }];
  env.w = { ...env.w, policyEpoch: 2, work: { ...env.w.work, me: { id: "me", role: "member", departmentId: "eng" } } };
  await show();
  expect(host.textContent).toContain("There is no other team yet");

  env.request.mockRejectedValueOnce(new NativeApiError(500, "internal", "Broken"));
  env.w = { ...env.w, policyEpoch: 3 };
  await show();
  expect(host.textContent).toContain("We could not load the teams");
  departments = [{ id: "mfg", name: "Manufacturing" }];
  await press("Try again");
  expect(all("Send request")).toHaveLength(1);
});
