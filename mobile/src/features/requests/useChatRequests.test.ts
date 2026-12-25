// @vitest-environment happy-dom
// U-REQ-02: the text about the limit, times that do not exist or come twice, who may do what, and late answers.
// From src/Intake.test.tsx.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import type { WorkData } from "../shell/workspaceTypes";
import {
  deadlineOf, limitText, mayAssign, mayClose, oldestOpenText, useChatRequest, useChatRequests, type ChatRequest,
} from "./useChatRequests";

const env = vi.hoisted(() => ({
  w: {} as any,
  request: vi.fn(),
  client: { endpoint: "https://fixture.test", generation: 1, request: (..._all: unknown[]): unknown => undefined },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("react-native", () => ({}));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const NEW_YORK = "America/New_York";
const row = (id: string, more: Partial<ChatRequest> = {}): ChatRequest => ({
  id, createdBy: "meera", departmentId: "mfg", title: "Drill", summary: "It is broken", state: "open", version: 2,
  createdAt: "2026-12-12T06:00:00Z", ...more,
});
const many = (count: number) => Array.from({ length: count }, (_, at) => row(`r${at}`));
const draft = { ownerId: "me", reviewerId: "", date: "", time: "", instant: "" };

describe("limit of 100", () => {
  it("is said only for an older server, which has no next page", () => {
    expect(limitText({ requests: many(100) })).toBe("Only the 100 oldest requests are shown.");
    expect(limitText({ requests: many(99) })).toBe("");
    expect(limitText({ requests: many(100), hasMore: true })).toBe("");
  });
});

describe("age of the oldest open request", () => {
  const now = new Date("2026-12-24T12:00:00Z");
  it("counts the days of the company, and only open requests", () => {
    const old = row("a", { state: "resolved", createdAt: "2026-01-01T06:00:00Z" });
    expect(oldestOpenText([old, row("b")], "Asia/Kolkata", now)).toBe("The oldest open request is 12 days old.");
    expect(oldestOpenText([row("b", { createdAt: "2026-12-23T06:00:00Z" })], "Asia/Kolkata", now)).toBe(
      "The oldest open request is 1 day old.",
    );
    // 20:00 in UTC is the next day in India
    expect(oldestOpenText([row("b", { createdAt: "2026-12-23T20:00:00Z" })], "Asia/Kolkata", now)).toBe(
      "The oldest open request is from today.",
    );
    expect(oldestOpenText([old], "Asia/Kolkata", now)).toBe("");
  });
});

describe("deadline", () => {
  it("must be there, and without a time it is the whole day", () => {
    expect(deadlineOf(draft, NEW_YORK)).toMatchObject({ problem: { field: "date" } });
    expect(deadlineOf({ ...draft, date: "2026-10-12" }, NEW_YORK)).toMatchObject({
      value: { dueDate: "2026-10-12", deadlineMode: "all_day" },
    });
  });

  it("refuses a time that the clock jumps over", () => {
    expect(deadlineOf({ ...draft, date: "2026-03-08", time: "02:30" }, NEW_YORK)).toEqual({
      problem: { field: "time", text: "This time does not exist on this day. Choose another time." }, choices: [],
    });
  });

  it("asks which one when a time comes twice", () => {
    const twice = { ...draft, date: "2026-11-01", time: "01:30" };
    const asked = deadlineOf(twice, NEW_YORK);
    expect(asked).toMatchObject({ choices: ["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"] });
    expect(deadlineOf({ ...twice, instant: "2026-11-01T06:30:00.000Z" }, NEW_YORK)).toMatchObject({
      value: { dueAt: "2026-11-01T06:30:00.000Z", dueTimezone: NEW_YORK },
    });
  });
});

describe("rights", () => {
  const work = (role: string, departmentId = "") => ({ me: { id: "me", role, departmentId } }) as unknown as WorkData;
  it("lets leaders and the head of the team give it to a person", () => {
    expect(mayAssign(work("admin"), row("a"))).toBe(true);
    expect(mayAssign(work("head", "mfg"), row("a"))).toBe(true);
    expect(mayAssign(work("head", "eng"), row("a"))).toBe(false);
    expect(mayAssign(work("head"), row("a", { departmentId: "" }))).toBe(false);
    expect(mayAssign(work("member", "mfg"), row("a"))).toBe(false);
  });
  it("lets also the person who asked close it, but never a viewer", () => {
    expect(mayClose(work("member"), row("a", { createdBy: "me" }))).toBe(true);
    expect(mayClose(work("member"), row("a"))).toBe(false);
    expect(mayClose(work("viewer"), row("a", { createdBy: "me" }))).toBe(false);
  });
});

describe("reading and changing", () => {
  let root: Root;
  let list: ReturnType<typeof useChatRequests>;
  let one: ReturnType<typeof useChatRequest>;
  const seen = (nextList: typeof list, nextOne: typeof one) => {
    list = nextList;
    one = nextOne;
  };
  function Probe() {
    seen(useChatRequests(), useChatRequest("r"));
    return null;
  }
  const show = () => act(async () => root.render(createElement(Probe)));
  const reply = (path: string) => (path.includes("?limit") ? { requests: [row("r")] } : { request: row("r") });

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    env.client.generation = 1;
    env.client.request = env.request;
    env.request.mockReset().mockImplementation(async (path: string) => reply(path));
    env.w = {
      company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, session: { user: { id: "me" } },
      work: { me: { id: "me", role: "admin" } }, refresh: vi.fn(async () => {}),
    };
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => act(async () => root.unmount()));

  it("gives it to a person with the version, the words and the moment of the request", async () => {
    await show();
    const deadline = deadlineOf({ ...draft, date: "2026-10-12", time: "16:00" }, "Asia/Kolkata");
    if (!("value" in deadline)) throw new Error("The time is right");
    let result: unknown;
    await act(async () => {
      result = await one.assign(one.request!, { ...draft, reviewerId: "dev" }, deadline.value);
    });
    expect(result).toEqual({ kind: "done" });
    const [path, method, body] = env.request.mock.calls.find(([, how]) => how === "POST")!;
    expect([path, method]).toEqual(["/companies/c/communication/requests/r/assign", "POST"]);
    expect(body).toMatchObject({
      expectedVersion: 2,
      task: {
        title: "Drill", description: "It is broken", ownerId: "me", reviewerId: "dev", requiresApproval: true,
        departmentId: "mfg", dueDate: "2026-10-12", deadlineMode: "timed", dueAt: "2026-10-12T10:30:00.000Z",
        dueTimezone: "Asia/Kolkata",
      },
    });
    expect(env.w.refresh).toHaveBeenCalledOnce();
  });

  it("reads the list again after a change of one request", async () => {
    await show();
    const reads = () => env.request.mock.calls.filter(([path]) => path.includes("?limit")).length;
    const before = reads();
    await act(async () => void (await one.close(one.request!, "cancelled", "Not needed")));
    expect(env.request).toHaveBeenCalledWith("/companies/c/communication/requests/r", "PATCH", {
      expectedVersion: 2, state: "cancelled", reason: "Not needed",
    });
    expect(reads()).toBe(before + 1);
  });

  it.each([
    [409, "answered"],
    [403, "gone"],
    [404, "gone"],
    [500, "failed"],
  ])("tells an answer with status %s as %s", async (status, kind) => {
    await show();
    env.request.mockImplementation(async (path: string, method?: string) => {
      if (method === "PATCH") throw new NativeApiError(status, "code", "Server words");
      return reply(path);
    });
    let result: any;
    await act(async () => {
      result = await one.close(one.request!, "resolved", "Done");
    });
    expect(result.kind).toBe(kind);
  });

  it("shows nothing of a request without the right, also when it was there before", async () => {
    await show();
    expect(one.request?.title).toBe("Drill");
    env.request.mockRejectedValue(new NativeApiError(404, "not_found", "Not found"));
    await act(async () => one.reload());
    expect(one).toMatchObject({ request: null, status: "refused" });
  });

  it("keeps the request when it was given to a person and the next reading fails", async () => {
    await show();
    env.request.mockImplementation(async (path: string, method?: string) => {
      if (method === "POST") return { task: { id: "t" } };
      throw new NativeApiError(503, "away", "Server away");
    });
    const deadline = deadlineOf({ ...draft, date: "2026-10-12", time: "16:00" }, "Asia/Kolkata");
    if (!("value" in deadline)) throw new Error("The time is right");
    let result: unknown;
    await act(async () => {
      result = await one.assign(one.request!, draft, deadline.value);
    });
    expect(result).toEqual({ kind: "done" });
    expect(one.request?.title).toBe("Drill");
  });

  it("ignores a late answer of another company", async () => {
    let finish!: (value: unknown) => void;
    env.request.mockImplementation((path: string) =>
      path.startsWith("/companies/c/") && path.includes("?limit")
        ? new Promise((resolve) => (finish = resolve))
        : Promise.resolve({ requests: [], hasMore: false, nextCursor: "", request: row("r") }),
    );
    await show();
    env.w = { ...env.w, company: "other" };
    await show();
    expect(list).toMatchObject({ status: "ready", rows: [] });
    await act(async () => finish({ requests: [row("old")] }));
    expect(list.rows).toEqual([]);
  });

  it("does nothing on a second tap, and nothing after the person changed", async () => {
    await show();
    let finish!: () => void;
    env.request.mockImplementation((path: string, method?: string) =>
      method === "PATCH" ? new Promise((resolve) => (finish = () => resolve({}))) : Promise.resolve(reply(path)),
    );
    const results: unknown[] = [];
    await act(async () => {
      void one.close(one.request!, "cancelled", "One").then((result) => results.push(result));
      void one.close(one.request!, "cancelled", "Two").then((result) => results.push(result));
    });
    expect(env.request.mock.calls.filter(([, method]) => method === "PATCH")).toHaveLength(1);
    env.client.generation = 2;
    await act(async () => finish());
    expect(results).toEqual([{ kind: "nothing" }, { kind: "nothing" }]);
  });
});
