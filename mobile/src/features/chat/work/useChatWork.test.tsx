// @vitest-environment happy-dom
// M7-T21.4: the work of a chat goes away with the access to it, and a poll never makes it flicker.
// The cases come from the test of the old part (LinkedWork).
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notAvailableText } from "../../shell/accessRule";
import { useChatWork, useRoomExpenses } from "./useChatWork";

const env = vi.hoisted(() => {
  const request = vi.fn();
  return { request, client: { endpoint: "https://test", generation: 1, request } };
});
vi.mock("../../../client", () => ({ client: env.client }));

type Workspace = Parameters<typeof useChatWork>[0];
const POLL_MS = 15_000;
const workspace = (over: Record<string, unknown> = {}) =>
  ({
    company: "c",
    session: { user: { id: "u" } },
    work: { me: { id: "u", role: "member" }, readBasis: "basis", financeScope: "personal" },
    foreground: true,
    policyEpoch: 1,
    recordEpoch: 1,
    ...over,
  }) as unknown as Workspace;

const tab = { id: "t1", kind: "task", state: "available", position: 1, canRemove: true, targetId: "k", task: { id: "k", title: "Top task", status: "todo" } };
const source = { messageId: "m", revision: 1, currentRevision: 1, outOfDate: false };
const refusal = (status: number) => Object.assign(new Error("Server answer"), { status });
let answers: { tabs: unknown; tasks: unknown; sources: unknown };
const answer = (value: unknown) => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value));

let root: Root;
let now: ReturnType<typeof useChatWork>;
let expenses: ReturnType<typeof useRoomExpenses>;
function Work({ w, room }: { w: Workspace; room: string }) {
  const value = useChatWork(w, room);
  useLayoutEffect(() => {
    now = value;
  });
  return null;
}
function Expenses() {
  const value = useRoomExpenses("c", "a");
  useLayoutEffect(() => {
    expenses = value;
  });
  return null;
}
const show = (w = workspace(), room = "a") => act(async () => root.render(<Work w={w} room={room} />));
const poll = () => act(async () => void (await vi.advanceTimersByTimeAsync(POLL_MS)));
const titles = () => now.rows.map(({ task }) => task.title);
/** Every request waits until it is let go. */
function hold() {
  const waiting: (() => void)[] = [];
  const before = env.request.getMockImplementation()!;
  env.request.mockImplementation(
    (path: string) => new Promise((resolve, reject) => waiting.push(() => void before(path).then(resolve, reject))),
  );
  return async () => {
    env.request.mockImplementation(before);
    await act(async () => waiting.splice(0).forEach((go) => go()));
  };
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  env.client.generation = 1;
  answers = {
    tabs: { tabs: [tab] },
    tasks: { tasks: [{ id: "k", title: "Pour the slab" }] },
    sources: { sources: [source] },
  };
  env.request.mockImplementation((path: string) =>
    answer(path.endsWith("/tabs") ? answers.tabs : path.endsWith("/sources") ? answers.sources : answers.tasks),
  );
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  env.request.mockReset();
});

