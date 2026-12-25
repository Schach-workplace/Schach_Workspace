// @vitest-environment happy-dom
// C-PROJ-04: the typed text and the field stay while the access is checked again, and after a failed save. Also what is
// missing, the reason for another date, and that a refused project takes the text away.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAttemptsForPrincipal } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { clearConversationDrafts } from "../../conversationDrafts";
import { MilestoneFormScreen } from "./MilestoneFormScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  router: { push: vi.fn(), back: vi.fn(), replace: vi.fn(), canGoBack: () => true },
  free: vi.fn(),
  held: false,
  request: vi.fn(),
  keys: 0,
}));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean) => {
    env.held = held;
    return env.free;
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ title, strip, children }: any) => createElement("main", {}, createElement("h1", {}, title), children, strip),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const milestone = {
  id: "m1", projectId: "p1", version: 4, criteriaVersion: 2, ownerId: "me", reviewerId: "rev", title: "Panels ready",
  description: "", criteria: [{ id: "c1", text: "Panels are tested" }], taskIds: ["t1"], state: "draft",
  dueDate: "2027-01-10", deadlineMode: "all_day", dueAt: "", dueTimezone: "", canEdit: true, canSubmit: true,
};
const project = { project: { id: "p1", name: "Hall 2", version: 11 }, canEdit: true };

let answer: (path: string, method?: string) => unknown;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAttemptsForPrincipal("https://fixture.test", "c", "me");
  for (const id of ["p1", "m1"]) clearConversationDrafts("c", "me", "$milestone:" + id);
  const person = (id: string, name: string) => ({ id, name, active: true, role: "member", departmentId: "" });
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
    session: { user: { id: "me" } }, refresh: vi.fn(async () => {}),
    work: {
      readBasis: "b", company: { id: "c", timezone: "Asia/Kolkata" }, me: person("me", "Meera Iyer"), departments: [],
      people: [person("me", "Meera Iyer"), person("rev", "Arjun Shah")],
      tasks: [{ id: "t1", projectId: "p1", title: "Test panels", status: "todo", version: 7, ownerId: "me" }],
    },
  };
  answer = () => ({ id: "m1" });
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (method) return answer(path, method);
    return path.endsWith("/project-milestones/m1") ? { milestone } : structuredClone(project);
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

