// @vitest-environment happy-dom
// C-KNOW-05: the server answers with an error, then Try again works. With the real reading hook.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { KnowledgeListScreen } from "./KnowledgeListScreen";

const env = vi.hoisted(() => ({ w: {} as any, say: vi.fn(), request: vi.fn(), focused: true }));
vi.mock("expo-router", () => ({ router: { push: vi.fn() }, useIsFocused: () => env.focused }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "uuid" }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://s.example", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../shareDocument", () => ({ shareDocument: vi.fn() }));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./GuideFormScreen", () => ({ GuideFormScreen: () => null }));
vi.mock("./GuideAnswerScreen", () => ({ GuideAnswerScreen: () => null }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ actions = [], children }: any) =>
    createElement(
      "main",
      {},
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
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
    Modal: () => null,
    RefreshControl: ({ onRefresh, children }: any) =>
      createElement("div", {}, createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }), children),
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const guide = (id: string, title: string) => ({
  id, title, body: "1. Look.", pilot: "all", state: "published", updatedAt: "2026-12-12T06:00:00Z", version: 1,
});
const guides = { articles: [guide("k1", "Formwork check"), guide("k2", "First day")], hasMore: false, cursor: "" };
const FAILED = "We could not load the guides";

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.focused = true;
  env.request.mockReset().mockResolvedValue(guides);
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    work: { readBasis: "one", me: { id: "me", role: "member" }, company: { id: "c", timezone: "Asia/Kolkata" }, people: [] },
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

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const show = async () => {
  await act(async () => root.render(<KnowledgeListScreen />));
  await wait(0);
};
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label).at(-1);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });

it("says that the guides did not load, keeps the typed words, and shows the list after Try again", async () => {
  env.request.mockRejectedValue(new NativeApiError(503, "busy", "Busy"));
  await show();
  expect(host.textContent).toContain(FAILED);
  await press("Search guides");
  const field = () => find("Search guides") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), "formwork");
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Try again");
  expect(host.textContent).toContain(FAILED);
  expect(field().value).toBe("formwork");

  env.request.mockResolvedValue(guides);
  await press("Try again");
  expect(host.textContent).not.toContain(FAILED);
  expect(field().value).toBe("formwork");
  expect(host.textContent).toContain("Formwork check");
  expect(host.textContent).not.toContain("First day");
});

it("keeps the list when a later reading fails, and tells it only after a pull", async () => {
  await show();
  env.request.mockRejectedValue(new NativeApiError(0, "network", "No answer"));
  await wait(15000);
  expect(env.request).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("Formwork check");
  expect(env.say).not.toHaveBeenCalled();
  await press("Pull to refresh");
  expect(host.textContent).toContain("Formwork check");
  expect(env.say).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "failed", title: "Guides not updated", action: expect.objectContaining({ label: "Try again" }) }),
  );
});

it("shows nothing any more when the server refuses", async () => {
  await show();
  env.request.mockRejectedValue(new NativeApiError(403, "denied", "No access"));
  await wait(15000);
  expect(host.textContent).toContain("You cannot open the guides");
  expect(host.textContent).not.toContain("Formwork check");
  env.request.mockRejectedValue(new NativeApiError(503, "busy", "Busy"));
  await wait(15000);
  expect(host.textContent).not.toContain("Formwork check");
});

it("does not read in the background, and reads at once when the page is open again", async () => {
  await show();
  env.focused = false;
  await show();
  await wait(60000);
  expect(env.request).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("Formwork check");
  env.focused = true;
  await show();
  expect(env.request).toHaveBeenCalledTimes(2);
});