describe("useChatWork", () => {
  it("keeps the work on the page while a new answer is on its way", async () => {
    await show();
    expect(titles()).toEqual(["Pour the slab"]);
    const go = hold();
    await poll();
    expect(titles()).toEqual(["Pour the slab"]);
    expect(now.tabs).toHaveLength(1);
    expect(now.loading).toBe(false);
    await go();
    expect(titles()).toEqual(["Pour the slab"]);
  });

  it("shows nothing after a change of the access until the server answered again", async () => {
    await show();
    const go = hold();
    await show(workspace({ recordEpoch: 2 }));
    expect(titles()).toEqual([]);
    expect(now.loading).toBe(true);
    await go();
    expect(titles()).toEqual(["Pour the slab"]);
    // The rules of the company changed: the top of the chat goes too
    const again = hold();
    await show(workspace({ recordEpoch: 2, policyEpoch: 2 }));
    expect(now.tabs).toEqual([]);
    expect(titles()).toEqual([]);
    await again();
    expect(now.tabs).toHaveLength(1);
  });

  it("never shows the work of one chat in another, also not with a late answer", async () => {
    const first = env.request.getMockImplementation()!;
    env.request.mockImplementation((path: string) =>
      path.includes("/conversations/b/") ? answer({ tabs: [], tasks: [] }) : first(path),
    );
    await show();
    const go = hold();
    await poll(); // asks for the first chat
    await show(workspace(), "b");
    expect(now.tabs).toEqual([]);
    expect(titles()).toEqual([]);
    await go();
    expect(now.tabs).toEqual([]);
    expect(titles()).toEqual([]);
    expect(now.loading).toBe(false);
    expect(env.request.mock.calls.some(([path]) => path === "/companies/c/conversations/b/work-links")).toBe(true);
  });

  it("drops a task when no message of it can be read any more", async () => {
    await show();
    answers.sources = { sources: [] };
    await poll();
    expect(titles()).toEqual([]);
    expect(now.error).toBe("");
  });

  it.each([
    ["the tasks", "tasks"],
    ["the message of a task", "sources"],
  ] as const)("tells nothing when the server refuses %s", async (_name, part) => {
    answers[part] = refusal(403);
    await show();
    expect(titles()).toEqual([]);
    expect(now.error).toBe(notAvailableText);
  });

  it("drops everything when the chat is refused later", async () => {
    await show();
    answers = { tabs: refusal(403), tasks: refusal(404), sources: refusal(404) };
    await poll();
    expect(titles()).toEqual([]);
    expect(now.tabs).toEqual([]);
    expect([now.tabError, now.error]).toEqual([notAvailableText, notAvailableText]);
  });

  it("takes a 404 of the top of the chat as nothing there, and any other failure as an error", async () => {
    answers.tabs = refusal(404);
    await show();
    expect(now.tabs).toEqual([]);
    expect(now.tabError).toBe("");
    expect(titles()).toEqual(["Pour the slab"]);
    answers.tabs = { tabs: [tab] };
    await poll();
    expect(now.tabs).toHaveLength(1);
    answers.tabs = refusal(500);
    await poll();
    expect(now.tabs).toEqual([]);
    expect(now.tabError).toContain("Server answer");
    expect(titles()).toEqual(["Pour the slab"]);
  });

  it("asks nothing in the background", async () => {
    await show(workspace({ foreground: false }));
    await poll();
    expect(env.request).not.toHaveBeenCalled();
  });

  it("changes the top of the chat and reads it again, or says why not", async () => {
    await show();
    answers.tabs = { tabs: [] };
    let failure = "not asked";
    await act(async () => void (failure = await now.change("/conversations/a/tabs/t1", "DELETE")));
    expect(failure).toBe("");
    expect(now.tabs).toEqual([]);
    env.request.mockImplementationOnce(() => Promise.reject(new Error("Not allowed here.")));
    await act(async () => void (failure = await now.change("/conversations/a/tabs", "POST", {})));
    expect(failure).toBe("Not allowed here.");
  });
});

describe("useRoomExpenses", () => {
  const expense = { id: "e1", title: "Sand", status: "draft", amountMinor: 120_050, currency: "INR" };
  let list: unknown;
  beforeEach(() => {
    list = { expenses: [expense] };
    env.request.mockImplementation(() => answer(list));
  });
  const open = () => act(async () => root.render(<Expenses />));

  it("removes an amount that the server does not give any more, or when the read fails", async () => {
    await open();
    expect(expenses.links).toMatchObject([{ id: "e1", title: "Sand" }]);
    expect(expenses.links?.[0].amount).toContain("1,200.50");
    list = { expenses: [] };
    await poll();
    expect(expenses).toEqual({ links: [], failed: false });
    list = { expenses: [expense] };
    await poll();
    expect(expenses.links).toHaveLength(1);
    list = refusal(500);
    await poll();
    expect(expenses).toEqual({ links: [], failed: true });
  });

  it("drops an answer that comes after another person signed in", async () => {
    const go = hold();
    await open();
    env.client.generation = 2;
    await go();
    expect(expenses).toEqual({ links: undefined, failed: false });
  });
});
