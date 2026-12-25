// @vitest-environment happy-dom
// U-PEOPLE-06: the check, the same request after a lost answer, and the first password that is never kept.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts, readAttempt } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { clearAllDrafts } from "../../../conversationDrafts";
import { useAddPerson, type AddPersonAnswer } from "./useAddPerson";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), sent: vi.fn(), typed: false }));
vi.mock("../../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.sent;
  },
}));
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

const template = { id: "t1", version: 4, kind: "task", name: "Read the handbook", archived: false };
const preset = {
  id: "p1", version: 2, name: "Engineer", description: "", archived: false, templateIds: ["t1"],
  membership: { role: "manager", departmentId: "d1", managerId: "", title: "Engineer", capacityHours: 45 },
};
const check = {
  id: "check", version: 1, accountMode: "new_account", person: { name: "Asha", email: "asha@example.test" },
  membershipAfter: preset.membership, grants: [], taskPreviews: [], unresolved: [],
};
const PASSWORD = "only-for-this-test";

let root: Root;
let hook: ReturnType<typeof useAddPerson>;
let answers: { preview: () => unknown; apply: () => unknown };
function Probe() {
  const value = useAddPerson();
  useLayoutEffect(() => {
    hook = value;
  });
  return null;
}
const show = () =>
  act(async () => {
    root.render(createElement(Probe));
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
const change = (what: () => void) => act(async () => what());
async function run(what: () => Promise<AddPersonAnswer>) {
  let answer: AddPersonAnswer = null;
  await act(async () => {
    answer = await what();
  });
  return answer as AddPersonAnswer;
}
const applied = () => env.request.mock.calls.filter(([path]) => String(path).endsWith("/onboarding/apply")).map((call) => call[2]);

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.clearAllMocks();
  answers = { preview: () => check, apply: () => ({ id: "r", userId: "u9" }) };
  env.w = {
    company: "c", session: { user: { id: "me" } }, foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0,
    work: { readBasis: "b", me: { id: "me", role: "founder", departmentId: "", managerId: "", memberAccessEpoch: 1 }, company: { timezone: "UTC" } },
    refresh: vi.fn(async () => {}),
  };
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/people/context")) return { people: [], departments: [], roles: ["member"], readBasis: "b" };
    if (path.endsWith("/people/presets")) return { items: [preset, { ...preset, id: "p2", archived: true }] };
    if (path.endsWith("/task-templates")) return { templates: [template] };
    if (path.endsWith("/projects")) return { projects: [] };
    if (path.endsWith("/onboarding/preview")) return answers.preview();
    return answers.apply();
  });
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(() => act(async () => root.unmount()));

async function toTheCheck() {
  await change(() => hook.setDraft({ ...hook.draft, name: "Asha", email: "asha@example.test" }));
  expect(await run(() => hook.inspect())).toEqual({ kind: "done" });
  expect(hook.stage).toBe(3);
  await change(() => hook.setPassword(PASSWORD));
}

it("a preset fills in the access and the first tasks, an archived one does nothing", async () => {
  await change(() => hook.choosePreset("p1"));
  expect(hook.draft).toMatchObject({
    presetId: "p1",
    expectedPresetVersion: 2,
    membership: preset.membership,
    tasks: [{ templateId: "t1", expectedTemplateVersion: 4, anchorDate: "" }],
  });
  await change(() => hook.choosePreset("p2"));
  expect(hook.draft.presetId).toBeUndefined();
  await change(() => hook.toggleTask(template));
  expect(hook.draft.tasks).toEqual([]);
});

it("repeats the same request with the same key after a lost answer, and clears the password at once", async () => {
  await toTheCheck();
  answers.apply = () => {
    throw new NativeApiError(0, "network", "No answer");
  };
  expect(await run(() => hook.apply())).toMatchObject({ kind: "lost" });
  expect(hook.password).toBe("");
  expect(hook.unknown).toBe(true);
  answers.apply = () => ({ id: "r", userId: "u9" });
  const saved = vi.fn();
  expect(await run(() => hook.apply(saved))).toMatchObject({ kind: "done", result: { userId: "u9" } });
  const [first, second] = applied();
  expect(second).toEqual(first);
  expect(first).toMatchObject({ previewId: "check", expectedPreviewVersion: 1, password: PASSWORD, retryKey: expect.any(String) });
  expect(saved).toHaveBeenCalledOnce();
  expect(hook.unknown).toBe(false);
  expect(hook.draft.name).toBe("");
  expect(env.typed).toBe(false);
});

it("says that nothing was saved when the server cannot make new accounts, but not after a lost answer", async () => {
  await toTheCheck();
  answers.apply = () => {
    throw new NativeApiError(503, "credential_retry_unavailable", "Unavailable");
  };
  expect(await run(() => hook.apply())).toMatchObject({ kind: "refused" });
  expect(hook.unknown).toBe(false);

  await run(() => hook.inspect());
  await change(() => hook.setPassword(PASSWORD));
  const unavailable = answers.apply;
  answers.apply = () => {
    throw new NativeApiError(0, "network", "No answer");
  };
  expect(await run(() => hook.apply())).toMatchObject({ kind: "lost" });
  answers.apply = unavailable;
  expect(await run(() => hook.apply())).toMatchObject({ kind: "lost" });
  expect(hook.unknown).toBe(true);
});

