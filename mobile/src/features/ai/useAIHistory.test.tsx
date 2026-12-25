// @vitest-environment happy-dom
// U-AI-05: each state of a request has its own simple word, and no question or request is missing or doubled.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntelligenceJob } from "../../../../shared/intelligence/types";
import { NativeApiError } from "../../client";
import { askedWords, deletedOn, jobKind, jobState, useAIHistory } from "./useAIHistory";

const env = vi.hoisted(() => ({ w: {} as Record<string, unknown>, request: vi.fn() }));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  client: { endpoint: "https://work.example.test", generation: 1, request: env.request },
}));

const question = (id: string) => ({
  id, question: `Question ${id}`, answer: "Answer", askedAt: "2026-12-24T03:42:00Z", expiresAt: "2027-01-23T03:42:00Z",
});
type Answer = () => unknown;
let answers: Record<string, Answer>;
const HISTORY = "/companies/c_1/chat/history";
const JOBS = "/companies/c_1/intelligence/jobs";

let root: Root;
let history: ReturnType<typeof useAIHistory>;
function Probe({ onRender }: { onRender: (value: ReturnType<typeof useAIHistory>) => void }) {
  onRender(useAIHistory());
  return null;
}
const show = () =>
  act(async () => root.render(<Probe onRender={(value) => { history = value; }} />));
const ids = () => history.questions.map(({ id }) => id);
const asked = (path: string) => env.request.mock.calls.filter(([one]) => one === path).length;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.w = {
    company: "c_1",
    foreground: true,
    policyEpoch: 1,
    recordEpoch: 1,
    attentionEpoch: 1,
    executionEpoch: 1,
    session: { user: { id: "u_1" } },
    work: { readBasis: "basis", company: { id: "c_1", timezone: "Asia/Kolkata" } },
  };
  answers = {
    [`${HISTORY}?limit=50`]: () => ({ entries: [question("a"), question("b")], keptDays: 30 }),
    [JOBS]: () => ({ jobs: [{ jobId: "j_1", state: "ready" }], cursor: "" }),
  };
  env.request.mockReset().mockImplementation(async (path: string, method = "GET") => {
    const answer = answers[method === "GET" ? path : `${method} ${path}`];
    if (!answer) throw new Error(`No answer for ${method} ${path}`);
    return answer();
  });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

describe("words", () => {
  it("has an own simple word for each of the eight states", () => {
    const states: IntelligenceJob["state"][] = [
      "queued", "running", "retry_wait", "ready", "failed", "cancelled", "invalidated", "expired",
    ];
    const words = states.map((state) => jobState({ state })?.word);
    expect(new Set(words).size).toBe(8);
    for (const word of words) expect(word).toMatch(/^[A-Z][a-z ]+$/);
    expect(jobState({ state: "paused" as IntelligenceJob["state"] })).toBeUndefined();
  });

  it("names the kind of help", () => {
    expect(jobKind({ operation: "summary" })).toBe("Summary");
    expect(jobKind({})).toBe("AI help");
  });

  it("says the time only today, in the zone of the company", () => {
    const moment = { zone: "Asia/Kolkata", now: new Date("2026-12-24T12:00:00Z") };
    expect(askedWords("2026-12-24T03:42:00Z", moment)).toBe("Today, 9:12 am");
    expect(askedWords("2026-12-23T18:35:00Z", moment)).toBe("Today, 12:05 am");
    expect(askedWords("2026-12-16T03:42:00Z", moment)).toBe("Wed 16 Dec");
    expect(askedWords("", moment)).toBe("");
    expect(deletedOn("2027-01-23T03:42:00Z", moment)).toMatch(/23 Jan 2027/);
    expect(deletedOn("2026-12-20T03:42:00Z", moment)).toBe("");
    expect(deletedOn(undefined, moment)).toBe("");
  });
});

