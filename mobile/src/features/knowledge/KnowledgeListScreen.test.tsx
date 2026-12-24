// @vitest-environment happy-dom
// C-KNOW-01: the three empty texts. Also the rows, the areas, the search, My guides and the ways to the other pages.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuideScreen } from "./GuideScreen";
import { KnowledgeListScreen } from "./KnowledgeListScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  answers: {} as Record<string, any>,
  push: vi.fn(),
  retry: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: { push: env.push }, useIsFocused: () => true }));
vi.mock("../../client", () => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../shareDocument", () => ({ shareDocument: vi.fn() }));
vi.mock("../../businessAttempts", () => ({ businessKey: () => "key" }));
vi.mock("../tasks/useCreateTask", () => ({ TASK_FORM: "task/new" }));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string) => env.answers[path.endsWith("&mine=true") ? "mine" : path.split("?")[0]],
  useExecutionGuard: () => () => () => true,
}));
vi.mock("./GuideFormScreen", () => ({
  GuideFormScreen: ({ onCommitted }: any) =>
    createElement("button", { "aria-label": "The form", onClick: () => onCommitted({ id: "new-one", change: "saved" }) }),
}));
vi.mock("./GuideReviewSheet", () => ({ GuideReviewSheet: () => null }));
vi.mock("./GuideAnswerScreen", () => ({
  GuideAnswerScreen: ({ onOpen }: any) =>
    createElement("button", { "aria-label": "The question", onClick: () => onOpen("k1") }),
}));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ actions = [], title, floating, strip, children }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, title),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
      floating,
      strip,
    ),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => vi.fn(), MessageLayer: () => null }));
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const guide = (id: string, title: string, more: Record<string, unknown> = {}) => ({
  id,
  title,
  body: "Get your badge.\nThen meet your leader.",
  pilot: "office",
  state: "published",
  audience: "company",
  readerIds: [],
  reviewDueDate: "2027-03-03",
  updatedAt: "2026-12-12T06:00:00Z",
  version: 1,
  ...more,
});
const everyKind = [
  guide("k1", "Formwork check", { pilot: "field", body: "1. Look at the drawing.\n2. Check the props." }),
  guide("k2", "First day at work", { pilot: "all" }),
  guide("k3", "Send an expense", { state: "draft", updatedAt: "2025-12-02T06:00:00Z" }),
];
const ready = (data: unknown) => ({ data, ready: true, denied: false, error: undefined, loading: false, retry: env.retry });
const list = (articles: unknown[]) => {
  env.answers["/knowledge"] = ready({ articles });
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    work: { readBasis: "one", me: { id: "me", role: "member" }, company: { id: "c", timezone: "Asia/Kolkata" }, people: [] },
  };
  env.answers = {};
  list(everyKind);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () => act(async () => root.render(<KnowledgeListScreen />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label).at(-1);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const write = (label: string, words: string) =>
  act(async () => {
    const input = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, words);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const rows = () =>
  [...host.querySelectorAll('[data-testid="guide-row"]')].map((row) => row.getAttribute("aria-label")?.split(",")[0]);

it("says steps and date, or the first line and the date, and Draft", async () => {
  await show();
  expect(find("Formwork check, 2 steps, updated 12 December")).toBeTruthy();
  expect(find("First day at work, Get your badge., Updated 12 December")).toBeTruthy();
  expect(find("Send an expense, Draft, Get your badge., Updated 2 December 2025")).toBeTruthy();
  await press("Formwork check, 2 steps, updated 12 December");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/knowledge/[id]", params: { id: "k1", company: "c" } });
});

it("shows one area, with the guides for all areas in it", async () => {
  await show();
  await press("Site");
  expect(rows()).toEqual(["Formwork check", "First day at work"]);
  await press("Engineering");
  expect(rows()).toEqual(["First day at work"]);
  await press("All");
  expect(rows()).toHaveLength(3);
});

it("searches in title and text, and closing the search shows all again", async () => {
  await show();
  await press("Search guides");
  await write("Search guides", " PROPS ");
  expect(rows()).toEqual(["Formwork check"]);
  await press("Close search");
  expect(rows()).toHaveLength(3);
});

it("has three different texts: no guides, no match, guide not available", async () => {
  list([]);
  await show();
  expect(host.textContent).toContain("No guides yet");

  list(everyKind);
  await show();
  await press("Search guides");
  await write("Search guides", "nothing has this");
  expect(host.textContent).toContain("No guide matches");
  expect(host.textContent).not.toContain("No guides yet");
  await press("Show all guides");
  expect(rows()).toHaveLength(3);

  env.answers["/knowledge/k9"] = { ...ready(undefined), ready: false, denied: true, error: "Not found" };
  await act(async () => root.render(<GuideScreen id="k9" />));
  expect(host.textContent).toContain("This guide is not available any more");
  expect(host.textContent).not.toContain("No guide");
});

it("gives a viewer no New guide, but the question", async () => {
  env.w.work.me.role = "viewer";
  list([]);
  await show();
  expect(find("New guide")).toBeUndefined();
  expect(host.textContent).toContain("Guides that you may read stand here.");
  expect(find("More for guides")).toBeTruthy();
});

it("opens the form, and then the new guide", async () => {
  await show();
  await press("New guide");
  await press("The form");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/knowledge/[id]", params: { id: "new-one", company: "c" } });
  expect(find("The form")).toBeUndefined();
});

it("opens the question, and keeps it under the guide that a source opens", async () => {
  await show();
  await press("More for guides");
  await press("Ask the guides, Choose guides and ask a question. The answer shows its sources");
  await press("The question");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/knowledge/[id]", params: { id: "k1", company: "c" } });
  expect(find("The question")).toBeTruthy();
});

it("G-KNOW-C10: finds the own guides again, also archived and expired ones, and nothing of others", async () => {
  env.answers.mine = ready({
    articles: [
      guide("m1", "My old guide", { ownerId: "me", state: "archived" }),
      guide("m2", "Checked by me", { reviewerId: "me", reviewDueDate: "2026-12-01" }),
      guide("m3", "Not mine", { ownerId: "other", reviewerId: "boss" }), // an older server sends all
    ],
  });
  await show();
  await press("My guides");
  expect(rows()).toEqual(["My old guide", "Checked by me"]);
  expect(find("My old guide, Archived, Get your badge., Updated 12 December")).toBeTruthy();
  expect(find("Checked by me, Expired, Get your badge., Updated 12 December")).toBeTruthy();
  await press("My guides");
  expect(rows()).toHaveLength(3);

  env.answers.mine = ready({ articles: [] });
  await press("My guides");
  expect(host.textContent).toContain("You have no guides");
  await press("Show all guides");
  expect(rows()).toHaveLength(3);
});
