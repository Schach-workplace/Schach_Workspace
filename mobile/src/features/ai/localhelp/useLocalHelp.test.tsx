// @vitest-environment happy-dom
// U-AI-06: only what the person agreed to is sent, a right that is gone ends it, and a lost answer never starts twice.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { useLocalHelp, type LocalHelpChoice } from "./useLocalHelp";

const env = vi.hoisted(() => ({ w: {} as Record<string, unknown>, request: vi.fn(), started: vi.fn(), seen: vi.fn() }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const task: LocalHelpChoice = { label: "The task", source: { kind: "task_fields", id: "t", selectedFieldSet: "content" } };
const note: LocalHelpChoice = {
  label: "A comment",
  source: { kind: "task_comment", id: "n", parentId: "t", selectedFieldSet: "content" },
};
const CHOICES = [task, note];

let root: Root;
let host: HTMLElement;
let operations: Record<string, boolean>;
let answer: () => Promise<unknown>; // to the request that starts it
let expiresAt: string; // of the proof

function Probe() {
  env.seen(useLocalHelp({ choices: CHOICES, operation: "summary", onStarted: env.started }));
  return null;
}
const help = () => env.seen.mock.lastCall?.[0] as ReturnType<typeof useLocalHelp>;
const settle = () => new Promise((done) => setTimeout(done, 5));
const show = () =>
  act(async () => {
    root.render(<Probe />);
    await settle();
  });
const run = (step: () => unknown) =>
  act(async () => {
    step();
    await settle();
  });
const jobs = () => env.request.mock.calls.filter(([path]) => String(path).endsWith("/intelligence/jobs"));

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  operations = { summary: true, action_draft: true, transcript: true, report_explanation: true };
  answer = async () => ({ jobId: "job" });
  expiresAt = new Date(Date.now() + 600_000).toISOString();
  env.w = {
    company: "co",
    session: { user: { id: "actor" } },
    foreground: true,
    policyEpoch: 0,
    work: { readBasis: "basis", me: { role: "founder", memberAccessEpoch: 1, departmentId: "", managerId: "" } },
    refresh: vi.fn(async () => {}),
  };
  env.request.mockReset().mockImplementation(async (path: string) => {
    if (path.endsWith("/capabilities")) return { operations };
    if (path.endsWith("/selection-preview"))
      return {
        selectionHash: "hash",
        policyVersion: "policy",
        sources: [],
        notice: "",
        expiresAt,
      };
    return answer();
  });
  host = document.createElement("div");
  root = createRoot(host);
  await show();
});
afterEach(() => act(async () => root.unmount()));

const chooseAndAgree = async () => {
  await run(() => help().toggle(task));
  await run(() => help().agree(true));
};

it("offers only the kinds that fit to the records", () => {
  expect(help()).toMatchObject({ status: "ready", kinds: ["summary", "action_draft"], kind: "summary", count: 0 });
});

it("says that there is no AI help on this server", async () => {
  operations = {};
  env.w = { ...env.w, company: "other" };
  await show();
  expect(help().status).toBe("none");
});

it("sends nothing before a record and a tick, and then exactly what was agreed", async () => {
  expect(help().missing?.title).toBe("A record is missing");
  await run(() => help().start());
  await run(() => help().toggle(task));
  expect(help().missing?.title).toBe("The tick is missing");
  await run(() => help().start());
  expect(jobs()).toHaveLength(0);
  await run(() => help().agree(true));
  expect(help().missing).toBeNull();
  await run(() => help().start());
  expect(jobs()).toHaveLength(1);
  expect(jobs()[0][2]).toMatchObject({
    operation: "summary",
    sources: [task.source],
    selectionHash: "hash",
    optIn: { accepted: true, policyVersion: "policy" },
  });
  expect(env.started).toHaveBeenCalledWith("job");
});

it("starts for a task, whose proof has no end", async () => {
  expiresAt = "0001-01-01T00:00:00Z"; // so the server writes "no end"
  await chooseAndAgree();
  await run(() => help().start());
  expect(jobs()).toHaveLength(1);
  expect(env.started).toHaveBeenCalledWith("job");
});

it("checks a proof that is over once more and sends nothing", async () => {
  expiresAt = new Date(Date.now() - 1000).toISOString();
  await chooseAndAgree();
  await run(() => help().start());
  expect(jobs()).toHaveLength(0);
  expect(help().error).toContain("checked once more");
});

it("asks for the tick again after another choice, another right or a pause", async () => {
  await chooseAndAgree();
  expect(help().agreed).toBe(true);
  await run(() => help().toggle(note));
  expect(help().agreed).toBe(false);
  await run(() => help().agree(true));
  env.w = { ...env.w, policyEpoch: 1 };
  await show();
  expect(help().agreed).toBe(false);
  await run(() => help().agree(true));
  env.w = { ...env.w, foreground: false };
  await show();
  env.w = { ...env.w, foreground: true };
  await show();
  expect(help().agreed).toBe(false);
});

it("finds a request without an answer again and sends the same one", async () => {
  answer = async () => {
    throw new Error("transport");
  };
  await chooseAndAgree();
  await run(() => help().start());
  expect(help()).toMatchObject({ unknown: true, error: expect.stringContaining("never starts twice") });

  // The sheet was closed and opens again
  await act(async () => root.unmount());
  root = createRoot(host);
  await show();
  expect(help().unknown).toBe(true);
  answer = async () => ({ jobId: "job" });
  await run(() => help().start());
  expect(jobs()).toHaveLength(2);
  expect(jobs()[0][2].retryKey).toBeTruthy();
  expect(jobs()[1][2]).toEqual(jobs()[0][2]);
  expect(env.started).toHaveBeenCalledOnce();
  expect(help().unknown).toBe(false);
});

it("shows a clear no and lets the person change the choice", async () => {
  answer = async () => {
    throw new NativeApiError(422, "invalid", "Choose fewer records.");
  };
  await chooseAndAgree();
  await run(() => help().start());
  expect(help()).toMatchObject({ unknown: false, error: "Choose fewer records.", count: 1 });
  expect(env.started).not.toHaveBeenCalled();
});
