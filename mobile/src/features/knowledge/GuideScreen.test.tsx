// @vitest-environment happy-dom
// M11-T28.4: the page of one guide: steps, Make a task, the file, the history and who may do what.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForms } from "../shell/keepForm";
import { GuideScreen } from "./GuideScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  answer: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  dismissTo: vi.fn(),
  retry: vi.fn(),
  request: vi.fn(),
  shareDocument: vi.fn(),
  allowed: true,
}));
vi.mock("expo-router", () => ({ router: { push: env.push, dismissTo: env.dismissTo }, useIsFocused: () => true }));
vi.mock("../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../shareDocument", () => ({ shareDocument: env.shareDocument }));
vi.mock("../../businessAttempts", () => ({ businessKey: () => "key" }));
vi.mock("../tasks/useCreateTask", () => ({ TASK_FORM: "task/new" }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../execution", () => ({
  useExecutionRead: () => env.answer,
  useExecutionGuard: () => () => () => env.allowed,
}));
vi.mock("./GuideFormScreen", () => ({
  GuideFormScreen: ({ onCommitted }: any) =>
    createElement("button", { "aria-label": "Archive it", onClick: () => onCommitted({ id: "k1", change: "archived" }) }, "The form"),
}));
vi.mock("./GuideReviewSheet", () => ({
  GuideReviewSheet: ({ onCommitted }: any) =>
    createElement("button", { "aria-label": "Send it back", onClick: () => onCommitted("return") }, "The check"),
}));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ actions = [], title, subtitle, floating, strip, children }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, title),
      createElement("h2", {}, subtitle),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
      floating,
      strip,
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
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const article = {
  id: "k1",
  ownerId: "writer",
  title: "Formwork check",
  body: "Before a pour.\n\n1. Look at the drawing.\n2. Check the props.",
  pilot: "field",
  state: "published",
  audience: "company",
  reviewerId: "boss",
  readerIds: [],
  reviewDueDate: "2027-03-03",
  createdAt: "2026-12-01T06:00:00Z",
  updatedAt: "2026-12-12T06:00:00Z",
  version: 3,
};
const review = (id: string, decision: string, articleVersion: number, reason: string) => ({
  id, articleId: "k1", articleVersion, reviewerId: "boss", decision, reason, createdAt: "2026-12-12T06:00:00Z",
});
const give = (more: Record<string, unknown> = {}, rights: Record<string, unknown> = {}) => {
  env.answer = {
    data: { article: { ...article, ...more }, reviews: [], canEdit: false, canReview: false, ...rights },
    ready: true, denied: false, error: undefined, loading: false, retry: env.retry,
  };
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  keptForms.clear();
  env.allowed = true;
  const me = { id: "me", name: "Meera", role: "member", active: true, departmentId: "d1", managerId: "" };
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    work: {
      readBasis: "one",
      me,
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [me, { ...me, id: "boss", name: "Vikram" }],
      departments: [],
    },
  };
  give();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () => act(async () => root.render(<GuideScreen id="k1" />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].find((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });

it("shows the steps with their number and the other text as it is", async () => {
  await show();
  expect(host.querySelector("h2")?.textContent).toBe("Guide, 2 steps");
  expect(find("Step 1, Look at the drawing.")).toBeTruthy();
  expect(find("Step 2, Check the props.")).toBeTruthy();
  expect(host.textContent).toContain("Before a pour.");
  expect(host.textContent).toContain("Next check on 3 March 2027.");
  expect(host.textContent).not.toContain("History");
});

it("says no number of steps when the text has none", async () => {
  give({ body: "Only words.\nIn two lines." });
  await show();
  expect(host.querySelector("h2")?.textContent).toBe("Guide");
  expect(host.textContent).toContain("Only words.\nIn two lines.");
});

it("opens New task with the title and the steps as checklist", async () => {
  await show();
  await press("Make a task");
  expect(keptForms.read("task/new")).toMatchObject({
    title: "Formwork check",
    checklist: [
      { text: "Look at the drawing.", done: false },
      { text: "Check the props.", done: false },
    ],
    dueDate: "",
  });
  expect(env.push).toHaveBeenCalledWith({ pathname: "/task/new", params: { company: "c" } });
  expect(env.say).not.toHaveBeenCalled();
});

it("never writes over a task that was not sent", async () => {
  keptForms.keep("task/new", { title: "My own words" });
  await show();
  await press("Make a task");
  expect(keptForms.read("task/new")).toEqual({ title: "My own words" });
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "You have a task that is not sent" }));
  expect(env.push).toHaveBeenCalled();
});

