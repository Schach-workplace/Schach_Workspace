// @vitest-environment happy-dom
// C-AI-05 and U-AI-06: the result with its sources, a refusal keeps the form, a lost right hides everything, and one
// suggestion never makes two tasks.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { clearAllDrafts } from "../../../conversationDrafts";
import { LocalHelpReviewScreen } from "./LocalHelpReviewScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  request: vi.fn(),
  push: vi.fn(),
  say: vi.fn(),
}));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({ router: { push: env.push, dismissTo: vi.fn() } }));
vi.mock("expo-secure-store", () => ({}));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../shell/useConnection", () => ({
  useConnection: () => ({ strip: null, retry: async () => {} }),
  openNetworkSettings: async () => {},
}));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ title, subtitle, children, strip }: any) =>
    createElement("main", {}, createElement("h1", {}, title), createElement("p", {}, subtitle), children, strip),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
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
    Modal: ({ visible = true, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
      announceForAccessibilityWithOptions: () => {},
    },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }), dismiss() {} },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  };
});

const base = {
  jobId: "job",
  state: "ready",
  expiresAt: "2026-12-26T08:00:00Z",
  resultHash: "result",
  sourceSetHash: "set",
  sources: [{ sourceKey: "source", kind: "task_fields", id: "t", label: "Pour the slab" }],
  publication: { allowed: true, sources: [] },
};
const drafts = {
  ...base,
  operation: "action_draft",
  result: {
    operation: "action_draft",
    limitations: ["Only one record was read."],
    candidates: [
      {
        kind: "task",
        title: "Order the steel",
        description: "Before Friday",
        sourceKeys: ["source"],
        unresolved: ["owner", "dueDate", "reviewer"],
      },
    ],
  },
};
const summary = {
  ...base,
  operation: "summary",
  result: {
    operation: "summary",
    limitations: [],
    claims: [
      { text: "The steel is late.", sourceKeys: ["source"], confidence: "supported" },
      { text: "The vendor may change.", sourceKeys: ["source"], confidence: "uncertain" },
    ],
  },
};

let root: Root;
let host: HTMLElement;
let answers: Record<string, () => unknown>;
const refuse = (status: number, words: string) => () => {
  throw new NativeApiError(status, "refused", words);
};
const show = () =>
  act(async () => {
    root.render(<LocalHelpReviewScreen jobId="job" />);
    await vi.advanceTimersByTimeAsync(50);
  });
// Two taps close together are one double tap, so time goes on after each
const tap = (element: HTMLElement | null | undefined, name: string) =>
  act(async () => {
    if (!element) throw new Error(`No "${name}" in ${host.innerHTML}`);
    element.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const press = (label: string) =>
  tap(
    [...host.querySelectorAll<HTMLElement>('button, [role="button"], [role="checkbox"], [role="radio"]')]
      .filter((one) => (one.getAttribute("aria-label") ?? one.textContent ?? "").startsWith(label))
      .at(-1),
    label,
  );
const go = () => tap(host.querySelector<HTMLElement>('[data-testid="local-help-create"]'), "local-help-create");
const title = () => host.querySelector<HTMLInputElement>('[data-testid="local-help-title"]');
const write = (words: string) =>
  act(async () => {
    const field = title();
    if (!field) throw new Error("No title field");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
  });
const sentTo = (end: string) => env.request.mock.calls.filter(([path]) => path === "/companies/co" + end);

async function fillIn() {
  await press("Check and create, Order the steel");
  await write("Order 4 tons of steel");
  await press("Accountable owner");
  await press("Uma Shah");
  await press("Reviewer");
  await press("Bala Iyer");
  await press("In a week");
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.w = {
    company: "co",
    session: { user: { id: "actor" } },
    foreground: true,
    policyEpoch: 0,
    executionEpoch: 0,
    work: {
      readBasis: "basis",
      me: { role: "founder", memberAccessEpoch: 1, departmentId: "", managerId: "" },
      company: { timezone: "Asia/Kolkata", currency: "INR" },
      people: [
        { id: "actor", name: "Uma Shah", role: "founder", active: true },
        { id: "reviewer", name: "Bala Iyer", role: "head", active: true },
      ],
      departments: [],
      expenseCategories: [],
      tasks: [],
    },
    refresh: vi.fn(async () => {}),
  };
  answers = {
    "/intelligence/jobs/job": () => drafts,
    "/intelligence/jobs/job/task-preview": () => ({
      audienceUserIds: ["actor", "reviewer"],
      notice: "Roles may change this later.",
      intelligenceReviewHash: "reviewed",
    }),
    "/intelligence/jobs/job/publication-access": () => ({ current: true, committed: false }),
    "/tasks": () => ({ id: "new" }),
  };
  env.request.mockReset().mockImplementation(async (path: string) => answers[path.replace("/companies/co", "")]?.() ?? {});
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("shows each sentence with its source, and asks the server before it opens one", async () => {
  answers["/intelligence/jobs/job"] = () => summary;
  await show();
  expect(host.textContent).toContain("The steel is late.");
  expect(host.textContent).toContain("AI is not sure");
  expect(host.textContent).toContain("Written by AI. It can be wrong. Check the source.");
  await press("Open the source, Pour the slab");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { company: "co", id: "t" } });
});

it("does not open a source that is not allowed any more", async () => {
  answers["/intelligence/jobs/job"] = () => summary;
  await show();
  env.request.mockRejectedValue(new NativeApiError(403, "forbidden", "Server words"));
  await press("Open the source, Pour the slab");
  expect(env.push).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "This record cannot be opened" }));
});

