// @vitest-environment happy-dom
// U-TASK-06: no old data is shown, nothing is saved in the wrong company, and two fast ticks are both saved.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskChange, TaskWorkspace } from "./types";
import { REFRESH_MS, useTaskDetail, type ActCallbacks, type TaskDetail } from "./useTaskDetail";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../client", () => ({ client: env.client }));

interface Row {
  id: string;
  title: string;
  status: string;
  version: number;
  checklist: { id: string; text: string; done: boolean }[];
}
let server: Row;
let w: TaskWorkspace;
let shown: TaskDetail;
let root: Root;
const refresh = vi.fn(async () => {});
const failure = (status: number, code = "", message = "No") => Object.assign(new Error(message), { status, code });
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const answer = async (_path: string, method = "GET", body?: unknown) => {
  if (method === "GET") return { task: copy(server) };
  const { version, ...change } = body as { version: number };
  if (version !== server.version) throw failure(409, "version_conflict");
  server = { ...server, ...change, version: version + 1 };
  return { id: "t" };
};
const sent = () => env.client.request.mock.calls.filter(([, method]) => method && method !== "GET");

function Probe({ id = "t", keepShown = true, tell }: { id?: string; keepShown?: boolean; tell: (d: TaskDetail) => void }) {
  const detail = useTaskDetail(w, id, { keepShown });
  useEffect(() => void tell(detail));
  return null;
}
const show = (id?: string, keepShown?: boolean) =>
  act(async () => {
    root.render(<Probe id={id} keepShown={keepShown} tell={(detail) => (shown = detail)} />);
    await vi.advanceTimersByTimeAsync(0);
  });
const save = async (change: TaskChange, on?: ActCallbacks) => {
  let result: unknown;
  await act(async () => {
    result = await shown.act(shown.task!, change, on);
  });
  return result;
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.clearAllMocks();
  env.client.generation = 1;
  env.client.request.mockImplementation(answer);
  server = {
    id: "t", title: "Check", status: "todo", version: 1,
    checklist: [{ id: "a", text: "One", done: false }, { id: "b", text: "Two", done: false }],
  };
  w = {
    company: "c", session: { user: { id: "me" } }, foreground: true, policyEpoch: 1, recordEpoch: 0,
    work: { readBasis: "one", me: { id: "me" } }, refresh,
  } as unknown as TaskWorkspace;
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("reading", () => {
  it("reads the task and reads it again every 15 seconds", async () => {
    await show();
    expect(shown.task?.title).toBe("Check");
    server = { ...server, title: "New name", version: 2 };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REFRESH_MS);
    });
    expect(shown.task?.title).toBe("New name");
  });

  it("drops a late answer of another task", async () => {
    let late: (value: unknown) => void = () => {};
    env.client.request.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    await show("old");
    await show("t");
    await act(async () => late({ task: { ...server, title: "Old task" } }));
    expect(shown.task?.title).toBe("Check");
  });

  it("keeps the task without an answer, and clears it when the access is gone", async () => {
    await show();
    env.client.request.mockRejectedValueOnce(failure(0));
    await act(async () => shown.load());
    expect(shown.task?.title).toBe("Check");
    env.client.request.mockRejectedValueOnce(failure(404));
    await act(async () => shown.load());
    expect(shown.task).toBeNull();
    expect(shown.failure).toMatchObject({ status: 404 });
  });

  it.each([401, 403])("clears the task when the server says no with %s", async (status) => {
    await show();
    env.client.request.mockRejectedValueOnce(failure(status));
    await act(async () => shown.load());
    expect(shown.task).toBeNull();
    expect(shown.people).toEqual([]);
  });

  it("clears the task after any failure on the old page", async () => {
    await show("t", false);
    env.client.request.mockRejectedValueOnce(failure(0));
    await act(async () => shown.load());
    expect(shown.task).toBeNull();
  });
});

