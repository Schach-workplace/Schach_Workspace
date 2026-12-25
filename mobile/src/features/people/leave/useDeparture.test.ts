// @vitest-environment happy-dom
// U-PEOPLE-10: the choices for the open work, points that block, stopping at once, and who may close an account.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { clearAllDrafts } from "../../../conversationDrafts";
import type { DepartureItem, DeparturePreview } from "../../../people";
import { useCloseAccount } from "./useCloseAccount";
import { useDeparture, type DepartureState } from "./useDeparture";
import { useStopAccess } from "./useStopAccess";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), sent: vi.fn() }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => env.sent }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, StyleSheet: { create: (value: unknown) => value } }));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://test.invalid", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));

const item = (kind: string, sourceId: string, more: Partial<DepartureItem> = {}): DepartureItem => ({
  kind, sourceId, version: 7, title: sourceId, state: "todo", allowsNoManager: false,
  candidates: [{ id: "meera", name: "Meera Iyer", role: "member", departmentId: "", eligibility: "" }], ...more,
});
const task = item("task_owner", "t1");
const report = item("reporting_manager", "asha", { allowsNoManager: true });

type Hook = {
  leave: DepartureState;
  stop: ReturnType<typeof useStopAccess>;
  account: ReturnType<typeof useCloseAccount>;
};
let hook: Hook;
const capture = (value: Hook) => {
  hook = value;
};
const DEV = { id: "dev", membershipVersion: 5 };
function Probe({ onHook }: { onHook: (value: Hook) => void }) {
  const leave = useDeparture(DEV.id);
  const stop = useStopAccess(DEV);
  const account = useCloseAccount(DEV.id);
  useEffect(() => onHook({ leave, stop, account }));
  return null;
}

let root: Root;
let view: Pick<DeparturePreview, "liveItems" | "unresolved" | "readyToApply">;
let answer: () => unknown;
const run = (what: () => unknown = () => {}) =>
  act(async () => {
    await what();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
const show = () => run(() => root.render(createElement(Probe, { onHook: capture })));
const sentTo = (end: string) =>
  env.request.mock.calls.filter(([path]) => String(path).endsWith(end)).map((call) => call[2]);

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.resetAllMocks();
  const me = { id: "me", name: "Rohan Mehta", role: "founder", active: true };
  const people = [me, { ...me, ...DEV, name: "Dev Kulkarni", role: "member" }];
  view = {
    liveItems: [task, report],
    unresolved: [{ code: "replacement_required", message: "Choose." }],
    readyToApply: false,
  };
  answer = () => ({ id: "d1" });
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } }, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0,
    work: { readBasis: "b", me, people, departments: [], company: { timezone: "UTC" } },
    refresh: vi.fn(async () => {}),
  };
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/people/context")) return { people, departments: [], roles: [], readBasis: "b" };
    if (path.endsWith("/departure/preview")) return { id: "p1", version: 2, retainedHistory: {}, ...view };
    return answer();
  });
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(() => act(async () => root.unmount()));

async function toTheEnd() {
  await run(() => hook.leave.setReason("New job"));
  await run(() => hook.leave.preview(true));
  await run(() => hook.leave.choose(task, "meera"));
  await run(() => hook.leave.choose(report, ""));
  view = { ...view, unresolved: [], readyToApply: true };
  await run(() => hook.leave.preview());
}

