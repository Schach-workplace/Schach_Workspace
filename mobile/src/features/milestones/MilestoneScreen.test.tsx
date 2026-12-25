// @vitest-environment happy-dom
// C-PROJ-03: the owner, the reviewer and others see only their own buttons. U-PROJ-03: a changed basis shows the words
// of the server and what changed.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAttemptsForPrincipal } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { clearConversationDrafts } from "../../conversationDrafts";
import { MilestoneScreen } from "./MilestoneScreen";

const env = vi.hoisted(() => ({ w: {} as any, say: vi.fn(), push: vi.fn(), request: vi.fn(), keys: 0 }));
vi.mock("expo-router", () => ({ router: { push: env.push }, usePreventRemove: () => () => {} }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ title, actions = [], strip, children }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, title),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      strip,
      children, // last, so that a button of an open sheet is the last one with its words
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
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const base = {
  id: "m1", projectId: "p1", version: 4, criteriaVersion: 2, ownerId: "own", reviewerId: "rev", title: "Panels ready",
  description: "All panels of hall 2.", criteria: [{ id: "c1", text: "Panels are tested" }], taskIds: ["t1"],
  submittedTasks: [], assertions: [], acceptances: [], events: [], basisCurrent: true, dueDate: "2027-01-10",
  deadlineMode: "all_day", dueAt: "", dueTimezone: "", originalDueDate: "2027-01-10", originalDeadlineMode: "all_day",
  originalDueAt: "", originalDueTimezone: "", state: "draft", canEdit: false, canSubmit: false, canReview: false,
  canReopen: false,
};
const task = { id: "t1", title: "Test panels", status: "done", version: 7, ownerId: "own" };

let milestone: Record<string, unknown>;
let answer: () => unknown;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAttemptsForPrincipal("https://fixture.test", "c", "me");
  clearConversationDrafts("c", "me", "$milestone:m1");
  const person = (id: string, name: string) => ({ id, name, active: true, role: "member" });
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: {
      readBasis: "b", company: { id: "c", timezone: "Asia/Kolkata" }, me: { id: "me", role: "member" },
      people: [person("own", "Meera Iyer"), person("rev", "Arjun Shah")], tasks: [task],
    },
  };
  milestone = { ...base };
  answer = () => ({ id: "m1" });
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (method) return answer();
    if (path.endsWith("/project-milestones/m1")) return { milestone };
    if (path.endsWith("/projects/p1")) return { project: { id: "p1", name: "Hall 2", version: 11 }, canEdit: false };
    return { task };
  });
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
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const show = () => settle(() => root.render(<MilestoneScreen id="m1" />));
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const write = (label: string, words: string) =>
  settle(() => {
    const field = all(label).at(-1) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([, , body]) => body);
const BUTTONS = ["Edit milestone", "More", "Send for review", "Send back", "Approve"];
const buttons = () => BUTTONS.filter((label) => all(label).length);

it("shows the facts to everybody, and no button to somebody without a part in it", async () => {
  await show();
  for (const words of ["Panels ready", "Open", "Meera Iyer", "Arjun Shah", "Panels are tested", "Test panels"])
    expect(host.textContent).toContain(words);
  expect(buttons()).toEqual([]);
});

it("gives the owner Send for review, and every line needs its statement", async () => {
  milestone = { ...base, canEdit: true, canSubmit: true };
  await show();
  expect(buttons()).toEqual(["Edit milestone", "Send for review"]);
  await press("Send for review");
  await press("Send for review");
  expect(host.textContent).toContain("Write how you know that this is true.");
  expect(posts()).toEqual([]);
  await write("Panels are tested", "Tested on Monday.");
  await press("Send for review");
  expect(posts()).toEqual([
    expect.objectContaining({ action: "submit", assertions: [{ criterionId: "c1", statement: "Tested on Monday." }] }),
  ]);
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "done", title: "Sent for review" }));
});

it("gives the reviewer Approve and Send back, and sending back needs a reason", async () => {
  milestone = { ...base, state: "in_review", canReview: true, submittedTasks: [{ taskId: "t1", version: 7 }] };
  await show();
  expect(buttons()).toEqual(["Send back", "Approve"]);
  await press("Send back");
  await press("Send back");
  expect(host.textContent).toContain("Write a reason.");
  expect(posts()).toEqual([]);
  await write("What should change?", "Paint is missing");
  await press("Send back");
  expect(posts()).toEqual([
    expect.objectContaining({
      action: "request_changes", reason: "Paint is missing", tasks: [{ taskId: "t1", version: 7 }],
    }),
  ]);
});