describe("reading", () => {
  it("reads all requests, page by page, each one once", async () => {
    answers[JOBS] = () => ({ jobs: [{ jobId: "j_2", state: "ready" }, { jobId: "j_1", state: "ready" }], cursor: "j_1" });
    answers[`${JOBS}?cursor=j_1`] = () => ({ jobs: [{ jobId: "j_1", state: "ready" }, { jobId: "j_0", state: "failed" }], cursor: "" });
    await show();
    expect(history.status).toBe("ready");
    expect(history.jobs.map(({ jobId }) => jobId)).toEqual(["j_2", "j_1", "j_0"]);
  });

  it.each([
    ["company", { company: "c_2" }],
    ["person", { session: { user: { id: "u_2" } } }],
  ])("drops a late page of requests after a change of the %s", async (_name, change) => {
    let arrive: (value: unknown) => void = () => {};
    const page = () => {
      const { company, session } = env.w as { company: string; session: { user: { id: string } } };
      return act(async () => root.render(<Probe key={`${company}:${session.user.id}`} onRender={(value) => { history = value; }} />));
    };
    answers[JOBS] = () => ({ jobs: [{ jobId: "j_1", state: "ready" }], cursor: "j_1" });
    answers[`${JOBS}?cursor=j_1`] = () => new Promise((resolve) => (arrive = resolve));
    await page();
    expect(asked(`${JOBS}?cursor=j_1`)).toBe(1);
    answers[JOBS] = () => ({ jobs: [], cursor: "" });
    answers["/companies/c_2/intelligence/jobs"] = () => ({ jobs: [], cursor: "" });
    answers["/companies/c_2/chat/history?limit=50"] = () => ({ entries: [], keptDays: 30 });
    env.w = { ...env.w, ...change };
    await page();
    await act(async () => arrive({ jobs: [{ jobId: "j_0", state: "ready" }], cursor: "" }));
    expect(history).toMatchObject({ status: "ready", jobs: [] });
  });

  it("adds the older questions, each one once, and tries again after a failure", async () => {
    answers[`${HISTORY}?limit=50`] = () => ({ entries: [question("a"), question("b")], nextCursor: "n 1", keptDays: 30 });
    await show();
    expect(ids()).toEqual(["a", "b"]);
    await act(async () => history.loadOlder());
    expect(history.older?.state).toBe("failed");
    expect(ids()).toEqual(["a", "b"]);
    answers[`${HISTORY}?limit=50&cursor=n%201`] = () => ({ entries: [question("b"), question("c")] });
    await act(async () => history.loadOlder());
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(history.older).toBeUndefined();
  });

  it("keeps the list while the app reads again, and forgets it when the access is refused", async () => {
    await show();
    answers[JOBS] = () => new Promise(() => {});
    env.w = { ...env.w, executionEpoch: 2 };
    await show();
    expect(history.jobs).toHaveLength(1);
    answers[JOBS] = () => { throw new NativeApiError(403, "forbidden", "No"); };
    env.w = { ...env.w, executionEpoch: 3 };
    await show();
    expect(history.status).toBe("refused");
    expect(history.jobs).toEqual([]);
    expect(history.questions).toEqual([]);
  });

  it("shows the requests alone with a server that keeps no questions", async () => {
    answers[`${HISTORY}?limit=50`] = () => { throw new NativeApiError(404, "not_found", "No"); };
    await show();
    expect(history.status).toBe("ready");
    expect(history.keptDays).toBeUndefined();
    expect(history.problem).toBeUndefined();
    expect(history.jobs).toHaveLength(1);
  });

  it("says when a part, or everything, did not load", async () => {
    answers[`${HISTORY}?limit=50`] = () => { throw new NativeApiError(500, "internal", "Broken"); };
    await show();
    expect([history.status, history.problem]).toEqual(["ready", "part"]);
    answers[JOBS] = answers[`${HISTORY}?limit=50`];
    await act(async () => root.unmount());
    root = createRoot(document.createElement("div"));
    await show();
    expect(history.status).toBe("failed");
  });
});

describe("deleting", () => {
  it("takes one question away, also when it was deleted before", async () => {
    await show();
    answers[`DELETE ${HISTORY}/a`] = () => ({ id: "a" });
    await act(async () => history.remove("a"));
    expect(ids()).toEqual(["b"]);
    answers[`DELETE ${HISTORY}/b`] = () => { throw new NativeApiError(404, "not_found", "Gone"); };
    await act(async () => history.remove("b"));
    expect(ids()).toEqual([]);
    expect(history.jobs).toHaveLength(1);
  });

  it("keeps the question when the server did not delete it", async () => {
    await show();
    answers[`DELETE ${HISTORY}/a`] = () => { throw new NativeApiError(500, "internal", "Broken"); };
    await act(async () => expect(history.remove("a")).rejects.toThrow("Broken"));
    expect(ids()).toEqual(["a", "b"]);
  });

  it("deletes all of them and reads again", async () => {
    await show();
    answers[`DELETE ${HISTORY}`] = () => ({ id: "" });
    answers[`${HISTORY}?limit=50`] = () => ({ entries: [], keptDays: 30 });
    await act(async () => history.remove());
    expect(ids()).toEqual([]);
    expect(asked(`${HISTORY}?limit=50`)).toBe(2);
  });
});