describe("saving", () => {
  it("sends the change with the version and reads again", async () => {
    await show();
    const committed = vi.fn();
    expect(await save({ status: "blocked", blockerReason: "Glass" }, { committed })).toEqual({ kind: "saved" });
    expect(sent()).toEqual([
      ["/companies/c/tasks/t", "PATCH", { version: 1, status: "blocked", blockerReason: "Glass" }],
    ]);
    expect(committed).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledWith("tasks");
    expect(shown.task?.version).toBe(2);
  });

  it("sends nothing when somebody else was faster", async () => {
    await show();
    server = { ...server, title: "Theirs", version: 2 };
    const changed = vi.fn();
    expect(await save({ status: "done" }, { changed })).toEqual({ kind: "changed" });
    expect(changed).toHaveBeenCalledOnce();
    expect(sent()).toEqual([]);
    expect(shown.task?.title).toBe("Theirs");
  });

  it("tells a conflict that comes in the last moment the same way", async () => {
    await show();
    const failed = vi.fn();
    env.client.request.mockImplementationOnce(answer).mockRejectedValueOnce(failure(409, "version_conflict"));
    expect(await save({ status: "done" }, { failed })).toEqual({ kind: "changed" });
    expect(failed).not.toHaveBeenCalled();
  });

  it("looks after a lost answer before it says failed", async () => {
    await show();
    env.client.request.mockImplementationOnce(answer).mockImplementationOnce(async (...call: [string, string, unknown]) => {
      await answer(...call);
      throw failure(0);
    });
    const failed = vi.fn();
    expect(await save({ status: "done" }, { failed, landed: (now) => now.status === "done" })).toEqual({ kind: "saved" });
    expect(failed).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(1);
  });

  it("tells a real failure once and keeps the task", async () => {
    await show();
    const error = failure(500);
    env.client.request.mockImplementationOnce(answer).mockRejectedValueOnce(error);
    const failed = vi.fn();
    expect(await save({ status: "done" }, { failed, landed: (now) => now.status === "done" })).toEqual({
      kind: "failed", error,
    });
    expect(failed).toHaveBeenCalledExactlyOnceWith(error, false);
    expect(shown.task?.status).toBe("todo");
    expect(shown.busy).toBe(false);
  });

  it("tells a failure that comes after the page was closed, and Try again then sends nothing", async () => {
    await show();
    let refuse: (error: Error) => void = () => {};
    env.client.request
      .mockImplementationOnce(answer)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
    const [failed, away, landed] = [vi.fn(), vi.fn(), vi.fn(() => false)];
    let running: Promise<unknown> = Promise.resolve();
    await act(async () => {
      running = shown.act(shown.task!, { status: "blocked" }, { failed, away, landed });
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => root.render(null));
    await act(async () => {
      refuse(failure(422));
      await running;
    });
    expect(failed).toHaveBeenCalledOnce();
    expect(away).not.toHaveBeenCalled();
    env.client.request.mockClear();
    await save({ status: "blocked" }, { failed, away, landed });
    shown.tick({ a: true }, { away });
    expect(away).toHaveBeenCalledTimes(2);
    expect(env.client.request).not.toHaveBeenCalled();
  });

  it("does not take the change of somebody else for its own", async () => {
    await show();
    server = { ...server, status: "in_progress", version: 2 };
    const [changed, committed] = [vi.fn(), vi.fn()];
    const landed = (task: { status: string }) => task.status === "in_progress";
    expect(await save({ status: "in_progress" }, { changed, committed, landed, ownOnly: true })).toEqual({ kind: "changed" });
    expect([changed.mock.calls.length, committed.mock.calls.length, sent().length]).toEqual([1, 0, 0]);
  });

  it("sends nothing after the company changed", async () => {
    await show();
    env.client.request.mockImplementationOnce(async () => {
      env.client.generation++;
      return { task: copy(server) };
    });
    expect(await save({ status: "done" })).toEqual({ kind: "nothing" });
    expect(sent()).toEqual([]);
  });

  it("sends a decision of the reviewer with the version", async () => {
    await show();
    await act(async () => {
      await shown.act(shown.task!, { decision: "request_changes", comment: "Too dark" });
    });
    expect(sent()).toEqual([
      ["/companies/c/tasks/t/review", "POST", { version: 1, decision: "request_changes", comment: "Too dark" }],
    ]);
  });

  it("says nothing on another task when the change of the first one ends late", async () => {
    let finish = () => {};
    env.client.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
      if (path.includes("/tasks/other")) return { task: { ...copy(server), id: "other", title: "Other task" } };
      if (method === "PATCH") await new Promise<void>((resolve) => (finish = () => resolve()));
      return answer(path, method, body);
    });
    await show();
    const committed = vi.fn();
    let result: unknown;
    let running = Promise.resolve();
    await act(async () => {
      running = shown.act(shown.task!, { status: "done" }, { committed }).then((value) => {
        result = value;
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()).toHaveLength(1);
    await show("other");
    await act(async () => {
      finish();
      await running;
    });
    expect(result).toEqual({ kind: "nothing" });
    expect(committed).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(shown.task?.title).toBe("Other task");
  });

  it("ignores a second tap while the first one runs", async () => {
    await show();
    await act(async () => {
      const first = shown.act(shown.task!, { status: "done" });
      expect(await shown.act(shown.task!, { status: "done" })).toEqual({ kind: "nothing" });
      await first;
    });
    expect(sent()).toHaveLength(1);
  });
});

describe("ticks", () => {
  const done = () => shown.task?.checklist?.map((item) => item.done);

  it("shows two fast ticks at once and saves both", async () => {
    await show();
    await act(async () => {
      shown.tick({ a: true });
      shown.tick({ b: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(done()).toEqual([true, true]);
    expect(server.checklist.map((item) => item.done)).toEqual([true, true]);
  });

  it("puts the tick back when it is not saved, and tells which one", async () => {
    await show();
    const failed = vi.fn();
    env.client.request.mockImplementationOnce(answer).mockRejectedValueOnce(failure(0));
    await act(async () => {
      shown.tick({ a: true }, { failed });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(done()).toEqual([false, false]);
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 0 }), { a: true });
  });

  it("saves the ticks before the next step, without a conflict with itself", async () => {
    await show();
    await act(async () => {
      shown.tick({ a: true });
      await shown.act(shown.task!, { status: "in_review" });
    });
    expect(server).toMatchObject({ status: "in_review", version: 3 });
    expect(server.checklist[0].done).toBe(true);
  });
});
