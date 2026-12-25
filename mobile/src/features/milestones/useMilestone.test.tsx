// @vitest-environment happy-dom
// U-PROJ-03: the decisions follow the server, open tasks stop the review, a lost answer goes out again unchanged.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAttemptsForPrincipal } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { clearConversationDrafts } from "../../conversationDrafts";
import { useMilestone, type MilestoneDecisions } from "./useMilestone";

const env = vi.hoisted(() => ({
  w: {} as any,
  request: vi.fn(),
  keys: 0,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-router", () => ({ usePreventRemove: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const milestone = {
  id: "m1", projectId: "p1", version: 4, criteriaVersion: 2, ownerId: "me", reviewerId: "rev", title: "Panels ready",
  description: "", criteria: [{ id: "c1", text: "Panels are tested" }], taskIds: ["t1", "t2"], state: "draft",
  submittedTasks: [], assertions: [], acceptances: [], events: [], basisCurrent: true, dueDate: "2027-01-10",
  deadlineMode: "all_day", dueAt: "", dueTimezone: "", canEdit: true, canSubmit: true, canReview: false, canReopen: false,
};
const TRANSITION = "/companies/c/project-milestones/m1/transition";

let tasks: Record<string, { id: string; title: string; status: string; version: number }>;
let answer: () => unknown;
let shown: MilestoneDecisions;
let root: Root;
let host: HTMLElement;

const capture = (value: MilestoneDecisions) => {
  shown = value;
};
function Probe({ onValue }: { onValue: (value: MilestoneDecisions) => void }) {
  const value = useMilestone("m1");
  useEffect(() => onValue(value));
  return null;
}
const show = () => act(async () => root.render(<Probe onValue={capture} />));

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAttemptsForPrincipal("https://fixture.test", "c", "me");
  clearConversationDrafts("c", "me", "$milestone:m1");
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
    session: { user: { id: "me" } }, work: { readBasis: "b", me: { id: "me" } }, refresh: vi.fn(async () => {}),
  };
  tasks = {
    t1: { id: "t1", title: "Build panels", status: "done", version: 7 },
    t2: { id: "t2", title: "Test panels", status: "done", version: 9 },
  };
  answer = () => ({ id: "m1" });
  env.request.mockReset().mockImplementation(async (path: string, method?: string) => {
    if (method) return answer();
    if (path.endsWith("/project-milestones/m1")) return { milestone };
    if (path.endsWith("/projects/p1")) return { project: { id: "p1", name: "Hall 2", version: 11 }, canEdit: true };
    return { task: tasks[path.split("/").at(-1)!] };
  });
  host = document.createElement("div");
  root = createRoot(host);
  await show();
});
afterEach(() => act(async () => root.unmount()));

const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

it("sends the statements and the versions of the tasks that were read", async () => {
  expect(shown.typed).toBe(false);
  await act(async () => shown.write({ statements: { c1: " Tested on Monday. " } }));
  expect(shown.typed).toBe(true);
  let check!: Awaited<ReturnType<MilestoneDecisions["checkTasks"]>>;
  await act(async () => void (check = await shown.checkTasks()));
  expect(check.kind).toBe("ready");
  await act(async () => {
    if (check.kind === "ready") expect(await shown.submit(check.tasks)).toEqual({ kind: "saved" });
  });
  expect(posts()).toHaveLength(1);
  expect(posts()[0]).toEqual([
    TRANSITION,
    "POST",
    {
      action: "submit", version: 4, expectedProjectVersion: 11, criteriaVersion: 2,
      assertions: [{ criterionId: "c1", statement: "Tested on Monday." }],
      tasks: [{ taskId: "t1", version: 7 }, { taskId: "t2", version: 9 }],
      retryKey: expect.any(String),
    },
  ]);
  expect(shown.typed).toBe(false);
});

it("names the tasks that are not finished, and sends nothing", async () => {
  tasks.t2.status = "in_progress";
  await act(async () => expect(await shown.checkTasks()).toEqual({ kind: "open", names: ["Test panels"] }));
  expect(posts()).toHaveLength(0);
});

it("sends exactly the same again after a lost answer", async () => {
  answer = () => {
    throw new NativeApiError(0, "network", "No answer");
  };
  await act(async () => expect(await shown.reopen("The tests were wrong")).toEqual({ kind: "lost" }));
  expect(shown.unknown).toBe(true);
  answer = () => ({ id: "m1" });
  await act(async () => expect(await shown.sendAgain()).toEqual({ kind: "saved" }));
  expect(posts()).toHaveLength(2);
  expect(posts()[1]).toEqual(posts()[0]);
  expect(shown.unknown).toBe(false);
});

it("shows the words of the server when it refuses, keeps the text, and the next try is a new one", async () => {
  await act(async () => shown.write({ sendBack: "Paint is missing" }));
  answer = () => {
    throw new NativeApiError(422, "invalid", "Explain the requested changes.");
  };
  await act(async () =>
    expect(await shown.sendBack("Paint is missing")).toEqual({ kind: "refused", text: "Explain the requested changes." }),
  );
  expect(shown.words.sendBack).toBe("Paint is missing");
  expect(shown.unknown).toBe(false);
  await act(async () => void (await shown.sendBack("Paint is missing")));
  expect(posts()[1][2].retryKey).not.toBe(posts()[0][2].retryKey);
});
