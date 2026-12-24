// @vitest-environment happy-dom
// C-NOTIF-04: the strip says what is missing, leaving asks first, and all states.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultAttentionPreference } from "../../../../../shared/attention/types";
import { QuietHoursScreen, waitWords } from "./QuietHoursScreen";
import { quietDraft } from "./useQuietHours";

const env = vi.hoisted(() => ({
  strip: null as { state: string } | null,
  w: {
    company: "a",
    policyEpoch: 1,
    session: { user: { id: "u" }, companies: [{ id: "a", name: "Acme" }] },
    work: {
      people: [
        { id: "u", name: "Uma", role: "member", active: true },
        { id: "b", name: "Bala", role: "manager", active: true },
        { id: "c", name: "Chitra", role: "member", active: false },
      ],
    },
  },
  page: {
    status: "ready", readAgain: vi.fn(), zone: "Asia/Kolkata", draft: null as unknown, set: vi.fn(), discard: vi.fn(),
    dirty: false, behind: false, noPhone: false, busy: false, save: vi.fn(async () => true),
  },
  leave: vi.fn(),
  say: vi.fn(),
}));
vi.mock("./useQuietHours", async (original) => ({
  ...(await original<typeof import("./useQuietHours")>()),
  useQuietHours: () => env.page,
}));
vi.mock("../../../client", () => ({ client: {} }));
vi.mock("../../../notifications", () => ({}));
vi.mock("../../milestones/useLeaveQuestion", () => ({
  useLeaveQuestion: (typed: boolean, discard: () => void) => {
    env.leave(typed, discard);
    return { freePage: () => {}, question: null };
  },
}));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: async () => {} }),
  openNetworkSettings: async () => {},
}));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, subtitle, children, strip }: { title: string; subtitle: string; children: ReactNode; strip?: ReactNode }) =>
    createElement("main", {}, createElement("h1", {}, title), createElement("p", {}, subtitle), children, strip),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible = true, children }: { visible?: boolean; children?: ReactNode }) => (visible ? children : null),
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
      announceForAccessibilityWithOptions: () => {},
    },
    Keyboard: { isVisible: () => false, addListener: () => ({ remove() {} }), dismiss() {} },
  };
});

let root: Root;
let host: HTMLElement;
const clean = quietDraft(defaultAttentionPreference());
const show = () => act(async () => root.render(<QuietHoursScreen />));
const press = (element: Element | null | undefined) =>
  act(async () => {
    if (!element) throw new Error(`Nothing to press in ${host.innerHTML}`);
    (element as HTMLElement).click();
  });
const save = () => press(host.querySelector('[data-testid="quiet-save"]'));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.strip = null;
  Object.assign(env.page, { status: "ready", draft: clean, dirty: false, behind: false, noPhone: false, busy: false });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("shows three switches, and nothing to save yet", async () => {
  await show();
  expect(host.textContent).toContain("Times of Acme (Asia/Kolkata)");
  expect(host.querySelectorAll('[role="switch"][aria-checked="false"]')).toHaveLength(3);
  expect(host.textContent).toContain("Nothing changed");
  await save();
  expect(env.page.save).not.toHaveBeenCalled();
});

it("says in the strip what is missing, and shows it at the field after Save", async () => {
  Object.assign(env.page, { draft: { ...clean, working: true }, dirty: true });
  await show();
  expect(host.textContent).toContain("One day is missing");
  expect(host.textContent).not.toContain("Choose at least one working day.");
  await save();
  expect(env.page.save).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title: "One day is missing" }));
  expect(host.textContent).toContain("Choose at least one working day.");
  await press([...host.querySelectorAll('[aria-label="Monday"]')][0]);
  expect(env.page.set).toHaveBeenCalledWith({ days: [1] });
});

it("saves, and asks before changes are lost", async () => {
  Object.assign(env.page, { draft: { ...clean, quiet: true }, dirty: true });
  await show();
  expect(host.textContent).toContain("10:00 pm");
  expect(host.textContent).toContain("7:00 am");
  expect(env.leave).toHaveBeenLastCalledWith(true, env.page.discard);
  await save();
  expect(env.page.save).toHaveBeenCalledOnce();
});

it("does not send without internet, and keeps the values", async () => {
  Object.assign(env.page, { draft: { ...clean, quiet: true }, dirty: true });
  env.strip = { state: "off" };
  await show();
  expect(host.textContent).toContain("Saving needs internet");
  await save();
  expect(env.page.save).not.toHaveBeenCalled();
  expect(env.say.mock.calls[0][0]).toMatchObject({ kind: "failed", title: "No internet" });
  expect(host.textContent).toContain("10:00 pm");
});

it("asks for the person who is told", async () => {
  env.page.draft = { ...clean, escalate: true, after: 95 };
  await show();
  expect(host.textContent).toContain("95 minutes");
  expect(host.textContent).toContain("The person is missing");
});

it("says that this phone still has another time", async () => {
  env.page.behind = true;
  await show();
  expect(host.textContent).toContain("different quiet times");
  await save();
  expect(env.page.save).toHaveBeenCalledOnce();
});

it("shows loading, failed and no internet", async () => {
  Object.assign(env.page, { status: "loading", draft: null });
  await show();
  expect(host.textContent).toContain("Loading your times");
  env.page.status = "failed";
  await show();
  expect(host.textContent).toContain("Your times did not load");
  env.strip = { state: "off" };
  await show();
  expect(host.textContent).toContain("Quiet hours need internet");
});

it("writes a waiting time in words", () => {
  expect([60, 240, 1440, 4320, 95].map(waitWords)).toEqual(["1 hour", "4 hours", "1 day", "3 days", "95 minutes"]);
});
