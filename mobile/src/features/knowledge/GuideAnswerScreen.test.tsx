// @vitest-environment happy-dom
// M11-T29.4: ask the guides: at most eight published guides, the sources, a question that is not allowed, old sources.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuideAnswerScreen } from "./GuideAnswerScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  list: {} as any,
  answer: {} as any,
  asked: vi.fn(),
  say: vi.fn(),
  open: vi.fn(),
  retry: vi.fn(),
}));
vi.mock("expo-router", () => ({ useIsFocused: () => true }));
vi.mock("../../client", () => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../shareDocument", () => ({ shareDocument: vi.fn() }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string, _enabled: boolean, body: unknown) => {
    if (path !== "/knowledge/answers") return env.list;
    env.asked(body);
    return env.answer;
  },
  useExecutionGuard: () => () => () => true,
}));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ children, strip }: any) => createElement("main", {}, children, createElement("footer", {}, strip)),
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const ready = (data: unknown) => ({ data, ready: true, denied: false, error: undefined, loading: false, retry: env.retry });
const guide = (n: number, more = {}) => ({ id: `k${n}`, title: `Guide ${n}`, state: "published", version: 2, ...more });
const source = { id: "k1", title: "Guide 1", version: 2, excerpt: "Look at the drawing." };

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.w = { company: "c", policyEpoch: 1, session: { user: { id: "me" } }, work: { readBasis: "one" } };
  env.list = ready({ articles: [...Array.from({ length: 9 }, (_, i) => guide(i + 1)), guide(10, { state: "draft" })] });
  env.answer = ready({ answer: "Look at the drawing.", citations: [source], abstained: false });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () => act(async () => root.render(<GuideAnswerScreen onClose={vi.fn()} onOpen={env.open} />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label)).at(-1);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });
async function ask(...titles: string[]) {
  await show();
  await press("Guides to look in");
  for (const title of titles) await press(title);
  await press("Done");
  await act(async () => {
    const input = find("Your question") as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, " What comes first? ");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Ask");
}

it("answers from the chosen guides and opens a source", async () => {
  await ask("Guide 1", "Guide 2");
  expect(env.asked).toHaveBeenLastCalledWith({ articleIds: ["k1", "k2"], question: "What comes first?" });
  expect(host.querySelector('[data-testid="guides-answer-text"]')?.textContent).toBe("Look at the drawing.");
  await press("Source 1, Guide 1");
  expect(env.open).toHaveBeenCalledWith("k1");
});

it("offers only published guides, and asks nothing with none or with nine of them", async () => {
  await show();
  await press("Ask");
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "missing", title: "Guides are missing" }));
  await press("Guides to look in");
  expect(find("Guide 10")).toBeUndefined();
  await press("Done");
  await ask(...Array.from({ length: 9 }, (_, i) => `Guide ${i + 1}`));
  expect(host.textContent).toContain("Choose at most 8 guides. You have 9.");
  expect(env.asked).not.toHaveBeenCalled();
});

it.each([
  ["No matching guidance in the selected sources.", "There is no answer in these guides."],
  [
    "This retrieval cannot make personnel, financial, task approval or goal measurement decisions.",
    "The guides cannot decide about people, money, approvals or goals.",
  ],
])("says in simple words why there is no answer: %s", async (reason, words) => {
  env.answer = ready({ answer: "", citations: [], abstained: true, reason });
  await ask("Guide 1");
  expect(host.textContent).toContain(words);
  expect(host.textContent).not.toContain(reason);
});

it("does not show an answer whose source has changed", async () => {
  env.answer = ready({ answer: "Old words", citations: [{ ...source, version: 1 }], abstained: false });
  await ask("Guide 1");
  expect(host.textContent).not.toContain("Old words");
  await press("Ask again");
  expect(env.retry).toHaveBeenCalled();
});

it("says that there are no guides, and that the answer failed", async () => {
  env.answer = { ...ready(undefined), ready: false, error: "The server is busy." };
  await ask("Guide 1");
  expect(host.textContent).toContain("The server is busy.");
  env.list = ready({ articles: [] });
  await show();
  expect(host.textContent).toContain("No guides yet");
});
