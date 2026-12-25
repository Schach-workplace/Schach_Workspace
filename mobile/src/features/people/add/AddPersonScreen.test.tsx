// @vitest-environment happy-dom
// U-PEOPLE-06: the four steps on the page: what is missing, the check, the first password and the result.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { clearAllDrafts } from "../../../conversationDrafts";
import type { AppMessage } from "../../shell/messages";
import { AddPersonScreen } from "./AddPersonScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  request: vi.fn(),
  say: vi.fn(),
  params: {} as Record<string, string>,
  held: false,
  router: { replace: vi.fn(), dismissTo: vi.fn(), setParams: vi.fn() },
}));
vi.mock("expo-router", () => ({
  router: env.router,
  useLocalSearchParams: () => env.params,
  usePreventRemove: (held: boolean) => {
    env.held = held;
    return () => {};
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://test.invalid", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({ useAsksItself: () => {}, useUnsavedForm: () => () => {} }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ children, strip, onBack }: { children: ReactNode; strip?: ReactNode; onBack?: () => void }) => (
    <main>
      {onBack ? <button aria-label="Step back" onClick={onBack} /> : null}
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
  Sheet: ({ open, children, actions }: { open: boolean; children?: ReactNode; actions?: ReactNode }) =>
    open ? (
      <section role="dialog">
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
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const me = {
  id: "me", name: "Rohan Mehta", email: "founder@schach.demo", role: "founder", departmentId: "", managerId: "",
  memberAccessEpoch: 1, active: true,
};
const templates = [{ id: "t1", version: 4, kind: "task", name: "Read the handbook", archived: false }];
const membership = { role: "manager", departmentId: "d1", managerId: "", title: "Engineer", capacityHours: 45 };
const presets = [
  { id: "p1", version: 2, name: "Site engineer", description: "", archived: false, templateIds: ["t1"], membership },
  { id: "p2", version: 1, name: "Old preset", description: "", archived: true, templateIds: [], membership },
];
const check = {
  id: "check", version: 1, accountMode: "new_account", person: { name: "Asha Rao", email: "asha@example.test" },
  membershipAfter: membership, grants: [{ area: "work", summary: "Read and update the own work." }],
  taskPreviews: [
    {
      templateId: "t1", templateVersion: 4, projectVersion: 0, checklist: ["Open the book", "Read it"],
      fields: { title: "Read the handbook", ownerId: "me", dueDate: "2026-12-30" },
    },
  ],
  unresolved: [] as { field: string; message: string }[],
};
let apply: () => unknown;
let preview: typeof check;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.params = {};
  preview = check;
  apply = () => ({ id: "r", userId: "u9" });
  env.w = {
    company: "c", foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0, session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: { readBasis: "b", me, people: [me], departments: [], company: { id: "c", timezone: "Asia/Kolkata" } },
  };
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/people/context"))
      return { people: [me], departments: [{ id: "d1", name: "Site", version: 1 }], roles: ["founder", "manager", "member"], readBasis: "b" };
    if (path.endsWith("/people/presets")) return { items: presets };
    if (path.endsWith("/task-templates")) return { templates };
    if (path.endsWith("/projects")) return { projects: [] };
    if (path.endsWith("/onboarding/preview")) return preview;
    return apply();
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () => act(async () => root.render(<AddPersonScreen />));
const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.find((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
const press = (label: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const type = (label: string, value: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const applied = () => env.request.mock.calls.filter(([path]) => String(path).endsWith("/onboarding/apply"));

async function person() {
  await show();
  await type("Name", "Asha Rao");
  await type("Email", "asha@example.test");
  await press("Next");
}

it("says what is missing and goes one step back with the arrow", async () => {
  await show();
  expect(host.textContent).toContain("Step 1 of 4");
  await press("Next");
  expect(said()).toMatchObject({ kind: "missing", title: "Name is missing" });
  expect(host.textContent).toContain("Write the name of the person.");
  expect(host.textContent).toContain("Write the email address of the person.");
  expect(env.held).toBe(false);
  await person();
  expect(env.held).toBe(true);
  expect(host.textContent).toContain("Step 2 of 4");
  await press("Step back");
  expect(host.textContent).toContain("Step 1 of 4");
  expect((find("Name") as HTMLInputElement).value).toBe("Asha Rao");
});

it("adds a person with a preset, a first task and a first password", async () => {
  await person();
  await press("Preset");
  expect(find("Old preset, Manager")).toBeUndefined();
  await press("Site engineer");
  await press("Next");
  expect(host.textContent).toContain("Step 3 of 4");
  await press("Next");
  expect(said()).toMatchObject({ kind: "missing", title: "A date is missing" });
  await press("Today");
  await press("Next");
  expect(host.textContent).toContain("Step 4 of 4");
  expect(host.textContent).toContain("1. Open the book");
  await press("Add person");
  expect(said()).toMatchObject({ kind: "missing", title: "First password is missing" });
  expect(applied()).toHaveLength(0);
  await type("First password", "only-for-this-test");
  await press("Add person");
  expect(applied()[0][2]).toMatchObject({ previewId: "check", expectedPreviewVersion: 1, password: "only-for-this-test" });
  expect(env.router.setParams).toHaveBeenCalledWith({ added: "u9" });
  expect(JSON.stringify(env.say.mock.calls)).not.toContain("only-for-this-test");
});

it("shows every fact and every step of the first task from a real answer of the server", async () => {
  // Written by the Go test TestOnboardingReviewedTemplateTasks, not made up here
  const { default: real } = await import("../../../../../shared/people/testdata/onboarding-review.json");
  const usual = env.request.getMockImplementation()!;
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/people/context")) return real.context;
    if (path.endsWith("/onboarding/preview")) return real.preview;
    if (path.endsWith("/projects")) return structuredClone(real.projects);
    return usual(path);
  });
  await person();
  await press("Next");
  await press("Next");
  for (const words of [
    "Fictional Reviewed Starter", "Reviewed starting task", "Complete the reviewed starting work", "Owner: Founder",
    "Reviewer: admin", "Project: Reviewed starting project", "The reviewer must accept the finished task.",
    "1. Read the complete starting handbook", "2. Confirm the independent review requirements",
    "Private conversations require explicit owner invitations.", "Priority: High", "Time needed: 2.5 hours",
    "Tags: starting, reviewed",
  ])
    expect(host.textContent).toContain(words);
  expect(host.textContent).toMatch(/Starts 11 Oct 2026/);
  expect(host.textContent).toMatch(/Deadline: 14 Oct 2026/);
  await press("Add person");
  expect(applied()).toHaveLength(0); // the first password is missing
});

it("keeps the field, its words and the cursor while the access is checked again", async () => {
  await person();
  await type("Job title", "Site lead");
  const usual = env.request.getMockImplementation()!;
  let answer: () => void = () => {};
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/people/context")) await new Promise<void>((resolve) => (answer = resolve));
    return usual(path);
  });
  /** Nothing of the field may change while the access is read, also while the company is not known. */
  async function stays(label: string, recordEpoch: number) {
    const field = find(label) as HTMLInputElement;
    const words = field.value;
    await act(async () => {
      field.focus();
      field.setSelectionRange(1, 3);
    });
    const same = () => {
      const now = find(label) as HTMLInputElement;
      expect(now === field && document.activeElement === field).toBe(true);
      expect([now.value === words, now.selectionStart, now.selectionEnd]).toEqual([true, 1, 3]);
    };
    const { work } = env.w;
    env.w = { ...env.w, recordEpoch };
    await show();
    same();
    env.w = { ...env.w, work: null };
    await show();
    same();
    env.w = { ...env.w, work };
    await show();
    await act(async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    same();
  }
  await stays("Job title", 1);
  await press("Next");
  await press("Next");
  await type("First password", "only-for-this-test");
  await stays("First password", 2);
});

it("does not add a person while a problem is open", async () => {
  preview = { ...check, accountMode: "existing_account", unresolved: [{ field: "reviewerId", message: "Choose another reviewer." }] };
  await person();
  await press("Next");
  await press("Next");
  expect(host.textContent).toContain("Choose another reviewer.");
  await press("Add person");
  expect(said()).toMatchObject({ kind: "missing", title: "1 problem is open" });
  expect(applied()).toHaveLength(0);
});

it("does not know if it worked: Check again sends the same request", async () => {
  preview = { ...check, accountMode: "existing_account" };
  apply = () => {
    throw new NativeApiError(0, "network", "No answer");
  };
  await person();
  await press("Next");
  await press("Next");
  await press("Add person");
  expect(host.textContent).toContain("We do not know if it worked");
  apply = () => ({ id: "r", userId: "u9" });
  await press("Check again");
  expect(applied()).toHaveLength(2);
  expect(applied()[1]).toEqual(applied()[0]);
  expect(env.router.setParams).toHaveBeenCalledWith({ added: "u9" });
});

it("shows the result from the address, and opens the person", async () => {
  env.params = { added: "me" };
  await show();
  expect(host.textContent).toContain("Person added");
  await press("Open person");
  expect(env.router.replace).toHaveBeenCalledWith({ pathname: "/people/[id]", params: { id: "me", company: "c" } });
});

it("is closed for everybody who is not a leader", async () => {
  env.w.work.me = { ...me, role: "member" };
  await show();
  expect(host.textContent).toContain("Only the company leaders can open this");
  expect(env.request).not.toHaveBeenCalled();
});
