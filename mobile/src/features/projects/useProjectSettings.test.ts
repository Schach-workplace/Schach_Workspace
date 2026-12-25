// @vitest-environment happy-dom
// U-PROJ-04: somebody else changed the project. The typed text stays, and the newest version can be loaded.
import { act, createElement, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import type { DatedProject } from "./useProject";
import { useProjectSettings } from "./useProjectForm";

type Form = ReturnType<typeof useProjectSettings>;
const env = vi.hoisted(() => ({
  client: { endpoint: "https://work.example.test", generation: 1, request: vi.fn() },
  w: {} as Record<string, unknown>,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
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
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));

const project = {
  id: "p", companyId: "c", version: 7, name: "Phoenix", description: "", ownerId: "me", departmentId: "", memberIds: [],
  taskOwnerPolicy: "actor", defaultTaskOwnerId: "", defaultReviewerId: "", defaultRequiresApproval: false,
  startDate: "", dueDate: "", color: "#F97316", status: "active", // check-ui-ok: a colour of the test, not of a screen
} satisfies DatedProject;

let form: Form;
let root: Root;
const saved = vi.fn();
const capture = (value: Form) => {
  form = value;
};
type ProbeProps = { current: DatedProject; onForm: (value: Form) => void };
function Probe({ current, onForm, onReload }: ProbeProps & { onReload: () => void }) {
  const value = useProjectSettings(current, { onSaved: saved, onReload });
  useEffect(() => onForm(value));
  return null;
}
function Page(props: ProbeProps) {
  const [round, setRound] = useState(0);
  return createElement(Probe, { key: round, ...props, onReload: () => setRound(round + 1) });
}
const open = (current: DatedProject = project) =>
  act(async () => root.render(createElement(Page, { current, onForm: capture })));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.client.request.mockReset().mockResolvedValue({ id: "p" });
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, session: { user: { id: "me" } },
    work: { readBasis: "one", me: { id: "me", role: "founder" }, people: [], departments: [], tasks: [] },
    refresh: vi.fn(async () => {}),
  };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllBusinessAttempts();
  clearAllDrafts();
});

it("keeps the typed text after a conflict, and starts again from the newest version", async () => {
  await open();
  await act(async () => form.changeDetails({ name: "Phoenix north" }));
  env.client.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "Changed"));
  await act(async () => form.submit());
  expect(saved).not.toHaveBeenCalled();
  const newest = { ...project, version: 8, name: "Phoenix south" };
  await open(newest);
  expect(form.conflict).toBe(true);
  expect(form.details.name).toBe("Phoenix north");

  await act(async () => form.loadNewest());
  expect(form.conflict).toBe(false);
  expect(form.details.name).toBe("Phoenix south");
  await act(async () => form.changeDetails({ name: "Phoenix east" }));
  await act(async () => form.submit());
  expect(env.client.request.mock.calls.at(-1)).toEqual([
    "/companies/c/projects/p", "PATCH", expect.objectContaining({ version: 8, name: "Phoenix east" }),
  ]);
  expect(saved).toHaveBeenCalledOnce();
});

it("sends the start date only when it was changed, and has none for an older server", async () => {
  await open();
  await act(async () => form.changeDetails({ name: "Phoenix north" }));
  await act(async () => form.submit());
  expect(env.client.request.mock.calls[0][2]).not.toHaveProperty("startDate");
  await act(async () => form.setStartDate("2026-11-02"));
  await act(async () => form.submit());
  expect(env.client.request.mock.calls[1][2]).toMatchObject({ startDate: "2026-11-02" });
  await open({ ...project, id: "old", startDate: undefined });
  expect(form.startDate).toBeUndefined();
});