it("gives a viewer no Make a task, no Edit and no check", async () => {
  env.w.work.me.role = "viewer";
  await show();
  expect(find("Make a task")).toBeUndefined();
  expect(find("Edit guide")).toBeUndefined();
  expect(find("Check guide")).toBeUndefined();
  expect(find("More for this guide")).toBeTruthy();
});

it("shares the version that was read, and no other one", async () => {
  await show();
  env.request.mockResolvedValue({ article });
  await press("More for this guide");
  await press("Share as a file");
  expect(env.request).toHaveBeenCalledWith("/companies/c/knowledge/k1");
  expect(env.shareDocument.mock.calls[0].slice(0, 2)).toEqual([
    "workspace-guidance.md",
    expect.stringContaining("2. Check the props."),
  ]);
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "done", title: "File is ready" }));

  env.request.mockResolvedValue({ article: { ...article, version: 4 } });
  await press("More for this guide");
  await press("Share as a file");
  expect(env.shareDocument).toHaveBeenCalledOnce();
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "This guide has changed" }));
  expect(env.retry).toHaveBeenCalled();
});

it("tells when the file could not be shared, and offers to try again", async () => {
  await show();
  env.request.mockRejectedValue(new Error("The server is busy."));
  await press("More for this guide");
  await press("Share as a file");
  expect(env.say).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: "failed", title: "Guide not shared", action: expect.objectContaining({ label: "Try again" }) }),
  );
});

it("shares nothing when the access changed while the guide was read", async () => {
  await show();
  env.request.mockImplementation(async () => {
    env.allowed = false;
    return { article };
  });
  await press("More for this guide");
  await press("Share as a file");
  expect(env.shareDocument).not.toHaveBeenCalled();
  expect(env.say).not.toHaveBeenCalled();
});

it("shows Draft to the reviewer, with the check as the one main button", async () => {
  give({ state: "draft" }, { canReview: true });
  await show();
  expect(host.textContent).toContain("Draft");
  expect(host.textContent).toContain("Waiting for your check");
  expect(find("Make a task")).toBeUndefined();
  await press("Check guide");
  expect(host.textContent).toContain("The check");
  await press("Send it back");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "done", title: "Guide sent back" }));
  expect(host.textContent).not.toContain("The check");
});

it("does not wait for the reviewer right after the guide was sent back", async () => {
  give({ state: "draft", version: 3 }, { canReview: true, reviews: [review("r1", "return", 2, "Add a photo.")] });
  await show();
  expect(find("Check guide")).toBeUndefined();
  await press("More for this guide");
  await press("Check this guide");
  expect(host.textContent).toContain("The check");

  give({ state: "draft", version: 4 }, { canReview: true, reviews: [review("r1", "return", 2, "Add a photo.")] });
  await show();
  expect(find("Check guide")).toBeTruthy();
});

it("shows the writer the history, the newest first, and opens the form", async () => {
  give({}, { canEdit: true, reviews: [review("r1", "return", 1, "Add a photo."), review("r2", "publish", 2, "Clear.")] });
  await show();
  const words = host.textContent ?? "";
  expect(words.indexOf("Published")).toBeLessThan(words.indexOf("Sent back"));
  expect(find("Sent back, Vikram, 12 December, Add a photo.")).toBeTruthy();
  await press("Edit guide");
  expect(host.textContent).toContain("The form");
  await press("Archive it");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "done", title: "Guide archived" }));
  expect(host.textContent).toContain("Look at the drawing.");
});

it("closes the form for good when the guide is refused", async () => {
  give({}, { canEdit: true });
  await show();
  await press("Edit guide");
  env.answer = { data: undefined, ready: false, denied: true, error: "Not found", loading: false, retry: env.retry };
  await show();
  expect(host.textContent).toContain("This guide is not available any more");
  expect(host.textContent).not.toContain("Look at the drawing.");
  give({}, { canEdit: true });
  await show();
  expect(host.textContent).toContain("Look at the drawing.");
  expect(host.textContent).not.toContain("The form");
});

it("keeps the guide and the open form when the server is away", async () => {
  give({}, { canEdit: true });
  await show();
  await press("Edit guide");
  env.answer = { data: undefined, ready: false, denied: false, error: "Server away", loading: false, retry: env.retry };
  await show();
  expect(host.textContent).toContain("The form");
  expect(host.textContent).not.toContain("We could not load this guide");
});

it("goes back to the list from a guide that is gone", async () => {
  env.answer = { data: undefined, ready: false, denied: true, error: "Not found", loading: false, retry: env.retry };
  await show();
  await press("Back to Knowledge");
  expect(env.dismissTo).toHaveBeenCalledWith({ pathname: "/knowledge", params: { company: "c" } });
});