const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const showNew = () => settle(() => root.render(<MilestoneFormScreen project="p1" />));
const showEdit = () => settle(() => root.render(<MilestoneFormScreen milestone="m1" />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label)).at(-1);
const press = (label: string) =>
  settle(() => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const write = (label: string, words: string) =>
  settle(() => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const titleField = () => host.querySelector<HTMLInputElement>('[data-testid="milestone-title"]')!;
const sends = () => env.request.mock.calls.filter(([, method]) => method);

it("says what is missing and sends nothing", async () => {
  await showNew();
  await press("Save");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing" }));
  for (const words of ["Give the milestone a title.", "Choose at least one task.", "Choose who checks the milestone.", "Choose a date."])
    expect(host.textContent).toContain(words);
  expect(sends()).toEqual([]);
});

it("keeps the text, the field and the focus while the access is checked again", async () => {
  await showNew();
  await write("Title", "Signed handover");
  expect(env.held).toBe(true);
  const field = titleField();
  field.focus();
  let release!: (value: unknown) => void;
  env.request.mockImplementation(() => new Promise((resolve) => (release = resolve)));
  env.w = { ...env.w, executionEpoch: 1 };
  await showNew();
  expect(titleField()).toBe(field);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("Signed handover");
  await settle(() => release(structuredClone(project)));
  expect(titleField()).toBe(field);
  expect(field.value).toBe("Signed handover");
});

it("takes the text away when the project is refused", async () => {
  await showNew();
  await write("Title", "Private words");
  env.request.mockRejectedValue(new NativeApiError(404, "not_found", "Not found"));
  env.w = { ...env.w, executionEpoch: 1 };
  await showNew();
  expect(host.textContent).toContain("You cannot make a milestone here");
  expect(titleField()).toBeNull();
  env.request.mockImplementation(async () => structuredClone(project));
  env.w = { ...env.w, executionEpoch: 2 };
  await showNew();
  expect(titleField().value).toBe("");
});

it("changes a milestone with its version, and closes the page", async () => {
  await showEdit();
  await write("Title", "Panels checked");
  await press("Save");
  expect(sends()).toEqual([
    [
      "/companies/c/project-milestones/m1",
      "PATCH",
      {
        expectedProjectVersion: 11, version: 4, ownerId: "me", reviewerId: "rev", title: "Panels checked", description: "",
        criteria: [{ id: "c1", text: "Panels are tested" }], taskIds: ["t1"], dueDate: "2027-01-10",
        deadlineMode: "all_day", dueAt: "", dueTimezone: "", deadlineChangeReason: "", retryKey: expect.any(String),
      },
    ],
  ]);
  expect(env.free).toHaveBeenCalled();
  expect(env.router.back).toHaveBeenCalled();
});

it("asks why only when the end date is really another one", async () => {
  await showEdit();
  expect(host.textContent).not.toContain("Why does the date change?");
  await press("Tomorrow");
  expect(host.textContent).toContain("Why does the date change?");
  await press("Save");
  expect(host.textContent).toContain("Write why the end date changes.");
  expect(sends()).toEqual([]);
});

it("keeps the text after a refused save, and locks it after a lost answer", async () => {
  await showEdit();
  await write("Title", "Panels checked");
  answer = () => {
    throw new NativeApiError(422, "invalid", "Reviewer must independently read the project.");
  };
  await press("Save");
  expect(host.textContent).toContain("Reviewer must independently read the project.");
  expect(titleField().value).toBe("Panels checked");
  answer = () => {
    throw new NativeApiError(0, "network", "No answer");
  };
  await press("Save");
  expect(host.textContent).toContain("We do not know if the milestone was saved");
  answer = () => ({ id: "m1" });
  await press("Send again");
  const [, second, third] = sends();
  expect(third).toEqual(second);
  expect(env.router.back).toHaveBeenCalledOnce();
});

it("makes a milestone with its lines, tasks, people and date, and opens it", async () => {
  await showNew();
  await write("Title", "Signed handover");
  await write("Line 1", "Inspect signed evidence");
  await press("Tasks");
  await press("Test panels");
  await press("Done");
  await press("Reviewer");
  // Nobody checks the own work
  expect(find("Meera Iyer")).toBeUndefined();
  await press("Arjun Shah");
  await press("Tomorrow");
  await press("Save");
  expect(sends()).toEqual([
    [
      "/companies/c/projects/p1/milestones",
      "POST",
      {
        expectedProjectVersion: 11, ownerId: "me", reviewerId: "rev", title: "Signed handover", description: "",
        criteria: [{ id: expect.any(String), text: "Inspect signed evidence" }], taskIds: ["t1"], dueDate: "2026-12-25",
        deadlineMode: "all_day", dueAt: "", dueTimezone: "", retryKey: expect.any(String),
      },
    ],
  ]);
  expect(env.free).toHaveBeenCalled();
  expect(env.router.replace).toHaveBeenCalledWith({ pathname: "/milestone/[id]", params: { company: "c", id: "m1" } });
});

it("keeps the search for a reviewer, and who is chosen, while the access is checked again", async () => {
  const more = ["Asha", "Bela", "Chetan", "Dev", "Esha", "Farah", "Gita"].map((name) => ({
    id: name, name, active: true, role: "member", departmentId: "",
  }));
  env.w.work.people.push(...more);
  await showNew();
  await press("Reviewer");
  await press("Arjun Shah");
  await press("Reviewer");
  await write("Find a person", "Arj");
  const search = find("Find a person") as HTMLInputElement;
  search.focus();
  let release!: (value: unknown) => void;
  env.request.mockImplementation(() => new Promise((resolve) => (release = resolve)));
  env.w = { ...env.w, executionEpoch: 1 };
  await showNew();
  expect(find("Find a person")).toBe(search);
  expect(document.activeElement).toBe(search);
  await settle(() => release(structuredClone(project)));
  expect(find("Find a person")).toBe(search);
  expect(search.value).toBe("Arj");
  await press("Arjun Shah");
  expect(find("Reviewer, required, Arjun Shah")).toBeTruthy();
});