it("still has the same request after the page was closed and the access was read again", async () => {
  await toTheCheck();
  answers.apply = () => {
    throw new Error("Lost");
  };
  expect(await run(() => hook.apply())).toMatchObject({ kind: "lost" });
  await act(async () => root.unmount());
  clearAllDrafts();
  env.w = { ...env.w, work: { ...env.w.work, readBasis: "other" } };
  root = createRoot(document.createElement("div"));
  await show();
  expect(hook.unknown).toBe(true);
  answers.apply = () => ({ id: "r", userId: "u9" });
  expect(await run(() => hook.apply())).toMatchObject({ kind: "done" });
  expect(applied()).toHaveLength(2);
  expect(applied()[1]).toEqual(applied()[0]);
  expect(env.sent).toHaveBeenCalledOnce();
});

it("is done when only the lists could not be read again, and has forgotten the request before that", async () => {
  await toTheCheck();
  let left: unknown = "not asked";
  env.w.refresh.mockImplementation(async () => {
    left = readAttempt({ serverOrigin: "https://test.invalid", companyId: "c", userId: "me", formId: "$people-onboard-apply" });
    throw new Error("Away");
  });
  expect(await run(() => hook.apply())).toMatchObject({ kind: "done", result: { userId: "u9" } });
  expect(left).toBeUndefined();
  expect(hook.password).toBe("");
  expect(hook.unknown).toBe(false);
  expect(hook.stage).toBe(4);
});

it("drops everything that was typed when the access is refused", async () => {
  await toTheCheck();
  expect(env.typed).toBe(true);
  const usual = env.request.getMockImplementation()!;
  env.request.mockImplementation(async () => {
    throw new NativeApiError(404, "not_found", "Server words");
  });
  env.w = { ...env.w, recordEpoch: 1 };
  await show();
  expect(hook.context.denied).toBe(true);
  expect(hook.draft.name).toBe("");
  expect(hook.password).toBe("");
  expect(hook.presented).toBeUndefined();
  expect(hook.stage).toBe(0);
  expect(env.typed).toBe(false);
  env.request.mockImplementation(usual);
  env.w = { ...env.w, recordEpoch: 2 };
  await show();
  expect(hook.ready).toBe(true);
  expect(hook.draft.name).toBe("");
});

it("checks nothing before the weekly hours are complete, and sends them as a number", async () => {
  const checks = () => env.request.mock.calls.filter(([path]) => String(path).endsWith("/onboarding/preview"));
  const hours = (capacityInput: string) =>
    change(() =>
      hook.setDraft({
        ...hook.draft, name: "Asha", email: "asha@example.test",
        membership: { ...preset.membership, capacityInput } as typeof preset.membership,
      }),
    );
  for (const text of ["", "31.", "168.1", "1e999"]) {
    await hours(text);
    expect(await run(() => hook.inspect()), text).toBeNull();
  }
  expect(checks()).toEqual([]);
  await hours("31.5");
  expect(await run(() => hook.inspect())).toEqual({ kind: "done" });
  expect(checks()[0][2].membership).toEqual({ ...preset.membership, capacityHours: 31.5 });
});

it("needs the name and the email again when they are gone, before a new check", async () => {
  await toTheCheck();
  await change(() => clearAllDrafts());
  expect(hook.draft.name).toBe("");
  expect(hook.identityReady).toBe(false);
  expect(await run(() => hook.inspect())).toBeNull();
  expect(hook.stage).toBe(0);
  expect(hook.problem).toContain("Re-enter name and email");
  expect(env.request.mock.calls.filter(([path]) => String(path).endsWith("/onboarding/preview"))).toHaveLength(1);
});

it("never puts the password into the kept words", async () => {
  await toTheCheck();
  expect(JSON.stringify(hook.draft)).not.toContain(PASSWORD);
});

it("needs a new check when something changed, and after a refusal", async () => {
  await toTheCheck();
  answers.apply = () => {
    throw new NativeApiError(409, "version_conflict", "Changed");
  };
  expect(await run(() => hook.apply())).toEqual({ kind: "old" });
  expect(hook.presented).toBeUndefined();
  expect(hook.unknown).toBe(false);
  expect(await run(() => hook.apply())).toBeNull();

  await run(() => hook.inspect());
  await change(() => hook.setPassword(PASSWORD));
  answers.apply = () => {
    throw new NativeApiError(422, "validation", "Not possible");
  };
  expect(await run(() => hook.apply())).toMatchObject({ kind: "refused" });
  expect(hook.unknown).toBe(false);
  expect(hook.presented).toBeUndefined();
  expect(hook.draft.name).toBe("Asha");
});

it("clears the password when the app goes to the back, and when the access changes", async () => {
  await toTheCheck();
  env.w = { ...env.w, foreground: false };
  await show();
  expect(hook.password).toBe("");
  env.w = { ...env.w, foreground: true };
  await show();
  expect(hook.password).toBe("");
  await change(() => hook.setPassword(PASSWORD));
  env.w = { ...env.w, work: { ...env.w.work, readBasis: "other" } };
  await show();
  expect(hook.password).toBe("");
  expect(hook.presented).toBeUndefined();
});
