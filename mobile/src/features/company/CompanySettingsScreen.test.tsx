// @vitest-environment happy-dom
// C-COMP-02: Company settings for each role. C-COMP-03: the largest text. Also: Run now says the real numbers.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CompanySettingsScreen } from "./CompanySettingsScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  inbox: {} as any,
  request: vi.fn(),
  push: vi.fn(),
  say: vi.fn(),
  fontScale: 1,
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-file-system", () => ({ File: class {}, Paths: {} }));
vi.mock("../../capture", () => ({}));
vi.mock("../../client", () => ({
  client: { endpoint: "https://work.example.test", token: "t", generation: 1, request: env.request },
}));
vi.mock("../inbox/useInbox", () => ({ useInboxState: () => env.inbox }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/SwitchCompanySheet", () => ({
  SwitchCompanySheet: ({ open }: { open: boolean }) => (open ? createElement("section", {}, "Choose a company") : null),
}));
// The frame has its own tests (C-SHELL-01)
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) =>
    createElement("main", {}, createElement("h1", {}, title), createElement("p", {}, subtitle), children),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Image: ({ accessibilityLabel, source }: any) => createElement("img", { alt: accessibilityLabel, src: source.uri }),
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: env.fontScale }),
  };
});

const review = (id: string, more: object = {}) => ({
  id, title: "Steel", kind: "expense_review", sourceKind: "expense", sourceId: id, state: "open", canDecide: true, ...more,
});
const inbox = (items: unknown[] | undefined, failed: string[] = []) => ({
  data: { items }, failed: new Set(failed), refused: new Set(), at: Date.now(),
});
function as(role: string, { admin = false, companies = 2, departmentId = "" } = {}) {
  env.w = {
    ...env.w,
    session: {
      user: { id: "me", isPlatformAdmin: admin },
      companies: [{ id: "c", name: "North Works" }, { id: "d", name: "South Works" }].slice(0, companies),
    },
    work: { ...env.w.work, me: { id: "me", role, departmentId } },
  };
}

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.fontScale = 1;
  env.inbox = inbox([]);
  env.w = {
    company: "c",
    foreground: true,
    refresh: vi.fn(async () => {}),
    work: {
      company: {
        id: "c", name: "North Works", slug: "north", industry: "Engineering",
        timezone: "Asia/Kolkata", currency: "INR", fiscalYearStartMonth: 4,
      },
      people: [{ id: "me", active: true }, { id: "a", active: true }, { id: "b", active: false }],
    },
  };
  as("founder");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () => act(async () => root.render(<CompanySettingsScreen />));
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) =>
  act(async () => {
    const button = find(id);
    if (!button) throw new Error(`No ${id} in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500); // two taps close together are one double tap
  });
const fact = (label: string) =>
  [...host.querySelectorAll("[aria-label]")]
    .map((one) => one.getAttribute("aria-label")!)
    .find((words) => words.startsWith(`${label}, `));

it("shows a founder all facts and everything to manage", async () => {
  await show();
  expect(fact("Name")).toBe("Name, North Works");
  expect(fact("Short name")).toBe("Short name, north");
  expect(fact("Industry")).toBe("Industry, Engineering");
  expect(fact("Time zone")).toBe("Time zone, India, Asia/Kolkata");
  expect(fact("Currency")).toBe("Currency, Indian rupee, ₹");
  expect(fact("Year starts")).toBe("Year starts, April");
  expect(fact("People")).toBe("People, 2 active");
  expect(find("company-expenses")!.textContent).toContain("Nothing is waiting");
  expect(find("company-add")).toBeNull();
  await press("company-change");
  expect(env.push).toHaveBeenLastCalledWith({ pathname: "/company/edit", params: { company: "c" } });
  await press("company-chat-rules");
  expect(env.push).toHaveBeenLastCalledWith({ pathname: "/company/chat-rules", params: { company: "c" } });
});

it("shows a member only the facts, without the number of people, and Switch company", async () => {
  as("member");
  await show();
  expect(fact("Name")).toBe("Name, North Works");
  expect(fact("People")).toBeUndefined();
  expect(host.textContent).not.toContain("Manage");
  for (const id of ["change", "people", "expenses", "chat-rules", "run-now", "add"]) expect(find(`company-${id}`)).toBeNull();
  await press("company-switch");
  expect(host.textContent).toContain("Choose a company");
  // The sheet is a window of its own, so it closes while the access is checked
  env.w = { ...env.w, foreground: false };
  await show();
  expect(host.textContent).not.toContain("Choose a company");
});

it("counts the expenses that this person may decide now, as the Inbox does", async () => {
  as("head", { departmentId: "dep" });
  env.inbox = inbox([
    review("e1"),
    review("e2", { canDecide: false }),
    review("e3", { snoozedUntil: "2026-12-25T12:00:00Z" }),
    review("e4", { state: "resolved" }),
    review("t1", { kind: "task_review" }),
  ]);
  await show();
  expect(find("company-expenses")!.textContent).toContain("1 is waiting for you");
  expect(find("company-run-now")).toBeNull();
  await press("company-expenses");
  expect(env.push).toHaveBeenLastCalledWith({ pathname: "/(tabs)/inbox", params: { company: "c" } });
  env.inbox = inbox([review("e1"), review("e2")]);
  await show();
  expect(find("company-expenses")!.textContent).toContain("2 are waiting for you");
  env.inbox = inbox(undefined, ["items"]);
  await show();
  expect(find("company-expenses")!.textContent).toContain("The number did not load");
  expect(find("company-expenses")!.textContent).not.toContain("Nothing");
});

it("offers Add company only to the platform admin", async () => {
  as("member", { admin: true, companies: 1 });
  await show();
  expect(find("company-switch")).toBeNull();
  await press("company-add");
  expect(env.push).toHaveBeenLastCalledWith({ pathname: "/company/edit", params: { company: "c", new: "1" } });
});

it("runs the repeating tasks and says the numbers, or offers a new try", async () => {
  env.request.mockResolvedValueOnce({ created: 2, reminders: 0 });
  await show();
  await press("company-run-now");
  expect(env.request).toHaveBeenCalledWith("/companies/c/automations/run", "POST", {});
  expect(env.say).toHaveBeenLastCalledWith({
    kind: "done", title: "Repeating tasks and reminders checked", detail: "2 tasks made, 0 reminders handled.",
  });
  env.request.mockRejectedValueOnce(Object.assign(new Error("Offline"), { status: 0 }));
  await press("company-run-now");
  expect(env.say).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: "failed", action: expect.objectContaining({ label: "Try again" }) }),
  );
});

it("shows the logo only when the company has one", async () => {
  await show();
  expect(host.querySelector("img")).toBeNull();
  env.w = { ...env.w, work: { ...env.w.work, company: { ...env.w.work.company, logoId: "l1" } } };
  await show();
  const logo = host.querySelector("img")!;
  expect(logo.alt).toBe("Logo of North Works");
  expect(logo.src).toBe("https://work.example.test/api/companies/c/logo?v=l1");
});

it("lets labels and values wrap at the largest text", async () => {
  env.fontScale = 2;
  await show();
  for (const element of host.querySelectorAll<HTMLElement>("*")) {
    const hasWords = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());
    if (!hasWords) continue;
    expect(element.style.height).toBe("");
    expect(element.className).not.toMatch(/r-(height|maxHeight|whiteSpace|textOverflow)-/);
  }
});
