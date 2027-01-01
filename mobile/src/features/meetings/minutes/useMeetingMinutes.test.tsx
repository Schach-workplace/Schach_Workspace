// @vitest-environment happy-dom
// The minutes of a meeting: when they are read again, what an older server means, the host's actions, and the notice
// that comes once for each person and meeting.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMeetingMinutes, useMinutesNotice, type MinutesOptions, type RoomMinutes } from "./useMeetingMinutes";

const env = vi.hoisted(() => ({
  w: { foreground: true },
  request: vi.fn(),
  client: { generation: 1, request: (...args: unknown[]): unknown => env.request(...args) },
  hints: new Set<(hint: object) => void>(),
  release: vi.fn(),
}));
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      onHint(listener: (hint: object) => void) {
        env.hints.add(listener);
        return () => env.hints.delete(listener);
      },
    },
    release: env.release,
  }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PATH = "/companies/c/calls/call/minutes";
const error = (status: number) => Object.assign(new Error("no"), { status });
let root: Root;
let tools: RoomMinutes;
let person: string;
type PageProps = { enabled: boolean; options?: MinutesOptions; onTools: (now: RoomMinutes) => void };
function Page({ enabled, options, onTools }: PageProps) {
  const minutes = useMeetingMinutes("c", "call", enabled, options);
  onTools({ ...minutes, ...useMinutesNotice(person, minutes.minutes) });
  return null;
}
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const show = async (options?: MinutesOptions, enabled = true) => {
  await act(async () => root.render(<Page enabled={enabled} options={options} onTools={(now) => (tools = now)} />));
  await wait(10);
};
const reads = () => env.request.mock.calls.filter(([, method]) => !method).length;
const answer = (more: object) => env.request.mockResolvedValue({ state: "listening", retentionDays: 90, ...more });

let meetings = 0;
beforeEach(() => {
  vi.useFakeTimers();
  env.request.mockReset();
  env.release.mockClear();
  env.hints.clear();
  env.w = { foreground: true };
  env.client.generation = 1;
  person = `me|meeting ${++meetings}`;
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("asks nothing while it is not wanted", async () => {
  await show(undefined, false);
  await wait(60_000);
  expect(env.request).not.toHaveBeenCalled();
  expect(tools.minutes).toBe(null);
});

it("reads again until the minutes are ready, and then stops", async () => {
  answer({ state: "writing" });
  await show();
  expect(env.request).toHaveBeenCalledWith(PATH, undefined, undefined);
  expect(tools.minutes?.state).toBe("writing");
  const before = reads();
  answer({ state: "ready", recapId: "r" });
  await wait(30_000);
  expect(reads()).toBe(before + 1);
  expect(tools.minutes).toMatchObject({ state: "ready", recapId: "r" });
  await wait(300_000);
  expect(reads()).toBe(before + 1);
});

it("stops in the background and after the page is closed, and reads at once when the app comes back", async () => {
  answer({});
  await show();
  env.w = { foreground: false };
  await show();
  const before = reads();
  await wait(120_000);
  expect(reads()).toBe(before);
  env.w = { foreground: true };
  await show();
  expect(reads()).toBe(before + 1);
  await act(async () => root.render(null));
  await wait(120_000);
  expect(reads()).toBe(before + 1);
});

it("keeps the last answer without internet, and goes on asking", async () => {
  answer({});
  await show();
  env.request.mockRejectedValue(new TypeError("Network request failed"));
  const before = reads();
  for (let i = 0; i < 3; i++) await wait(30_000);
  expect(reads()).toBeGreaterThan(before + 1);
  expect(tools.minutes?.state).toBe("listening");
});

it("tries again when the first answer does not come", async () => {
  env.request.mockRejectedValueOnce(new TypeError("Network request failed"));
  await show();
  expect(tools.minutes).toBe(null);
  answer({ state: "none" });
  await wait(30_000);
  expect(tools.minutes?.state).toBe("none");
});

it("takes an older server as not available, and does not ask it again", async () => {
  env.request.mockRejectedValue(error(404));
  await show({ live: true });
  expect(tools.minutes?.state).toBe("unavailable");
  await wait(300_000);
  expect(reads()).toBe(1);
});

it("drops an answer that belongs to another session", async () => {
  env.request.mockImplementation(async () => {
    env.client.generation++;
    return { state: "listening" };
  });
  await show();
  expect(tools.minutes).toBe(null);
});

it("sees in a running meeting that the host started the minutes again", async () => {
  answer({ state: "off", reason: "meeting_switch" });
  await show({ live: true, conversationId: "room" });
  expect(tools.minutes?.state).toBe("off");
  const before = reads();
  const hint = (more: object) => act(async () => env.hints.forEach((tell) => tell({ kind: "event", eventKind: "call.updated", ...more })));
  await hint({ conversationId: "other" });
  expect(reads()).toBe(before);
  answer({});
  await act(async () => env.hints.forEach((tell) => tell({ kind: "refetch_required" })));
  expect(tools.minutes?.state).toBe("listening");
  await act(async () => root.render(null));
  expect(env.hints.size).toBe(0);
  expect(env.release).toHaveBeenCalled();
});

it("lets the host stop, start and try again, one action at a time", async () => {
  answer({ canControl: true });
  await show();
  for (const [action, state] of [["stop", "off"], ["start", "listening"], ["retry", "writing"]] as const) {
    answer({ state, canControl: true });
    let results: boolean[] = [];
    await act(async () => void (results = await Promise.all([tools[action](), tools[action]()])));
    expect(results).toEqual([true, false]);
    expect(env.request.mock.calls.filter(([path]) => path === `${PATH}/${action}`)).toEqual([[`${PATH}/${action}`, "POST", undefined]]);
    expect(tools.minutes?.state).toBe(state);
  }
});

it("says why an action did not work, and keeps the state", async () => {
  answer({ canControl: true });
  await show();
  env.request.mockImplementation(async (_path: string, method?: string) => {
    if (method) throw error(403);
    return { state: "listening", canControl: false };
  });
  let worked = true;
  await act(async () => void (worked = await tools.stop()));
  await wait(10);
  expect(worked).toBe(false);
  expect(tools.problem).toBe("Only the host can change the minutes.");
  expect(tools.busy).toBe("");
  expect(tools.minutes).toMatchObject({ state: "listening", canControl: false });
  await act(async () => tools.clearProblem());
  expect(tools.problem).toBe("");
});

it("tells each person once in each meeting, also after the page was closed and when the minutes start again", async () => {
  answer({ state: "off" });
  await show({ live: true });
  expect(tools.notice).toBe(null);
  answer({});
  await wait(30_000);
  expect(tools.notice?.retentionDays).toBe(90);
  await act(async () => tools.noticeRead());
  expect(tools.notice).toBe(null);
  await act(async () => root.render(null));
  await show({ live: true });
  expect(tools.minutes?.state).toBe("listening");
  expect(tools.notice).toBe(null);
  person = `me|meeting ${++meetings}`;
  await show({ live: true });
  expect(tools.notice).not.toBe(null);
});
