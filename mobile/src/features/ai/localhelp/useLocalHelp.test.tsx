// @vitest-environment happy-dom
// U-AI-06: only what the person agreed to is sent, a right that is gone ends it, and a lost answer never starts twice.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { useLocalHelp, type LocalHelpChoice, type SourceRead } from "./useLocalHelp";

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
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const task: LocalHelpChoice = { label: "The task", source: { kind: "task_fields", id: "t", selectedFieldSet: "content" } };
const note: LocalHelpChoice = {
  label: "A comment",
  source: { kind: "task_comment", id: "n", parentId: "t", selectedFieldSet: "content" },
};
const CHOICES = [task, note];
const report = (id: string): LocalHelpChoice => ({
  label: "The numbers",
  source: { kind: "report_current", id, selectedFieldSet: "metrics" },
});
type Asked = {
  choices: LocalHelpChoice[];
  operation: "summary" | "report_explanation";
  sourceRead?: SourceRead; // only for a report
};
let asked: Asked;

let root: Root;
let host: HTMLElement;
let operations: Record<string, boolean>;
let answer: () => Promise<unknown>; // to the request that starts it
let expiresAt: string; // of the proof
let proof: { selectionHash: string; policyVersion: string };
let check: () => void; // throws when the server refuses the proof

function Probe() {
  env.seen(useLocalHelp({ ...asked, onStarted: env.started }));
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
  asked = { choices: CHOICES, operation: "summary" };
  operations = { summary: true, action_draft: true, transcript: true, report_explanation: true };
  answer = async () => ({ jobId: "job" });
  expiresAt = new Date(Date.now() + 600_000).toISOString();
  proof = { selectionHash: "hash", policyVersion: "policy" };
  check = () => {};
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
    if (path.endsWith("/selection-preview")) {
      check();
      return { ...proof, sources: [], notice: "", expiresAt };
    }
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

/** The server is asked for the proof again, while the records, the person and the access stay. */
const readAgain = async () => {
  env.w = { ...env.w, recordEpoch: 1 };
  await show();
};

it("keeps the tick when the server gives the same proof again", async () => {
  await chooseAndAgree();
  await readAgain();
  expect(help().agreed).toBe(true);
  await run(() => help().start());
  expect(jobs()).toHaveLength(1);
});

it.each([{ selectionHash: "other" }, { policyVersion: "other" }])(
  "asks for the tick again and sends nothing when the proof is another one: %o",
  async (change) => {
    await chooseAndAgree();
    proof = { ...proof, ...change };
    await readAgain();
    expect(help().agreed).toBe(false);
    await run(() => help().start());
    expect(jobs()).toHaveLength(0);
    await run(() => help().agree(true));
    await run(() => help().start());
    expect(jobs()).toHaveLength(1);
    expect(jobs()[0][2]).toMatchObject({
      selectionHash: proof.selectionHash,
      optIn: { accepted: true, policyVersion: proof.policyVersion },
    });
  },
);

it("sends nothing when the server refuses a record after the tick", async () => {
  await chooseAndAgree();
  check = () => {
    throw new NativeApiError(403, "forbidden", "No");
  };
  await readAgain();
  expect(help()).toMatchObject({ agreed: false, missing: { title: "A record cannot be read any more" } });
  await run(() => help().start());
  expect(jobs()).toHaveLength(0);
});

it.each([
  ["another reading right", () => ({ work: { ...(env.w.work as object), readBasis: "other" } })],
  ["another person", () => ({ session: { user: { id: "other" } } })],
  ["another company", () => ({ company: "other" })],
])("asks for the tick again after %s", async (_name, change) => {
  await chooseAndAgree();
  env.w = { ...env.w, ...change() };
  await show();
  expect(help().agreed).toBe(false);
  await run(() => help().start());
  expect(jobs()).toHaveLength(0);
});

it("checks the records again by itself when the proof ends", async () => {
  expiresAt = new Date(Date.now() + 200).toISOString();
  await chooseAndAgree();
  expect(help().agreed).toBe(true);
  expiresAt = new Date(Date.now() + 600_000).toISOString();
  proof = { ...proof, selectionHash: "other" };
  await act(async () => void (await new Promise((done) => setTimeout(done, 300))));
  expect(help().agreed).toBe(false);
  await run(() => help().start());
  expect(jobs()).toHaveLength(0);
});

describe("a report that is read again and again", () => {
  const read = async (sourceRead: SourceRead, id: string) => {
    asked = { choices: [report(id)], operation: "report_explanation", sourceRead };
    await show();
  };
  const ready = { ready: true, denied: false };
  const pending = { ready: false, denied: false };
  beforeEach(async () => {
    await read(ready, "one");
    await run(() => help().chooseKind("report_explanation"));
    await run(() => help().toggle(report("one")));
    await run(() => help().agree(true));
  });

  it("keeps the chosen numbers and the tick, and sends nothing while the newest are on their way", async () => {
    await read(pending, "one");
    expect(help()).toMatchObject({ waiting: true, rows: [] });
    await run(() => help().start());
    expect(jobs()).toHaveLength(0);
    await read(ready, "two");
    expect(help().agreed).toBe(true);
    await run(() => help().start());
    expect(jobs()).toHaveLength(1);
    expect(jobs()[0][2].sources).toEqual([report("one").source]);
  });

  it("takes the newest numbers only when the person asks for them, with a new tick", async () => {
    expect(help().takeLatest).toBeUndefined();
    await read(ready, "two");
    await run(() => help().takeLatest?.());
    expect(help()).toMatchObject({ agreed: false, takeLatest: undefined });
    await run(() => help().start());
    expect(jobs()).toHaveLength(0);
    await run(() => help().agree(true));
    await run(() => help().start());
    expect(jobs()[0][2].sources).toEqual([report("two").source]);
  });

  it("takes the numbers and the tick away when the report is refused", async () => {
    await read({ ready: false, denied: true }, "one");
    expect(help()).toMatchObject({ agreed: false, rows: [], missing: { title: "A record cannot be read any more" } });
    await run(() => help().start());
    expect(jobs()).toHaveLength(0);
  });
});

it("asks for the tick again after all sendings were cleared", async () => {
  await chooseAndAgree();
  await run(() => clearAllBusinessAttempts());
  expect(help().agreed).toBe(false);
});

it("sends the first request again, also when the choice is another one now", async () => {
  answer = async () => {
    throw new Error("transport");
  };
  await chooseAndAgree();
  await run(() => help().start());
  await run(() => help().toggle(note));
  await run(() => help().start());
  expect(jobs()).toHaveLength(2);
  expect(jobs()[1][2]).toEqual(jobs()[0][2]);
  expect(jobs()[1][2].sources).toEqual([task.source]);
});

it("does not open the late answer of another company", async () => {
  let arrive: (value: unknown) => void = () => {};
  answer = () => new Promise((resolve) => (arrive = resolve));
  await chooseAndAgree();
  await run(() => help().start());
  expect(jobs()).toHaveLength(1);
  env.w = { ...env.w, company: "other" };
  await show();
  await run(() => arrive({ jobId: "job" }));
  expect(env.started).not.toHaveBeenCalled();
});
