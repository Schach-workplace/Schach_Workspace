// @vitest-environment happy-dom
// U-PEOPLE-09: everybody needs a decision, also who is hidden by the search, and a lost answer sends the same again.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { clearAllDrafts } from "../../../conversationDrafts";
import type { PeoplePerson } from "../../../people";
import { fieldsOf, useAccessReview, withPeopleOfNow, type AccessReviewState } from "./useAccessReview";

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

const person = (id: string, name: string, membershipVersion = 1): PeoplePerson => ({
  id, name, membershipVersion, role: id === "me" ? "founder" : "member", membershipId: `m-${id}`, email: `${id}@example.test`,
  departmentId: "", managerId: "", title: "", capacityHours: 40, active: true, memberAccessEpoch: 1, companyPermissionEpoch: 1,
});

let hook: AccessReviewState;
const capture = (value: AccessReviewState) => {
  hook = value;
};
function Probe({ onHook }: { onHook: (value: AccessReviewState) => void }) {
  const value = useAccessReview();
  useEffect(() => onHook(value));
  return null;
}

let root: Root;
let people: PeoplePerson[];
let answers: { preview: () => unknown; complete: () => unknown };
const run = (what: () => unknown = () => {}) =>
  act(async () => {
    await what();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
const sentTo = (end: string) =>
  env.request.mock.calls.filter(([path, method]) => method === "POST" && String(path).endsWith(end)).map((call) => call[2]);

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.resetAllMocks();
  people = [person("me", "Rohan Mehta"), person("dev", "Dev Kulkarni"), person("meera", "Meera Iyer")];
  answers = {
    preview: () => ({ id: "r1", previewId: "p1", version: 1 }),
    complete: () => ({ id: "r1", decisions: [] }),
  };
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } }, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0,
    work: { readBasis: "b", me: people[0], people, departments: [], company: { timezone: "UTC" } },
    refresh: vi.fn(async () => {}),
  };
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/people/context")) return { people, departments: [], roles: ["member"], readBasis: "b" };
    if (path.endsWith("/people/access-reviews")) return { items: [] };
    return path.endsWith("/preview") ? answers.preview() : answers.complete();
  });
  root = createRoot(document.createElement("div"));
  await run(() => root.render(createElement(Probe, { onHook: capture })));
});
afterEach(() => act(async () => root.unmount()));

async function decideAll() {
  await run(() => hook.capture(true));
  await run(() => hook.setReason("Every three months"));
  await run(() => hook.update("dev", { action: "revoke_access" }));
  await run(() => hook.update("dev", { reason: "Left the site" }));
  await run(() => hook.keepOthers());
}

it("counts people without a decision, also the hidden ones, and checks nothing before", async () => {
  await run(() => hook.capture(true));
  await run(() => hook.setReason("Every three months"));
  await run(() => hook.setSearch("dev"));
  expect(hook.visibleIDs).toEqual(["dev"]);
  expect(hook.open).toHaveLength(3);
  await run(() => hook.update("dev", { action: "keep" }));
  expect(hook.open).toEqual(["me", "meera"]);
  await run(() => hook.preview());
  expect(sentTo("/preview")).toEqual([]);
});

it("does not count a reason as a decision", async () => {
  await run(() => hook.capture(true));
  await run(() => hook.update("dev", { reason: "On leave" }));
  expect(hook.isOpen("dev")).toBe(true);
});

it("sends every decision with its reason, and only that", async () => {
  await decideAll();
  await run(() => hook.preview());
  expect(sentTo("/preview")).toEqual([
    {
      reason: "Every three months",
      decisions: [
        { userId: "me", expectedMembershipVersion: 1, action: "keep" },
        { userId: "dev", expectedMembershipVersion: 1, action: "revoke_access", reason: "Left the site" },
        { userId: "meera", expectedMembershipVersion: 1, action: "keep" },
      ],
      retryKey: expect.any(String),
    },
  ]);
  expect(hook.current?.previewId).toBe("p1");
});

