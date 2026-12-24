// @vitest-environment happy-dom
// M9-T12.1: the cases of the old MeetingLiveSheet, for the hook.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../../client";
import { useMeetingLive } from "./useMeetingLive";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  typed: vi.fn(),
  sent: vi.fn(),
  app: [] as ((state: string) => void)[],
  lease: null as unknown,
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<typeof import("react-native")>("react-native-web")),
  AppState: {
    currentState: "active",
    addEventListener: (_event: string, listener: (state: string) => void) => {
      env.app.push(listener);
      return { remove: () => (env.app = env.app.filter((one) => one !== listener)) };
    },
  },
}));
vi.mock("../../../client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: env.request } };
});
vi.mock("../../../realtime", () => ({ acquireRealtime: () => env.lease }));
vi.mock("../../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed(typed);
    return env.sent;
  },
}));

const base = "/companies/c/meetings/m/occurrences/o";
const line = (seq: number, more: Record<string, unknown> = {}) => ({
  id: `l${seq}`, seq, authorKind: "member", authorName: "Alice", mine: false, body: `Line ${seq}`,
  createdAt: "2026-12-24T10:00:00Z", ...more,
});
const view = (more: Record<string, unknown> = {}) => ({
  occurrenceId: "o", state: "live", live: true, admitted: true, canHost: true, me: { kind: "member", key: "m:me" },
  chat: [line(1)], chatCursor: 1, chatMore: false, hands: [], polls: [], reactions: [], reactionCursor: 0,
  retentionDays: 365, pollAfterMs: 60_000, ...more,
});
const poll = { id: "p2", question: "Original?", options: ["A", "B"], state: "open", counts: [0, 0], votes: 0, audience: 3, myChoice: -1 };

let live: ReturnType<typeof useMeetingLive>;
let root: Root;
function Probe({ reading }: { reading?: boolean }) {
  const now = useMeetingLive({ company: "c", meetingId: "m", occurrenceId: "o", reading });
  useLayoutEffect(() => {
    live = now;
  });
  return null;
}
const later = (ms = 10) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const show = async (reading?: boolean) => {
  await act(async () => root.render(createElement(Probe, { reading })));
  await later();
};
/** Starts the work and lets everything that needs no time happen. */
const run = async (work: () => unknown) => {
  await act(async () => void work());
  await later();
};
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");
const gets = () => env.request.mock.calls.filter(([, method]) => method !== "POST");
/** Every POST to this path waits until the test answers it. */
function hold(end: string) {
  const held: { resolve: (value: unknown) => void; reject: (e: Error) => void }[] = [];
  env.request.mockImplementation((path: string, method?: string) =>
    method === "POST" && path.endsWith(end)
      ? new Promise((resolve, reject) => held.push({ resolve, reject }))
      : Promise.resolve(view()),
  );
  return held;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z") });
  vi.resetAllMocks();
  env.app = [];
  env.lease = null;
  env.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? {} : view()));
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("sends the same key again after a lost answer, and keeps what was typed in the meantime", async () => {
  const held = hold("/chat");
  await show();
  await run(() => live.setDraft("First message"));
  await run(() => live.send());
  await run(() => held[0].reject(new Error("Lost answer")));
  expect(live).toMatchObject({ draft: "First message", problem: "Lost answer", busy: "" });
  await run(() => live.send());
  await run(() => live.setDraft("Next message"));
  await run(() => held[1].resolve({ message: line(2, { mine: true, body: "First message" }) }));
  expect(posts()[0][2]).toEqual(posts()[1][2]);
  expect(live.draft).toBe("Next message");
  expect(live.chat.map(({ body }) => body)).toEqual(["Line 1", "First message"]);
  expect(env.sent).not.toHaveBeenCalled();
});

it("empties the message box after sending, and refuses an empty message", async () => {
  await show();
  await run(() => live.send());
  expect(live.problem).toBe("Write a message first.");
  expect(posts()).toEqual([]);
  env.request.mockImplementation(async (_path: string, method?: string) =>
    method === "POST" ? { message: line(2, { mine: true, body: "Hi" }) } : view());
  await run(() => live.setDraft("Hi"));
  await run(() => live.send());
  expect(live.draft).toBe("");
  expect(env.sent).toHaveBeenCalledOnce();
});

it("empties everything when the server refuses the meeting, and keeps it when the server is down", async () => {
  await show();
  await run(() => live.setDraft("About Sam"));
  const again = async (status: number) => {
    env.request.mockRejectedValue(new NativeApiError(status, "", "Server answer"));
    await run(() => env.app.forEach((tell) => tell("active")));
  };
  await again(503);
  expect(live).toMatchObject({ draft: "About Sam", loadError: "Server answer", stopped: false });
  expect(live.chat).toHaveLength(1);
  await again(403);
  expect(live).toMatchObject({ draft: "", chat: [], view: null, stopped: true, canAct: false });
  expect(live.loadError).toBe("This is not available any more.");
  const before = gets().length;
  await later(200_000);
  expect(gets()).toHaveLength(before);
});

