// @vitest-environment happy-dom
// C-CHAT-28 (M7-T19): linked work that this person may not see is only counted.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MessageProvider } from "../../../ui/Message";
import type { Conversation } from "../../shell/workspaceTypes";
import { ChatWorkScreen } from "./ChatWorkScreen";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  push: vi.fn(),
  w: {
    company: "c",
    session: { user: { id: "u" } },
    foreground: true,
    policyEpoch: 1,
    recordEpoch: 1,
    work: {
      me: { id: "u", role: "member" },
      financeScope: "none",
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [{ id: "u", name: "Test Person" }],
      projects: [{ id: "p2", name: "New hall" }],
      tasks: [],
    },
  },
}));
vi.mock("../../../client", () => ({ client: { endpoint: "https://test", generation: 1, request: env.request } }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({}) }));
vi.mock("../../shell/PageFrame", () => ({ isOffline: () => false }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { router: { push: env.push }, useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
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
    Platform: { ...web.Platform, OS: "android" },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: {
      isVisible: () => false,
      metrics: () => undefined,
      dismiss: () => {},
      addListener: () => ({ remove() {} }),
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: () => {},
    },
  };
});

const tab = (id: string, more: object) => ({ id, position: 0, implicit: false, canRemove: false, state: "available", ...more });
let tabs: object[] = [];
let tasks: object[] = [];
const conversation = { id: "room", kind: "group", title: "Site team" } as Conversation;
const onMessage = vi.fn();
let root: Root;
let host: HTMLElement;
const words = () => document.body.textContent ?? "";
const button = (word: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="button"]')].find(
    (one) => one.getAttribute("aria-label")?.startsWith(word) || one.textContent === word,
  );
async function press(target: HTMLElement | null | undefined) {
  if (!target) throw new Error(`Nothing to press in ${words()}`);
  await act(async () => target.click());
}
const show = () =>
  act(async () =>
    root.render(
      <MessageProvider>
        <ChatWorkScreen conversation={conversation} name="Site team" onMessage={onMessage} onBack={() => {}} />
      </MessageProvider>,
    ),
  );

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  tabs = [];
  tasks = [];
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/tabs")) return { tabs };
    if (path.endsWith("/sources")) return { sources: [{ messageId: "m1", revision: 1, currentRevision: 1, outOfDate: false }] };
    return { tasks };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  env.request.mockReset();
  env.push.mockReset();
  onMessage.mockReset();
});

it("counts work that this person may not see, without a word about it", async () => {
  tabs = [
    tab("a", { kind: "project", targetId: "p", project: { id: "p", name: "North hall", status: "active" } }),
    tab("b", { state: "unavailable", kind: "task", task: { id: "s", title: "Secret title", status: "todo" } }),
    tab("d", { state: "unavailable" }),
  ];
  await show();
  expect(words()).toContain("North hall");
  expect(words()).toContain("2 more are hidden from you.");
  expect(words()).not.toContain("Secret title");
  // Without a right to money the server is not even asked
  expect(env.request.mock.calls.some(([path]) => String(path).endsWith("/expense-links"))).toBe(false);
});

it("lists the tasks from messages, opens them and goes to the message", async () => {
  tasks = [{ id: "t", title: "Send the drawings", status: "todo", dueDate: "", ownerId: "u", reviewerId: "" }];
  await show();
  await press(button("Send the drawings"));
  expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "t", company: "c", conversationId: "room" } });
  await press(button("Go to the message"));
  expect(onMessage).toHaveBeenCalledWith("m1");
});

it("puts a project on top of the chat", async () => {
  await show();
  await press(button("Change what is on top"));
  await press(document.querySelector<HTMLElement>('[data-testid="chat-work-add-project"]'));
  await press(
    [...document.querySelectorAll<HTMLElement>('[role="radio"],[role="button"]')].find((one) => one.textContent === "New hall"),
  );
  expect(env.request).toHaveBeenCalledWith("/companies/c/conversations/room/tabs", "POST", { kind: "project", targetId: "p2" });
});

it("takes an own task off the top of the chat only after the question", async () => {
  tabs = [
    tab("own", { kind: "task", targetId: "t9", canRemove: true, task: { id: "t9", title: "Pour the slab", status: "todo" } }),
    tab("other", { kind: "project", targetId: "p", project: { id: "p", name: "North hall", status: "active" } }),
  ];
  await show();
  await press(button("Pour the slab"));
  expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "t9", company: "c", conversationId: "room" } });
  await press([...document.querySelectorAll<HTMLElement>('[role="button"]')].find((one) => one.textContent?.startsWith("North hall")));
  expect(env.push).toHaveBeenLastCalledWith({ pathname: "/project/[id]", params: { id: "p", company: "c" } });
  await press(button("Change what is on top"));
  expect(button("Remove North hall")).toBeUndefined();
  await press(button("Remove Pour the slab"));
  expect(env.request.mock.calls.some(([, method]) => method === "DELETE")).toBe(false);
  await press([...document.querySelectorAll<HTMLElement>('[role="button"]')].filter((one) => one.textContent === "Remove").at(-1));
  expect(env.request).toHaveBeenCalledWith("/companies/c/conversations/room/tabs/own", "DELETE", undefined);
});

it("opens an expense of the chat for a person who may see money", async () => {
  const { work } = env.w;
  env.w.work = { ...work, financeScope: "own" };
  const usual = env.request.getMockImplementation()!;
  env.request.mockImplementation(async (path: string) =>
    path.endsWith("/expense-links")
      ? { expenses: [{ id: "e", title: "Paper", currency: "INR", status: "draft", amountMinor: 3210 }] }
      : usual(path),
  );
  try {
    await show();
    expect(document.querySelector('[data-testid="chat-work-expense"]')?.getAttribute("aria-label")).toContain("₹32.10");
    await press(document.querySelector<HTMLElement>('[data-testid="chat-work-expense"]'));
    expect(env.push).toHaveBeenCalledWith({ pathname: "/expense/[id]", params: { id: "e", company: "c" } });
  } finally {
    env.w.work = work;
  }
});

it("says when it did not load", async () => {
  env.request.mockRejectedValue(new Error("Server error"));
  await show();
  expect(words()).toContain("The work of this chat did not load.");
  expect(button("Try again")).toBeTruthy();
});