it("says with the words of the server that something changed, shows what, and does not approve", async () => {
  milestone = {
    ...base, state: "in_review", canReview: true, basisCurrent: false, basisNotice: "Task evidence changed.",
    submittedTasks: [{ taskId: "t1", version: 6 }],
  };
  await show();
  expect(host.textContent).toContain("Task evidence changed.");
  await press("Approve");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title: "Send it back first" }));
  expect(posts()).toEqual([]);
  await press("Show what changed");
  expect(host.textContent).toContain("Test panels: changed after it was sent");
});

it("has Open again only for an accepted milestone, in the menu", async () => {
  milestone = { ...base, state: "accepted", canReopen: true };
  await show();
  expect(buttons()).toEqual(["More"]);
  await press("More");
  expect(host.textContent).toContain("Open again");
});

it("offers the same thing again after a lost answer", async () => {
  milestone = { ...base, state: "in_review", canReview: true, submittedTasks: [{ taskId: "t1", version: 7 }] };
  answer = () => {
    throw new NativeApiError(0, "network", "No answer");
  };
  await show();
  await press("Approve");
  await press("Approve milestone");
  expect(host.textContent).toContain("We do not know if this was saved");
  answer = () => ({ id: "m1" });
  await press("Send again");
  expect(posts()).toHaveLength(2);
  expect(posts()[1]).toEqual(posts()[0]);
});

it("approves exactly what was sent for review, and changes nothing else", async () => {
  milestone = { ...base, state: "in_review", canReview: true, submittedTasks: [{ taskId: "t1", version: 6 }] };
  await show();
  await press("Approve");
  await press("Approve milestone");
  expect(env.request.mock.calls.filter(([, method]) => method)).toEqual([
    [
      "/companies/c/project-milestones/m1/transition",
      "POST",
      {
        action: "approve", version: 4, expectedProjectVersion: 11, criteriaVersion: 2,
        tasks: [{ taskId: "t1", version: 6 }], note: "", retryKey: expect.any(String),
      },
    ],
  ]);
});

it("still offers Send again when the server has the approval already, and sends the same", async () => {
  milestone = { ...base, state: "in_review", canReview: true, submittedTasks: [{ taskId: "t1", version: 7 }] };
  answer = () => {
    milestone = { ...milestone, state: "accepted", canReview: false, version: 5 };
    throw new Error("Lost committed response");
  };
  await show();
  await press("Approve");
  await press("Approve milestone");
  env.w = { ...env.w, executionEpoch: 1 };
  await show();
  expect(buttons()).toEqual([]);
  answer = () => ({ id: "m1" });
  await press("Send again");
  expect(posts()).toHaveLength(2);
  expect(posts()[1]).toEqual(posts()[0]);
});

it.each([403, 404])("takes an open milestone away when the next read is refused (%i)", async (status) => {
  milestone = { ...base, canSubmit: true };
  await show();
  await press("Send for review");
  await write("Panels are tested", "Private words");
  const answered = env.request.getMockImplementation()!;
  env.request.mockRejectedValue(new NativeApiError(status, "refused", "Refused"));
  env.w = { ...env.w, executionEpoch: 1 };
  await show();
  expect(host.textContent).toContain("You cannot open this milestone");
  expect(host.textContent).not.toContain("Panels are tested");
  expect(all("Panels are tested")).toHaveLength(0);
  env.request.mockImplementation(answered);
  env.w = { ...env.w, executionEpoch: 2 };
  await show();
  await press("Send for review");
  expect((all("Panels are tested").at(-1) as HTMLTextAreaElement).value).toBe("");
});

it("says it when the milestone cannot be opened or did not load", async () => {
  env.request.mockRejectedValue(new NativeApiError(404, "not_found", "Not found"));
  await show();
  expect(host.textContent).toContain("You cannot open this milestone");
  expect(host.textContent).not.toContain("Panels ready");
  env.request.mockRejectedValue(new NativeApiError(500, "broken", "Broken"));
  env.w = { ...env.w, policyEpoch: 2 };
  await show();
  expect(host.textContent).toContain("We could not load the milestone");
  expect(all("Try again")).toHaveLength(1);
});
