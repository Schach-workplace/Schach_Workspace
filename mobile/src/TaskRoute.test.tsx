// @vitest-environment happy-dom
// C-TASK-17: the address of a task opens the right page each time, and nothing without access.
import { act, createElement, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TaskRoute from "./app/task/[id]";
import ActivityRoute from "./app/task/activity";
import EditRoute from "./app/task/edit";
import ProofRoute from "./app/task/proof";
import ReviewListRoute from "./app/task/review-list";
import { readDraft, writeDraft } from "./conversationDrafts";
import { keptForms } from "./features/shell/keepForm";
import { reviewDraft, reviewForm } from "./features/tasks/useTaskReview";
const env = vi.hoisted(() => ({
  w: {} as any,
  params: {} as Record<string, string | undefined>,
  company: "c" as string | undefined,
  id: "outside-list" as string | undefined,
  focused: true,
  detail: {} as any,
  clear: vi.fn(),
  dismissTo: vi.fn(),
  reread: () => {},
  openSettings: vi.fn(),
}));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./features/shell/PageFrame", () => ({
  PageFrame: ({ title, children }: any) => createElement("main", {}, createElement("h1", {}, title), children),
}));
vi.mock("./client", () => ({ client: { generation: 1, endpoint: "https://x.test", request: vi.fn() } }));
vi.mock("./capture", () => ({ captureOwner: () => ({ clear: env.clear }) }));
vi.mock("./features/tasks/useTaskDetail", () => ({ useTaskDetail: () => env.detail, readTask: vi.fn() }));
vi.mock("./features/tasks/EditTaskScreen", () => ({
  EditTaskScreen: ({ id }: any) => createElement("span", {}, `Edit ${id}`),
}));
vi.mock("./features/tasks/TaskActivityScreen", () => ({
  TaskActivityScreen: ({ id, links }: any) => createElement("span", {}, `Activity of ${id}${links ? " with links" : ""}`),
}));
vi.mock("./features/tasks/TaskDetailScreen", () => ({
  TaskDetailScreen: ({ task, onReview }: any) =>
    createElement(
      "span", {}, "Targeted detail " + task.id,
      onReview && createElement("button", { "aria-label": "Review", onClick: onReview }),
    ),
}));
vi.mock("./features/tasks/TaskReviewScreen", () => ({
  TaskReviewScreen: ({ task, onDetails }: any) =>
    createElement(
      "span", {}, "Review of " + task.id,
      createElement("button", { "aria-label": "All details", onClick: onDetails }),
    ),
}));
vi.mock("./features/tasks/ReviewListScreen", () => ({
  ReviewListScreen: () => createElement("span", {}, "Requests to review"),
}));
vi.mock("./features/tasks/ProofScreen", () => ({
  ProofScreen: ({ id, fileId }: any) => createElement("span", {}, `File ${fileId} of ${id}`),
}));
vi.mock("./ui/Message", () => ({ useMessage: () => vi.fn(), MessageLayer: () => null }));
vi.mock("./ui/icons", () => {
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
    Linking: { openSettings: env.openSettings },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});
vi.mock("expo-router", () => ({
  router: {
    dismissTo: env.dismissTo,
    setParams: (params: object) => {
      Object.assign(env.params, params);
      env.reread();
    },
  },
  useLocalSearchParams: () => {
    const [, reread] = useState(0);
    env.reread = () => reread((n) => n + 1);
    return { ...env.params, id: env.id, company: env.company };
  },
  Redirect: ({ href }: any) => createElement("span", {}, "Redirect " + href),
  useFocusEffect: (fn: any) =>
    useEffect(() => (env.focused ? fn() : undefined), [fn]),
}));

const me = { id: "u", role: "member", departmentId: "", managerId: "", active: true };
const task = (more = {}) => ({
  id: "outside-list", status: "todo", ownerId: "dev", reviewerId: "u", version: 1, attachments: [], ...more,
});
const reading = (more = {}) => ({
  task: null, people: [], loading: false, failure: null, busy: false, load: vi.fn(), act: vi.fn(), ...more,
});
const failure = (status: number) => Object.assign(new Error("The secret task is gone"), { status });
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.w = {
    company: "c",
    session: { user: { id: "u" } },
    restoring: false,
    foreground: true,
    work: { me, people: [me], tasks: [] },
    policyEpoch: 1,
  };
  env.detail = reading({ task: task() });
});
afterEach(() => {
  env.focused = true;
  env.company = "c";
  env.id = "outside-list";
  env.params = {};
  keptForms.clear();
  vi.clearAllMocks();
});
/** What the address shows. then: a tap before the words are read. */
async function open(Route: () => ReactNode, then?: string) {
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Route />));
    if (then) await act(async () => container.querySelector<HTMLElement>(`[aria-label="${then}"]`)!.click());
    return container.textContent;
  } finally {
    await act(async () => root.unmount());
  }
}

