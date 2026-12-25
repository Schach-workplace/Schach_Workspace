// @vitest-environment happy-dom
// U-PEOPLE-07: save with the version, archive, a conflict, and the same data after a lost answer.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { clearAllDrafts } from "../../../conversationDrafts";
import { blankPreset, usePresets, type PresetAnswer } from "./usePresets";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), sent: vi.fn(), typed: false }));
vi.mock("../../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.sent;
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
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

const preset = {
  id: "p1", version: 3, name: "Engineer", description: "", archived: false, templateIds: ["t1"],
  membership: { role: "member", departmentId: "", managerId: "", title: "", capacityHours: 40 },
};
let answer: () => unknown;
let root: Root;
let hook: ReturnType<typeof usePresets>;
function Probe() {
  const value = usePresets();
  useLayoutEffect(() => {
    hook = value;
  });
  return null;
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.clearAllMocks();
  answer = () => ({ id: "p1" });
  env.w = {
    company: "c", session: { user: { id: "me" } }, foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0,
    work: { readBasis: "b", me: { id: "me", role: "founder", departmentId: "", managerId: "", memberAccessEpoch: 1 } },
    refresh: vi.fn(async () => {}),
  };
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (method === "POST" || method === "PATCH") return answer();
    if (path.endsWith("/people/presets")) return { items: [preset] };
    if (path.endsWith("/task-templates")) return { templates: [] };
    return { people: [], departments: [], roles: ["member"], readBasis: "b" };
  });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
});
afterEach(() => act(async () => root.unmount()));

async function save(change = {}) {
  let result: PresetAnswer = null;
  await act(async () => {
    result = await hook.save(change);
  });
  return result as PresetAnswer;
}
const sent = () => env.request.mock.calls.filter(([, method]) => method === "POST" || method === "PATCH");

it("makes a new preset", async () => {
  await act(async () =>
    hook.setDraft({ ...blankPreset(), name: "Fitter", membership: { ...preset.membership, capacityInput: "31.5" } as typeof preset.membership }),
  );
  expect(env.typed).toBe(true);
  expect(await save()).toEqual({ kind: "saved" });
  expect(sent()).toEqual([
    [
      "/companies/c/people/presets",
      "POST",
      {
        name: "Fitter", description: "", archived: false, templateIds: [],
        membership: { ...preset.membership, capacityHours: 31.5 }, retryKey: expect.any(String),
      },
    ],
  ]);
  expect(env.sent).toHaveBeenCalledOnce();
  expect(env.typed).toBe(false);
});

it("sends nothing before the weekly hours are complete", async () => {
  for (const capacityInput of ["", "31.", "168.1", "1e999"]) {
    const membership = { ...preset.membership, capacityInput } as typeof preset.membership;
    expect(await save({ ...preset, membership }), capacityInput).toBeNull();
  }
  expect(sent()).toEqual([]);
});

it("drops the typed preset when the access is refused", async () => {
  const again = (recordEpoch: number) =>
    act(async () => {
      env.w = { ...env.w, recordEpoch };
      root.render(createElement(Probe));
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  await act(async () => hook.load(preset));
  expect(env.typed).toBe(false);
  await act(async () => hook.setDraft({ ...hook.draft, name: "Site engineer" }));
  expect(env.typed).toBe(true);
  const usual = env.request.getMockImplementation()!;
  env.request.mockImplementation(async () => {
    throw new NativeApiError(404, "not_found", "Server words");
  });
  await again(1);
  expect(hook.refused).toBe(true);
  expect(hook.draft).toEqual(blankPreset());
  expect(env.typed).toBe(false);
  env.request.mockImplementation(usual);
  await again(2);
  expect(hook.ready).toBe(true);
  expect(hook.draft).toEqual(blankPreset());
});

it("archives with the version that was read", async () => {
  expect(await save({ ...preset, archived: true })).toEqual({ kind: "saved" });
  expect(sent()[0].slice(0, 2)).toEqual(["/companies/c/people/presets/p1", "PATCH"]);
  expect(sent()[0][2]).toMatchObject({ archived: true, expectedVersion: 3 });
});

it("tells a change of somebody else, and keeps the typed words", async () => {
  await act(async () => hook.setDraft({ ...preset, name: "Site engineer" }));
  answer = () => {
    throw new NativeApiError(409, "version_conflict", "Changed");
  };
  expect(await save()).toEqual({ kind: "changed" });
  expect(hook.draft.name).toBe("Site engineer");
  expect(hook.attempt).toBeUndefined();
  await act(async () => hook.discard());
  expect(hook.draft).toEqual(blankPreset());
});

it("sends the same data with the same key after a lost answer", async () => {
  answer = () => {
    throw new NativeApiError(0, "network", "No answer");
  };
  expect(await save({ ...preset, name: "First" })).toMatchObject({ kind: "lost" });
  answer = () => ({ id: "p1" });
  expect(await save({ name: "Other" })).toEqual({ kind: "saved" });
  expect(sent()[1]).toEqual(sent()[0]);
});

it("can change everything again after a refusal", async () => {
  answer = () => {
    throw new NativeApiError(422, "validation", "The name is taken.");
  };
  expect(await save({ ...preset, id: "" })).toMatchObject({ kind: "refused" });
  expect(hook.attempt).toBeUndefined();
});
