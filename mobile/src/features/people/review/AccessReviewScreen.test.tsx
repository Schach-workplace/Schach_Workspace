// @vitest-environment happy-dom
// U-PEOPLE-09: the page of an access review: what is missing, what will change, the question, and an earlier review.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { clearAllDrafts } from "../../../conversationDrafts";
import { AccessReviewScreen } from "./AccessReviewScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  request: vi.fn(),
  say: vi.fn(),
  params: {} as Record<string, string>,
  push: vi.fn(),
}));
vi.mock("expo-router", () => ({
  router: { push: env.push },
  useLocalSearchParams: () => env.params,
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

const person = (id: string, name: string, role = "member") => ({
  id, name, role, email: `${id}@example.test`, departmentId: "", managerId: "", title: "", capacityHours: 40, active: true,
  membershipVersion: 1, memberAccessEpoch: 1,
});
const people = [person("me", "Rohan Mehta", "founder"), person("dev", "Dev Kulkarni")];
const earlier = {
  id: "r0", state: "completed", reason: "Half year", reviewerId: "me", createdAt: "2026-06-01T06:00:00Z",
  completedAt: "2026-06-01T07:00:00Z",
  decisions: [{ userId: "dev", action: "keep", expectedMembershipVersion: 1, reason: "Still on the site" }],
};

let root: Root;
let host: HTMLElement;
const run = (what: () => unknown) =>
  act(async () => {
    await what();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
const show = () => run(() => root.render(<AccessReviewScreen />));
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) =>
  run(() => {
    const button = byId(id);
    if (!button) throw new Error(`No "${id}" in ${host.innerHTML}`);
    button.click();
  });
const label = (words: string, inside: ParentNode = host) =>
  [...inside.querySelectorAll<HTMLElement>("[aria-label]")].find((one) => one.getAttribute("aria-label")?.startsWith(words));
const write = (id: string, words: string) =>
  run(() => {
    const field = byId(id) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const sent = () => env.request.mock.calls.filter(([, method]) => method === "POST");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // Every look at the clock is one second later, so that no tap counts as a double tap
  let clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.params = {};
  env.w = {
    company: "c", foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0, session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: { readBasis: "b", me: people[0], people, departments: [], company: { id: "c", timezone: "Asia/Kolkata" } },
  };
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/people/context")) return { people, departments: [], roles: ["founder", "member"], readBasis: "b" };
    if (path.endsWith("/people/access-reviews")) return { items: [earlier] };
    if (path.endsWith("/access-reviews/r0")) return earlier;
    if (path.endsWith("/preview")) return { id: "r1", previewId: "p1", version: 1 };
    return { id: "r1", decisions: [] };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  vi.mocked(Date.now).mockRestore();
  await act(async () => root.unmount());
  host.remove();
});

it("does not check before everybody has a decision, and says how many are missing", async () => {
  await show();
  await press("review-start");
  expect(host.textContent).toContain("0 of 2 decided");
  await press("review-check");
  expect(env.say).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: "missing", title: "2 people without a decision" }),
  );
  expect(sent()).toEqual([]);
});

it("offers only what the server allows for yourself", async () => {
  await show();
  await press("review-start");
  const [mine, other] = [...host.querySelectorAll('[data-testid="review-person"]')];
  expect(label("Stop access", mine)).toBeUndefined();
  expect(label("Person leaves", mine)).toBeUndefined();
  expect(label("Stop access", other)).toBeTruthy();
});

it("shows who loses the access, asks once more, and opens the finished review", async () => {
  await show();
  await press("review-start");
  await write("review-reason", "Every three months");
  const other = host.querySelectorAll('[data-testid="review-person"]')[1];
  await run(() => label("Stop access", other)!.click());
  await press("review-keep-others");
  await press("review-check");
  expect(byId("review-change")?.textContent).toContain("Dev Kulkarni");
  expect(host.textContent).toContain("1 person without a change.");
  await press("review-finish");
  const question = host.querySelector('[role="dialog"]')!;
  expect(question.textContent).toContain("Stop the access of 1 person?");
  expect(question.textContent).toContain("Dev Kulkarni");
  expect(sent()).toHaveLength(1);
  await run(() => label("Stop access and finish", question)!.click());
  expect(sent()[1][0]).toBe("/companies/c/people/access-reviews/r1/complete");
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "done", title: "Review finished" }));
  expect(env.push).toHaveBeenCalledWith({ pathname: "/people/reviews", params: { company: "c", review: "r1" } });
});

it("keeps the decisions, the field and the cursor while the access is checked again", async () => {
  await show();
  await press("review-start");
  const other = host.querySelectorAll('[data-testid="review-person"]')[1];
  await run(() => label("Stop access", other)!.click());
  await write("review-reason", "Every three months");
  const field = byId("review-reason") as HTMLTextAreaElement;
  await run(() => {
    field.focus();
    field.setSelectionRange(1, 3);
  });
  const same = () => {
    expect(byId("review-reason") === field && document.activeElement === field).toBe(true);
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(["Every three months", 1, 3]);
    expect(host.textContent).toContain("1 of 2 decided");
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

it("says in a finished review that the access stays until the handover", async () => {
  env.params = { review: "r0" };
  const usual = env.request.getMockImplementation()!;
  env.request.mockImplementation(async (path: string) =>
    path.endsWith("/access-reviews/r0")
      ? { ...earlier, decisions: [{ userId: "dev", action: "departure_required", expectedMembershipVersion: 1, handoverStatus: "pending" }] }
      : usual(path),
  );
  await show();
  expect(byId("review-decision")?.textContent).toContain("Dev Kulkarni");
  expect(byId("review-decision")?.textContent).toContain("Access stays until the work is handed over");
});

it("shows an earlier review with its reasons, only to read", async () => {
  env.params = { review: "r0" };
  await show();
  expect(host.textContent).toContain("Half year");
  expect(host.textContent).toContain("Reason: Still on the site");
  expect(byId("review-start")).toBeNull();
});