it.each(["pending", "foreign", "logged-out", "authorized"])(
  "gates targeted task route with current session/company/access: %s",
  async (mode) => {
    if (mode === "pending") env.w.foreground = false;
    if (mode === "foreign") env.company = "other";
    if (mode === "logged-out") env.w.session = null;
    const words = await open(TaskRoute);
    expect(words.includes("Targeted detail outside-list")).toBe(mode === "authorized");
    if (mode === "foreign") expect(words).toContain("Redirect /(tabs)/work");
    if (mode === "logged-out") expect(words).toContain("Redirect /login");
  },
);
it("withholds a private routed detail when its route is unfocused", async () => {
  env.focused = false;
  expect(await open(TaskRoute)).toBe("");
});

it("opens the review page only when the task waits for this person", async () => {
  env.detail = reading({ task: task({ status: "in_review" }) });
  expect(await open(TaskRoute)).toContain("Review of outside-list");
  expect(await open(TaskRoute, "All details")).toContain("Targeted detail outside-list");
  env.detail = reading({ task: task({ status: "in_review", ownerId: "u", reviewerId: "dev" }) });
  expect(await open(TaskRoute)).toContain("Targeted detail outside-list");
});

it("keeps the page with all details when the camera took the page away for a moment", async () => {
  env.detail = reading({ task: task({ status: "in_review" }) });
  expect(await open(TaskRoute, "All details")).toContain("Targeted detail outside-list");
  expect(await open(TaskRoute)).toContain("Targeted detail outside-list"); // the page is built anew
});

it("shows nothing of a task after the access is gone", async () => {
  keptForms.keep("task/status:c:outside-list", { status: "blocked", reason: "Secret" });
  keptForms.keep("task/time:c:outside-list", { draft: {} });
  keptForms.keep(reviewForm("c", "outside-list"), "Secret reason");
  const typed = { serverOrigin: "", companyId: "c", userId: "u", conversationId: reviewDraft("outside-list") };
  writeDraft(typed, { body: "Secret reason" });
  env.detail = reading({ failure: failure(404) });
  const words = await open(TaskRoute);
  expect(words).toContain("You cannot open this task");
  expect(words).not.toContain("secret");
  expect(keptForms.unsaved).toBe(false);
  expect(readDraft(typed).body).toBe("");
  expect(env.clear).toHaveBeenCalled();
  await open(TaskRoute, "Back to Tasks");
  expect(env.dismissTo).toHaveBeenCalledWith({ pathname: "/(tabs)/work", params: { company: "c" } });
});

it("offers Try again without internet", async () => {
  env.detail = reading({ failure: failure(0) });
  expect(await open(TaskRoute, "Try again")).toContain("Check your connection.");
  expect(env.detail.load).toHaveBeenCalledOnce();
  expect(env.clear).not.toHaveBeenCalled();
});

it("opens the pages for editing, comments, linked tasks and a file", async () => {
  expect(await open(EditRoute)).toBe("Edit outside-list");
  expect(await open(ActivityRoute)).toBe("Activity of outside-list");
  env.params = { part: "links" };
  expect(await open(ActivityRoute)).toBe("Activity of outside-list with links");
  env.params = { file: "f1" };
  expect(await open(ProofRoute)).toBe("File f1 of outside-list");
});

it.each([["task", TaskRoute], ["edit", EditRoute], ["activity", ActivityRoute], ["proof", ProofRoute]])(
  "opens Tasks when the link of %s has no task",
  async (_name, Route) => {
    env.id = undefined;
    expect(await open(Route)).toBe("Redirect /(tabs)/work");
  },
);

it("opens the requests of this company, also from a link without a company", async () => {
  env.id = undefined;
  expect(await open(ReviewListRoute)).toBe("Requests to review");
  env.company = undefined;
  expect(await open(ReviewListRoute)).toBe("Requests to review");
  env.company = "other";
  expect(await open(ReviewListRoute)).toBe("Redirect /(tabs)/work");
});
