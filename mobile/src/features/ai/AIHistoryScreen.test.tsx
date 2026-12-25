// @vitest-environment happy-dom
// C-AI-03: the history is empty, failed, or the access is lost. Also: an answer opens, deleting asks first, and a
// request for AI help opens its page.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { AIHistoryScreen } from "./AIHistoryScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  reads: {} as Record<string, object>,
  request: vi.fn(),
  push: vi.fn(),
  retry: vi.fn(),
  say: vi.fn(),
  fontScale: 1,
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  client: { endpoint: "https://work.example.test", generation: 1, request: env.request },
}));
vi.mock("../../execution", () => ({ useExecutionRead: (path: string) => env.reads[path.split("?")[0]] }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
// The frame has its own tests (C-SHELL-01)
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, actions = [], floating, children }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, title),
      createElement("p", {}, subtitle),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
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
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    RefreshControl: ({ children }: any) => createElement("div", {}, children),
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: env.fontScale }),
  };
});

const QUESTIONS = "/chat/history";
const JOBS = "/intelligence/jobs";
const answer = (data: unknown) => ({ data, denied: false, loading: false, retry: env.retry });
const problem = (denied = false) => ({ error: "Server words", denied, loading: false, retry: env.retry });
const late = {
  id: "q_1",
  question: "What is late?",
  answer: "There is 1 overdue task.",
  askedAt: "2026-12-24T03:42:00Z",
  expiresAt: "2027-01-23T03:42:00Z",
};
const summary = { jobId: "j_1", operation: "summary", state: "retry_wait", expiresAt: "2026-12-26T08:00:00Z" };

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.request.mockReset().mockResolvedValue({});
  env.fontScale = 1;
  env.w = { company: "c_1", foreground: true, work: { company: { id: "c_1", timezone: "Asia/Kolkata" } } };
  env.reads = {
    [QUESTIONS]: answer({ entries: [late], keptDays: 30 }),
    [JOBS]: answer({ jobs: [summary] }),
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

const show = () => act(async () => root.render(<AIHistoryScreen />));
const press = (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll<HTMLElement>('button, [role="button"]')]
      .filter((one) => (one.getAttribute("aria-label") ?? one.textContent) === label)
      .at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500); // two taps close together are one double tap
  });
const openQuestion = () =>
  act(async () => {
    host.querySelector<HTMLElement>('[data-testid="ai-history-question"]')!.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const dialogs = () => host.querySelectorAll('[role="dialog"]').length;

it("shows the questions first and then the requests, with a word for the state", async () => {
  await show();
  expect(host.textContent).toContain("Only you can see this");
  expect(host.textContent).toContain("What is late?");
  expect(host.textContent).toContain("Today, 9:12 am");
  await press("Summary, Trying again soon, Deleted on 26 Dec 2026");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/intelligence/[id]", params: { company: "c_1", id: "j_1" } });
  await press("Ask AI");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/ai-chat", params: { company: "c_1" } });
});

it("opens a question with its answer and deletes it only after a second question", async () => {
  await show();
  expect(host.textContent).not.toContain("There is 1 overdue task.");
  await openQuestion();
  expect(host.textContent).toContain("There is 1 overdue task.");
  expect(host.textContent).toContain("23 Jan 2027");
  await press("Delete this question");
  expect(host.textContent).toContain("You cannot undo this.");
  expect(env.request).not.toHaveBeenCalled();
  await press("Delete question");
  expect(env.request).toHaveBeenCalledWith("/companies/c_1/chat/history/q_1", "DELETE");
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Question deleted" });
  expect(dialogs()).toBe(0);
  expect(host.querySelector('[data-testid="ai-history-question"]')).toBeNull();
});

it("keeps the question open when deleting fails", async () => {
  env.request.mockRejectedValue(new NativeApiError(500, "internal", "Try later."));
  await show();
  await openQuestion();
  await press("Delete this question");
  await press("Delete question");
  expect(host.textContent).toContain("It was not deleted. Try later.");
  expect(env.say).not.toHaveBeenCalled();
});

it("deletes all questions", async () => {
  await show();
  await press("Delete all questions");
  await press("Delete all");
  expect(env.request).toHaveBeenCalledWith("/companies/c_1/chat/history", "DELETE");
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Questions deleted" });
});

it("offers Ask AI when nothing is there", async () => {
  env.reads = { [QUESTIONS]: answer({ entries: [], keptDays: 30 }), [JOBS]: answer({ jobs: [] }) };
  await show();
  expect(host.textContent).toContain("No AI requests yet");
  expect(host.textContent).toContain("30 days");
  await press("Ask AI");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/ai-chat", params: { company: "c_1" } });
});

it("offers a new try when nothing loaded", async () => {
  env.reads = { [QUESTIONS]: problem(), [JOBS]: problem() };
  await show();
  expect(host.textContent).toContain("Your history did not load");
  await press("Try again");
  expect(env.retry).toHaveBeenCalledTimes(2);
});

it("shows no old entry after the access is lost, also not in an open sheet", async () => {
  await show();
  await openQuestion();
  env.w = { ...env.w, foreground: false };
  await show();
  expect(dialogs()).toBe(0);
  env.w = { ...env.w, foreground: true };
  env.reads = { [QUESTIONS]: problem(true), [JOBS]: problem(true) };
  await show();
  expect(host.textContent).toContain("This is not available any more.");
  expect(host.textContent).not.toContain("What is late?");
  expect(host.textContent).not.toContain("There is 1 overdue task.");
  expect(host.textContent).not.toContain("Summary");
});

it("gives long words room at 200% text", async () => {
  env.fontScale = 2;
  await show();
  await openQuestion();
  for (const element of host.querySelectorAll<HTMLElement>("*")) {
    const hasWords = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());
    if (hasWords) expect(element.style.height).toBe("");
  }
});
