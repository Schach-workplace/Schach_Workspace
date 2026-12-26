// @vitest-environment happy-dom
// U-COMP-02: a wrong range is stopped, the same key goes out again after a lost answer, a download is used only when the
// phone can share, and the errors are clear.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordProblems, useRecordExports } from "./useRecordExports";

const env = vi.hoisted(() => ({
  client: { generation: 1 }, request: vi.fn(), csv: vi.fn(), share: vi.fn(), canShare: true, keys: 0, typed: false, sent: vi.fn(),
}));
vi.mock("../../../client", () => ({ client: Object.assign(env.client, { request: env.request, requestAuditCsv: env.csv }) }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key${++env.keys}` }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: async () => env.canShare }));
vi.mock("../../../shareDocument", () => ({ shareDocument: env.share }));
vi.mock("../../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.sent;
  },
}));

const PATH = "/companies/c/connect/v2/policy/audit-exports";
const row: any = { id: "x", state: "approved", purpose: "Audit", canDownload: true };
const refusal = (status: number, code: string, words = "No") => Object.assign(new Error(words), { status, code });
let root: Root;
let record: ReturnType<typeof useRecordExports>;
function Harness({ allowed }: { allowed: boolean }) {
  const now = useRecordExports("c", allowed, true);
  useLayoutEffect(() => {
    record = now;
  });
  return null;
}
const run = async <T,>(step: () => T | Promise<T>): Promise<T> => {
  let answer!: T;
  await act(async () => {
    answer = await step();
  });
  return answer;
};
const show = (allowed = true) => run(() => root.render(createElement(Harness, { allowed })));
const writes = () => env.request.mock.calls.filter(([, method]) => method);

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z"), toFake: ["Date"] });
  vi.clearAllMocks();
  env.canShare = true;
  env.keys = 0;
  env.request.mockReset().mockImplementation(async (_path: string, method?: string) => (method ? {} : { exports: [row] }));
  env.csv.mockReset().mockResolvedValue(new Uint8Array([1]));
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("the fields", () => {
  const good = { from: "2026-12-17", to: "2026-12-24", prefix: "", purpose: "Audit" };
  it.each([
    [{}, {}],
    [{ from: "2026-12-25", to: "2026-12-26" }, { dates: "The first day cannot be in the future." }],
    [{ to: "2026-12-16" }, { dates: "The last day is before the first day." }],
    [{ from: "2025-12-24" }, {}],
    [{ from: "2025-12-23" }, { dates: "Choose one year or less." }],
    [{ from: "" }, { dates: "Choose both days." }],
    [{ prefix: "Connect" }, { prefix: "Use only small letters, numbers and _, for example connect_policy." }],
    [{ purpose: " " }, { purpose: "Write what you need the file for." }],
    [{ purpose: "x".repeat(501) }, { purpose: "Write 500 characters or less." }],
  ])("%j gives %j", (patch, problems) => {
    expect(recordProblems({ ...good, ...patch }, "2026-12-24")).toEqual(problems);
  });

  it("sends nothing while something is wrong", async () => {
    expect(await run(() => record.ask())).toBe(false);
    expect(writes()).toEqual([]);
  });
});

describe("a request", () => {
  const body = { scope: "connect_audit", from: "2026-12-17", to: "2026-12-24", actionPrefix: "", purpose: "Audit" };
  const fill = () => run(() => record.set({ from: "2026-12-17", purpose: " Audit " }));

  it("sends the same request with the same key after a lost answer", async () => {
    await fill();
    env.request.mockRejectedValueOnce(refusal(0, "network"));
    expect(await run(() => record.ask())).toBe(false);
    expect(record.unsure).toBe(true);
    expect(record.error).toContain("It is never sent twice.");
    await run(() => record.set({ purpose: "Something else" }));
    expect(await run(() => record.ask())).toBe(true);
    expect(writes()).toEqual([
      [PATH, "POST", { ...body, retryKey: "key1" }],
      [PATH, "POST", { ...body, retryKey: "key1" }],
    ]);
    expect(record.unsure).toBe(false);
    expect(record.fields).toMatchObject({ from: "2026-12-17", purpose: "" });
  });

  it("holds what was typed until it is sent", async () => {
    expect(env.typed).toBe(false);
    await run(() => record.set({ prefix: "room", purpose: "Audit" }));
    expect(env.typed).toBe(true);
    env.request.mockRejectedValueOnce(refusal(422, "invalid", "Not possible."));
    await run(() => record.ask());
    expect(env.sent).not.toHaveBeenCalled();
    expect(env.typed).toBe(true);
    expect(await run(() => record.ask())).toBe(true);
    expect(env.sent).toHaveBeenCalledOnce();
    expect(env.typed).toBe(false);
  });

  it("puts a range that is too large at the dates", async () => {
    await fill();
    env.request.mockRejectedValueOnce(refusal(422, "export_too_large", "Choose a shorter range."));
    expect(await run(() => record.ask())).toBe(false);
    expect(record.refused).toEqual({ dates: "Choose a shorter range." });
    expect(record.error).toBe("");
  });
});

describe("a decision", () => {
  it("says it clearly when nobody may approve the own request", async () => {
    env.request.mockRejectedValueOnce(refusal(403, "self_approval_denied"));
    expect(await run(() => record.decide(row, "approve"))).toBe(false);
    expect(record.error).toBe("Another administrator must decide your export request.");
  });

  it("sends the decision and reads the list again", async () => {
    expect(await run(() => record.decide(row, "reject"))).toBe(true);
    expect(writes()).toEqual([[`${PATH}/x/reject`, "POST", {}]]);
    expect(env.request).toHaveBeenLastCalledWith(PATH);
  });
});

describe("the file", () => {
  it("uses no download when this phone cannot share", async () => {
    env.canShare = false;
    expect(await run(() => record.share(row))).toBe(false);
    expect(env.csv).not.toHaveBeenCalled();
    expect(record.error).toBe("Sharing is unavailable on this device.");
  });

  // Android: the share page is another app. The app gives up its access meanwhile, so the client is a new one afterwards
  it("is shared, also when the access was given up behind the share page", async () => {
    env.share.mockImplementationOnce(async () => {
      env.client.generation++;
    });
    expect(await run(() => record.share(row))).toBe(true);
  });
  it("is not shared when another company opened before", async () => {
    env.csv.mockImplementationOnce(async () => {
      env.client.generation++;
      return new Uint8Array([1]);
    });
    expect(await run(() => record.share(row))).toBe(false);
    expect(env.share).not.toHaveBeenCalled();
  });

  it("loads the file once, opens the share window and reads the list again", async () => {
    expect(await run(() => record.share(row))).toBe(true);
    expect(env.csv).toHaveBeenCalledExactlyOnceWith("c", "x");
    expect(env.share).toHaveBeenCalledTimes(1);
    expect(env.request).toHaveBeenCalledTimes(2);
  });
});

it("keeps the list when the server is away", async () => {
  env.request.mockRejectedValueOnce(refusal(503, "unavailable"));
  await run(() => record.reload());
  expect(record).toMatchObject({ rows: [row], state: "failed" });
});

it("asks nothing for others, and drops the list when the server refuses it", async () => {
  env.request.mockRejectedValueOnce(refusal(403, "forbidden"));
  await run(() => record.reload());
  expect(record).toMatchObject({ rows: null, state: "denied" });
  env.request.mockClear();
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
  await show(false);
  expect(env.request).not.toHaveBeenCalled();
  expect(record.state).toBe("denied");
});