it("needs a new check after a change", async () => {
  await decideAll();
  await run(() => hook.preview());
  await run(() => hook.update("meera", { action: "departure_required" }));
  expect(hook.current).toBeUndefined();
});

it("checks nothing before the weekly hours are complete, and sends them as a number", async () => {
  await decideAll();
  const hours = (capacityInput: string) => {
    const fields = { ...fieldsOf(people[2]), capacityInput };
    return run(() => hook.update("meera", { action: "change", fields }));
  };
  for (const text of ["", "31.", "168.1", "1e999"]) {
    await hours(text);
    expect(hook.checkable, text).toBe(false);
    await run(() => hook.preview());
  }
  expect(sentTo("/preview")).toEqual([]);
  await hours("31.5");
  await run(() => hook.preview());
  expect(sentTo("/preview")[0].decisions[2]).toEqual({
    userId: "meera", expectedMembershipVersion: 1, action: "change", fields: { ...fieldsOf(people[2]), capacityHours: 31.5 },
  });
});

it("drops the decisions when the access is refused", async () => {
  const again = (recordEpoch: number) =>
    run(() => {
      env.w = { ...env.w, recordEpoch };
      root.render(createElement(Probe, { onHook: capture }));
    });
  await decideAll();
  await run(() => hook.preview());
  expect(hook.typed).toBe(true);
  const usual = env.request.getMockImplementation()!;
  env.request.mockImplementation(async () => {
    throw new NativeApiError(404, "not_found", "Server words");
  });
  await again(1);
  expect(hook.context.denied).toBe(true);
  expect(hook.draft).toEqual({ reason: "", decisions: [] });
  expect(hook.presented).toBeUndefined();
  expect(hook.typed).toBe(false);
  env.request.mockImplementation(usual);
  await again(2);
  expect(hook.ready).toBe(true);
  expect(hook.draft.decisions).toEqual([]);
});

it("shows a refusal in the words of the server", async () => {
  answers.preview = () => {
    throw new NativeApiError(422, "invalid", "Decide every company membership exactly once.");
  };
  await decideAll();
  await run(() => hook.preview());
  expect(hook.error).toBe("Decide every company membership exactly once.");
  expect(hook.current).toBeUndefined();
});

it("sends the same request again after a lost answer", async () => {
  await decideAll();
  await run(() => hook.preview());
  answers.complete = () => {
    throw new Error("Lost");
  };
  await run(() => hook.complete());
  expect(hook.unknown).toBe(true);
  answers.complete = () => ({ id: "r1", decisions: [] });
  const onDone = vi.fn();
  await run(() => hook.complete(onDone));
  const [first, second] = sentTo("/r1/complete");
  expect(first).toMatchObject({ previewId: "p1", expectedReviewVersion: 1 });
  expect(second).toEqual(first);
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(hook.draft.decisions).toEqual([]);
});

it("knows that nothing happened when the server refuses to finish", async () => {
  await decideAll();
  await run(() => hook.preview());
  answers.complete = () => {
    throw new NativeApiError(409, "preview_expired", "Check again.");
  };
  await run(() => hook.complete());
  expect(hook.unknown).toBe(false);
  expect(hook.error).toBe("Check again.");
  expect(hook.draft.decisions).toHaveLength(3);
});

it("keeps the decisions of people who are the same, when others changed", () => {
  const draft = {
    reason: "Every three months",
    decisions: [
      { userId: "dev", expectedMembershipVersion: 1, action: "revoke_access" as const },
      { userId: "meera", expectedMembershipVersion: 1, action: "keep" as const },
    ],
    open: [],
  };
  const next = withPeopleOfNow(draft, [person("dev", "Dev"), person("meera", "Meera", 2), person("new", "Asha")]);
  expect(next.decisions[0].action).toBe("revoke_access");
  expect(next.decisions[1].expectedMembershipVersion).toBe(2);
  expect(next.open).toEqual(["meera", "new"]);
});