it("offers nothing to create from more than one private chat", async () => {
  answers["/intelligence/jobs/job"] = () => ({ ...drafts, publication: { allowed: false } });
  await show();
  expect(host.textContent).toContain("Order the steel");
  expect(host.textContent).toContain("you can only read it");
  expect(host.textContent).not.toContain("Check and create");
});

it("stops a request only after a question", async () => {
  answers["/intelligence/jobs/job"] = () => ({ ...base, operation: "summary", state: "running" });
  await show();
  expect(host.textContent).toContain("You can leave this page.");
  await tap(host.querySelector<HTMLElement>('[data-testid="local-help-stop"]'), "local-help-stop");
  expect(sentTo("/intelligence/jobs/job/cancel")).toHaveLength(0);
  await press("Stop");
  expect(sentTo("/intelligence/jobs/job/cancel")).toHaveLength(1);
});

it("says what is missing, one after the other, and sends nothing", async () => {
  await show();
  await press("Check and create, Order the steel");
  expect(title()?.value).toBe("Order the steel");
  await go();
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "missing", title: "Owner is missing" }));
  expect(host.textContent).toContain("Choose who does it.");
  expect(sentTo("/intelligence/jobs/job/task-preview")).toHaveLength(0);
});

it("shows the refusal of the server, sends no task and keeps what was typed", async () => {
  answers["/intelligence/jobs/job/task-preview"] = refuse(403, "You may not create this task.");
  await show();
  await fillIn();
  await go();
  expect(host.textContent).toContain("You may not create this task.");
  expect(sentTo("/tasks")).toHaveLength(0);
  expect(title()?.value).toBe("Order 4 tons of steel");
});

it("creates only after the tick, and a changed word takes the tick away", async () => {
  await show();
  await fillIn();
  await go();
  expect(host.textContent).toContain("Uma Shah, Bala Iyer");
  await go();
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "The tick is missing" }));
  await press("I checked these fields");
  await write("Order 5 tons of steel");
  expect(host.textContent).not.toContain("I checked these fields");
  expect(sentTo("/tasks")).toHaveLength(0);
});

it("sends the same task again after a lost answer, and offers it only once", async () => {
  answers["/tasks"] = () => {
    throw new Error("transport");
  };
  await show();
  await fillIn();
  await go();
  await press("I checked these fields");
  await go();
  expect(host.textContent).toContain("The answer did not arrive.");
  answers["/tasks"] = () => ({ id: "new" });
  await go();

  const sent = sentTo("/tasks");
  expect(sent).toHaveLength(2);
  expect(sent[0][2]).toMatchObject({
    title: "Order 4 tons of steel",
    ownerId: "actor",
    reviewerId: "reviewer",
    dueDate: "2026-12-31",
    intelligenceBasis: { jobId: "job", reviewHash: "reviewed" },
  });
  expect(sent[0][2].retryKey).toBeTruthy();
  expect(sent[1][2]).toEqual(sent[0][2]);
  expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { company: "co", id: "new" } });

  // Back on the result: this suggestion is a task now
  expect(host.textContent).toContain("Open the task");
  expect(host.textContent).not.toContain("Check and create");
});

it("hides the result at once in the background and after a lost right, and forgets what was typed", async () => {
  await show();
  await press("Check and create, Order the steel");
  await write("My own words");
  env.w = { ...env.w, foreground: false };
  await show();
  expect(host.textContent).not.toContain("Before Friday");
  answers["/intelligence/jobs/job"] = refuse(404, "Server words");
  env.w = { ...env.w, foreground: true };
  await show();
  expect(title()).toBeNull();
  expect(host.textContent).toContain("You cannot use this suggestion");
  await press("Back to the result");
  expect(host.textContent).toContain("This is not available any more");
  expect(host.textContent).not.toContain("Order the steel");

  answers["/intelligence/jobs/job"] = () => drafts;
  env.w = { ...env.w, executionEpoch: 1 };
  await show();
  await press("Check and create, Order the steel");
  expect(title()?.value).toBe("Order the steel");
});
