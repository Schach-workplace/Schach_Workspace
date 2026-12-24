// @vitest-environment happy-dom
// U-PEOPLE-10: the page Person leaves: no button where the server refuses, a point that blocks, and the questions.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { clearAllDrafts } from "../../../conversationDrafts";
import { DepartureScreen } from "./DepartureScreen";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), say: vi.fn(), push: vi.fn(), back: vi.fn() }));
vi.mock("expo-router", () => ({
  router: { push: env.push, back: env.back, replace: vi.fn(), canGoBack: () => true },
  usePreventRemove: () => () => {},
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://test.invalid", generation: 1, request: env.request },
  NativeApiError: class extends Error {},
}));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ children, strip }: { children: ReactNode; strip?: ReactNode }) => (
    <main>
      {children}
      <footer>{strip}</footer>
    </main>
  ),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions }: { open: boolean; title: string; children?: ReactNode; actions?: ReactNode }) =>
    open ? (
      <section role="dialog">
        <h2>{title}</h2>
        {children}
        {actions}
      </section>
    ) : null,
}));
vi.mock("../../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const person = (id: string, name: string, role: string, active = true) => ({
  id, name, role, active, email: `${id}@example.test`, departmentId: "", managerId: "", title: "", capacityHours: 40,
  membershipVersion: 5, memberAccessEpoch: 1,
});
let preview: Record<string, unknown>;

function start(mine = "founder", theirs = "member", { active = true, admin = false } = {}) {
  const people = [person("me", "Rohan Mehta", mine), person("dev", "Dev Kulkarni", theirs, active)];
  env.w = {
    company: "c", foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0,
    session: { user: { id: "me", isPlatformAdmin: admin } },
    refresh: vi.fn(async () => {}),
    work: { readBasis: "b", me: people[0], people, departments: [], company: { id: "c", timezone: "Asia/Kolkata" } },
  };
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/people/context")) return { people, departments: [], roles: [], readBasis: "b" };
    return path.endsWith("/departure/preview") ? preview : { id: "d1" };
  });
}

let root: Root;
let host: HTMLElement;
const run = (what: () => unknown) =>
  act(async () => {
    await what();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
const show = (id = "dev") => run(() => root.render(<DepartureScreen id={id} />));
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) =>
  run(() => {
    const button = byId(id);
    if (!button) throw new Error(`No "${id}" in ${host.innerHTML}`);
    button.click();
  });
const answer = (words: string) =>
  run(() =>
    [...host.querySelectorAll<HTMLElement>('[role="dialog"] [aria-label]')]
      .find((one) => one.getAttribute("aria-label") === words)!
      .click(),
  );
const write = (id: string, words: string) =>
  run(() => {
    const field = byId(id) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const calls = (end: string) => env.request.mock.calls.filter(([path]) => String(path).endsWith(end));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // Every look at the clock is one second later, so that no tap counts as a double tap
  let clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  preview = { id: "p1", version: 1, liveItems: [], retainedHistory: { tasks: 2 }, unresolved: [], readyToApply: true };
  start();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  vi.mocked(Date.now).mockRestore();
  await act(async () => root.unmount());
  host.remove();
});

it("has no button for yourself, for the same level, for a member and for an inactive person", async () => {
  const none = () => ["departure-look", "departure-stop", "close-account"].every((id) => !byId(id));
  await show("me");
  expect(host.textContent).toContain("You cannot do this for yourself");
  expect(none()).toBe(true);
  start("admin", "admin");
  await show();
  expect(host.textContent).toContain("You cannot end this access");
  expect(none()).toBe(true);
  start("member", "member");
  await show();
  expect(none()).toBe(true);
  start("founder", "member", { active: false });
  await show();
  expect(host.textContent).toContain("Dev Kulkarni is inactive");
  expect(none()).toBe(true);
});

it("needs a reason, then shows no open work, asks, and finishes", async () => {
  await show();
  await press("departure-look");
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "The reason is missing" }));
  await write("departure-reason", "New job");
  await press("departure-look");
  expect(host.textContent).toContain("No open work.");
  expect(host.textContent).toContain("2 finished tasks");
  await press("departure-finish");
  expect(calls("/departure/apply")).toHaveLength(0);
  await answer("End access");
  expect(calls("/departure/apply")).toHaveLength(1);
  expect(env.back).toHaveBeenCalledTimes(1);
});

it("has no Finish while a point blocks, and opens the project of it", async () => {
  preview = {
    ...preview,
    readyToApply: false,
    unresolved: [{ code: "milestone_request_changes_required", message: "Server words", projectId: "p9" }],
  };
  await show();
  await write("departure-reason", "New job");
  await press("departure-look");
  expect(host.textContent).toContain("A milestone waits for its review.");
  expect(byId("departure-finish")).toBeNull();
  expect(byId("departure-stop")).toBeTruthy(); // stopping the access needs no handover
  const link = [...host.querySelectorAll<HTMLElement>("[aria-label]")].find(
    (one) => one.getAttribute("aria-label") === "Open the project",
  );
  await run(() => link!.click());
  expect(env.push).toHaveBeenCalledWith({ pathname: "/project/[id]", params: { id: "p9", company: "c" } });
});

it("keeps the reason, the cursor and the open work while the access is checked again", async () => {
  preview = {
    ...preview,
    readyToApply: false,
    liveItems: [
      {
        kind: "task_owner", sourceId: "t1", version: 7, title: "Site plan", state: "todo", allowsNoManager: false,
        candidates: [{ id: "me", name: "Rohan Mehta", role: "founder", departmentId: "", eligibility: "" }],
      },
    ],
  };
  await show();
  await write("departure-reason", "New job");
  await press("departure-look");
  const card = byId("handover-card");
  expect(card?.textContent).toContain("Site plan");
  const field = byId("departure-reason") as HTMLTextAreaElement;
  await run(() => {
    field.focus();
    field.setSelectionRange(1, 3);
  });
  // The same card also keeps an open choice of a person
  const same = () => {
    expect(byId("handover-card") === card).toBe(true);
    expect(byId("departure-reason") === field && document.activeElement === field).toBe(true);
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(["New job", 1, 3]);
  };
  const usual = env.request.getMockImplementation()!;
  let answer: () => void = () => {};
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/people/context")) await new Promise<void>((resolve) => (answer = resolve));
    return usual(path);
  });
  const { work } = env.w;
  env.w = { ...env.w, recordEpoch: 1 };
  await show();
  same();
  env.w = { ...env.w, work: null };
  await show();
  same();
  env.w = { ...env.w, work };
  await show();
  await run(() => answer());
  same();
});

it("stops the access only after the question", async () => {
  await show();
  await press("departure-stop");
  expect(calls("/people/dev")).toHaveLength(0);
  await answer("Stop access");
  expect(calls("/people/dev")[0].slice(1)).toEqual(["PATCH", { active: false, expectedVersion: 5 }]);
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "done", title: "Access stopped" }));
});

it("shows Close account only to the platform admin, also where the person cannot be handed over", async () => {
  await show();
  expect(byId("close-account")).toBeNull();
  start("admin", "admin", { admin: true });
  await show();
  expect(byId("close-account")).toBeTruthy();
  await press("close-account-button");
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).toContain("Write OFFBOARD in capital letters.");
});