it("starts a poll with the same key again, and keeps the edits of the meantime", async () => {
  const held = hold("/polls");
  await show();
  await run(() => {
    live.setQuestion("Original?");
    live.setOption(0, "A");
  });
  await run(() => live.startPoll());
  expect(live.problem).toBe("Give 2 to 10 options.");
  expect(posts()).toEqual([]);
  await run(() => live.setOption(1, "B"));
  await run(() => live.startPoll());
  await run(() => held[0].reject(new Error("Lost answer")));
  await run(() => live.startPoll());
  await run(() => live.setQuestion("Next question?"));
  await run(() => held[1].resolve({ poll }));
  expect(posts()[0][2]).toEqual(posts()[1][2]);
  expect(posts()[0][2]).toMatchObject({ question: "Original?", options: ["A", "B"] });
  expect(live.question).toBe("Next question?");
  expect(live.options).toEqual(["A", "B"]);
});

it("allows at most ten options", async () => {
  await show();
  for (let i = 0; i < 12; i++) await run(() => live.addOption());
  expect(live.options).toHaveLength(10);
});

it("loads the next page of an ended meeting only when asked, also after a failure", async () => {
  const ended = { state: "ended", live: false, admitted: false, pollAfterMs: 0 };
  env.request.mockResolvedValue(view({ ...ended, chatMore: true }));
  await show();
  await later(60_000);
  expect(gets()).toHaveLength(1);
  env.request.mockRejectedValueOnce(new Error("Page failed"));
  await run(() => live.retry());
  expect(live.loadError).toBe("Page failed");
  env.request.mockResolvedValue(view({ ...ended, chat: [line(2)], chatCursor: 2 }));
  await run(() => live.retry());
  expect(live.chat.map(({ seq }) => seq)).toEqual([1, 2]);
  expect(live).toMatchObject({ loadError: "", canAct: false, host: false });
});

it("loads all pages at once while the meeting runs", async () => {
  env.request.mockImplementation(async (path: string) =>
    path.includes("chatAfter=0") ? view({ chatMore: true }) : view({ chat: [line(2)], chatCursor: 2 }));
  await show();
  await later();
  expect(live.chat.map(({ seq }) => seq)).toEqual([1, 2]);
  expect(live.news).toBe(false);
});

it("raises and lowers hands", async () => {
  await show();
  await run(() => live.raiseHand());
  await run(() => live.lowerHand());
  await run(() => live.lowerHandOf("g:g1"));
  await run(() => live.lowerAllHands());
  expect(posts().map(([path, , body]) => [path, body])).toEqual([
    [`${base}/hands/raise`, {}],
    [`${base}/hands/lower`, {}],
    [`${base}/hands/lower`, { participantKey: "g:g1" }],
    [`${base}/hands/lower`, { all: true }],
  ]);
});

it("stops after ten reactions in ten seconds", async () => {
  await show();
  for (let i = 0; i < 12; i++) await run(() => live.react("👏"));
  expect(posts()).toHaveLength(10);
  expect(live.problem).toBe("Too many reactions. Wait a few seconds.");
  await later(10_000);
  await run(() => live.react("👏"));
  expect(posts()).toHaveLength(11);
});

it("shows a reaction for five seconds", async () => {
  const clap = { seq: 1, emoji: "👏", kind: "member", userId: "u", name: "Alice", at: "2020-01-01T00:00:00Z" };
  env.request.mockImplementation(async (path: string) =>
    path.includes("reactionAfter=0") ? view({ reactions: [clap], reactionCursor: 1 }) : view({ reactionCursor: 1 }));
  await show();
  await later(4900);
  expect(live.reactions).toHaveLength(1);
  await later(100);
  expect(live.reactions).toEqual([]);
});

it("marks only messages that came after this person, until the chat is open", async () => {
  await show();
  expect(live.news).toBe(false);
  env.request.mockResolvedValue(view({ chat: [line(2)], chatCursor: 2 }));
  await later(60_000);
  expect(live.news).toBe(true);
  await show(true);
  expect(live.news).toBe(false);
  await show(false);
  expect(live.news).toBe(false);
});

it("asks nothing in the background, and at once when the person comes back", async () => {
  env.request.mockImplementation(async (path: string) =>
    path.includes("chatAfter=1") ? view({ chat: [], removed: [1] }) : view());
  await show();
  await run(() => env.app.forEach((tell) => tell("background")));
  await later(300_000);
  expect(gets()).toHaveLength(1);
  await run(() => env.app.forEach((tell) => tell("active")));
  expect(gets()).toHaveLength(2);
  expect(live.chat).toEqual([]);
});

it("reads at once after a live signal of this meeting date", async () => {
  let tell: (frame: { occurrenceId: string }) => void = () => {};
  const release = vi.fn();
  env.lease = {
    release,
    connection: {
      status: "open",
      onStatus: () => () => {},
      onMeetingLive: (listener: typeof tell) => {
        tell = listener;
        return () => {};
      },
    },
  };
  await show();
  await run(() => tell({ occurrenceId: "other" }));
  expect(gets()).toHaveLength(1);
  await run(() => tell({ occurrenceId: "o" }));
  expect(gets()).toHaveLength(2);
  await act(async () => root.unmount());
  expect(release).toHaveBeenCalledOnce();
  root = createRoot(document.createElement("div"));
});