describe("hand over the work", () => {
  it("sends each choice with the version that was seen, then finishes with that check", async () => {
    await toTheEnd();
    expect(sentTo("/departure/preview")[1]).toMatchObject({
      reason: "New job",
      replacements: [
        { kind: "task_owner", sourceId: "t1", expectedVersion: 7, action: "transfer", newUserId: "meera" },
        { kind: "reporting_manager", sourceId: "asha", expectedVersion: 7, action: "clear_reporting_manager", newUserId: "" },
      ],
    });
    expect(hook.leave.canFinish).toBe(true);
    const onDone = vi.fn();
    await run(() => hook.leave.apply(onDone));
    expect(sentTo("/departure/apply")).toEqual([
      { previewId: "p1", expectedPreviewVersion: 2, confirmCompanyDeparture: true, retryKey: expect.any(String) },
    ]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("cannot finish while a point blocks", async () => {
    view = { liveItems: [], unresolved: [{ code: "private_ownership_transfer_required", message: "Chat." }], readyToApply: false };
    await run(() => hook.leave.setReason("New job"));
    await run(() => hook.leave.preview(true));
    expect(hook.leave.canFinish).toBe(false);
    await run(() => hook.leave.apply());
    expect(sentTo("/departure/apply")).toEqual([]);
  });

  it("must be checked again after another choice", async () => {
    await toTheEnd();
    await run(() => hook.leave.choose(report, "meera"));
    expect(hook.leave.canFinish).toBe(false);
  });

  it("forgets choices for work that is gone, when it looks again", async () => {
    await toTheEnd();
    view = { ...view, liveItems: [{ ...task, version: 8 }, report] };
    await run(() => hook.leave.preview(true));
    expect(hook.leave.choiceOf(task)).toBeUndefined();
    expect(hook.leave.choiceOf(report)?.action).toBe("clear_reporting_manager");
  });

  it("drops the reason, the choices and the open work when the access is refused", async () => {
    await toTheEnd();
    const usual = env.request.getMockImplementation()!;
    env.request.mockImplementation(async () => {
      throw new NativeApiError(404, "not_found", "Server words");
    });
    env.w = { ...env.w, recordEpoch: 1 };
    await show();
    expect(hook.leave.context.denied).toBe(true);
    expect(hook.leave.draft).toEqual({ reason: "", replacements: [] });
    expect(hook.leave.presented).toBeUndefined();
    expect(hook.leave.stage).toBe(0);
    expect(hook.leave.typed).toBe(false);
    env.request.mockImplementation(usual);
    env.w = { ...env.w, recordEpoch: 2 };
    await show();
    expect(hook.leave.ready).toBe(true);
    expect(hook.leave.draft.reason).toBe("");
    expect(hook.leave.presented).toBeUndefined();
  });

  it("drops the open work when the person is refused, keeps the reason, and can look again", async () => {
    await toTheEnd();
    const usual = env.request.getMockImplementation()!;
    env.request.mockImplementation(async (path: string) => {
      if (path.endsWith("/departure/preview")) throw new NativeApiError(404, "not_found", "Server words");
      return usual(path);
    });
    await run(() => hook.leave.preview());
    expect(hook.leave.presented).toBeUndefined();
    expect(hook.leave.canFinish).toBe(false);
    expect(hook.leave.error).toBe("This is not available any more.");
    expect(hook.leave.draft.reason).toBe("New job");
    env.request.mockImplementation(usual);
    await run(() => hook.leave.preview(true));
    expect(hook.leave.error).toBe("");
    expect(hook.leave.presented?.liveItems).toHaveLength(2);
  });

  it("sends the same request again after a lost answer, but not after a refusal", async () => {
    await toTheEnd();
    answer = () => {
      throw new Error("Lost");
    };
    await run(() => hook.leave.apply());
    expect(hook.leave.unknown).toBe(true);
    answer = () => {
      throw new NativeApiError(422, "invalid", "Create a new preview.");
    };
    await run(() => hook.leave.apply());
    const [first, second] = sentTo("/departure/apply");
    expect(second).toEqual(first);
    expect(hook.leave.unknown).toBe(false);
    expect(hook.leave.error).toBe("Create a new preview.");
  });
});

it("stops the access at once with the version of the person", async () => {
  const onDone = vi.fn();
  await run(() => hook.stop.stop(onDone));
  expect(env.request).toHaveBeenCalledWith("/companies/c/people/dev", "PATCH", { active: false, expectedVersion: 5 });
  expect(onDone).toHaveBeenCalledTimes(1);
});

describe("close the account", () => {
  it("is only for the platform admin", () => {
    expect(hook.account.allowed).toBe(false);
  });

  it("is not for the own account, and not for somebody outside the company", async () => {
    env.w = { ...env.w, session: { user: { id: DEV.id, isPlatformAdmin: true } } };
    await show();
    expect(hook.account.allowed).toBe(false);
    env.w = {
      ...env.w,
      session: { user: { id: "me", isPlatformAdmin: true } },
      work: { ...env.w.work, people: [env.w.work.me] },
    };
    await show();
    expect(hook.account.allowed).toBe(false);
  });

  it("says that it is done, then reads the lists again, and sends nothing twice", async () => {
    env.w = { ...env.w, session: { user: { id: "me", isPlatformAdmin: true } } };
    await show();
    const onDone = vi.fn();
    await run(() => hook.account.setWord("OFFBOARD"));
    await run(() => hook.account.close(onDone));
    expect(hook.account).toMatchObject({ done: true, word: "", busy: false, error: "" });
    expect(onDone.mock.invocationCallOrder[0]).toBeLessThan(env.w.refresh.mock.invocationCallOrder[0]);
    await run(() => hook.account.setWord("OFFBOARD"));
    await run(() => hook.account.close(onDone));
    expect(sentTo("/offboard")).toHaveLength(1);
  });

  it("needs the exact word", async () => {
    env.w = { ...env.w, session: { user: { id: "me", isPlatformAdmin: true } } };
    await show();
    expect(hook.account.allowed).toBe(true);
    await run(() => hook.account.setWord("offboard"));
    await run(() => hook.account.close());
    expect(sentTo("/offboard")).toEqual([]);
    await run(() => hook.account.setWord("OFFBOARD"));
    await run(() => hook.account.close());
    expect(env.request).toHaveBeenCalledWith("/admin/users/dev/offboard", "POST", {});
  });
});
