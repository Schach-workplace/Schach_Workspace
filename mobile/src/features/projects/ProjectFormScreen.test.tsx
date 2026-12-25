// @vitest-environment happy-dom
// C-PROJ-02: the form for a new project and for a change. The strip names the first missing thing, the typed text stays
// after every failure, a lost answer never makes two projects, and nobody saves over the change of somebody else.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../businessAttempts";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { ProjectFormScreen } from "./ProjectFormScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  strip: null as null | { state: string },
  detail: {} as any,
  read: vi.fn(),
  save: vi.fn(),
  request: vi.fn(),
  say: vi.fn(),
  free: vi.fn(),
  held: false,
  ask: (_options: { repeat: () => void }) => {},
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), dismissTo: vi.fn(), canGoBack: () => true },
}));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean, ask: typeof env.ask) => {
    env.held = held;
    env.ask = ask;
    return env.free;
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({ useAsksItself: () => {}, useUnsavedForm: () => () => {} }));
vi.mock("../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: async () => {} }),
  openNetworkSettings: async () => {},
}));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: unknown) => !!strip,
  PageFrame: ({ title, strip, children }: any) =>
    createElement("main", {}, createElement("h1", {}, title), children, createElement("footer", {}, strip)),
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const project = {
  id: "p1", companyId: "c", version: 7, name: "Phoenix Tower", description: "", ownerId: "arjun", departmentId: "eng",
  memberIds: ["meera"], taskOwnerPolicy: "actor", defaultTaskOwnerId: "", defaultReviewerId: "",
  defaultRequiresApproval: false, startDate: "2026-11-02", dueDate: "2027-01-30", color: "#112233", status: "active", // check-ui-ok: a colour of the test, not of a screen
};
const detailOf = (more: Record<string, unknown> = {}, canEdit = true) => ({
  project: { ...project, ...more },
  canEdit,
  summary: { label: "authorized tasks", total: 0, accepted: 0 },
});
const person = (id: string, name: string, role = "member") => ({
  id, name, role, active: true, departmentId: "eng", managerId: "", title: "",
});
const workspace = (role = "founder") => ({
  company: "c", foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
  refresh: vi.fn(async () => {}), session: { user: { id: "me" } },
  work: {
    readBasis: "b", company: { id: "c", timezone: "Asia/Kolkata" }, me: person("me", "Dev Kulkarni", role),
    people: [person("me", "Dev Kulkarni", role), person("arjun", "Arjun Shah"), person("meera", "Meera Iyer")],
    departments: [{ id: "eng", name: "Engineering" }, { id: "mfg", name: "Manufacturing" }],
    tasks: [],
  },
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.strip = null;
  env.held = false;
  env.w = workspace();
  env.detail = detailOf();
  env.read.mockReset().mockImplementation(async () => structuredClone(env.detail));
  env.save.mockReset().mockResolvedValue({ id: "made" });
  env.request.mockImplementation((path: string, method?: string, body?: unknown) => {
    if (method) return env.save(path, method, body);
    return path.endsWith("/milestones") ? Promise.resolve({ milestones: [] }) : env.read();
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
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const openNew = () => settle(() => root.render(<ProjectFormScreen />));
const openEdit = () => settle(() => root.render(<ProjectFormScreen id="p1" />));
const dialog = () => host.querySelector('[role="dialog"]');
/** In the open sheet, if there is one. */
const find = (label: string) =>
  [...(dialog() ?? host).querySelectorAll<HTMLElement>("[aria-label]")]
    .filter((one) => one.getAttribute("aria-label")?.startsWith(label))
    .at(-1);
const press = (label: string) =>
  settle(() => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const save = () => settle(() => host.querySelector<HTMLElement>('[data-testid="project-save"]')!.click());
const nameField = () => host.querySelector<HTMLInputElement>('[data-testid="project-name"]')!;
const writeName = (words: string) =>
  settle(() => {
    const field = nameField();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const note = () => host.querySelector("footer")!.textContent ?? "";
const bodies = () => env.save.mock.calls.map(([, , body]) => body);
const said = () => env.say.mock.calls.at(-1)?.[0];

describe("a new project", () => {
  it("names the first missing thing in the strip, and shows it at the field after the button", async () => {
    await openNew();
    expect(note()).toContain("Project name is missing");
    expect(host.textContent).not.toContain("Give the project a name.");
    await save();
    expect(host.textContent).toContain("Give the project a name.");
    expect(said()).toMatchObject({ kind: "missing", title: "Project name is missing" });
    expect(env.save).not.toHaveBeenCalled();
    await writeName("Handover north");
    expect(note()).toContain("Ready to create");
    expect(host.textContent).not.toContain("Give the project a name.");
  });

  it("makes the project with its team and what new tasks get, and opens it", async () => {
    await openNew();
    await writeName(" Handover north ");
    await press("Team");
    await press("Meera Iyer");
    await press("Done");
    expect(find("Team, Meera Iyer")).toBeTruthy();
    await press("In a week");
    await press("One fixed person");
    expect(note()).toContain("Task owner is missing");
    await press("Task owner");
    await press("Arjun Shah");
    await press("A reviewer must accept the work");
    expect(note()).toContain("Reviewer is missing");
    await press("Reviewer");
    // Nobody checks the own work
    expect(find("Arjun Shah")).toBeUndefined();
    await press("Meera Iyer");
    await save();
    expect(env.save.mock.calls).toEqual([
      [
        "/companies/c/projects",
        "POST",
        {
          name: "Handover north", description: "", ownerId: "me", memberIds: ["meera"], departmentId: "eng",
          dueDate: "2026-12-31", color: "#F97316", status: "active", taskOwnerPolicy: "fixed", // check-ui-ok: a colour of the test, not of a screen
          defaultTaskOwnerId: "arjun", defaultReviewerId: "meera", defaultRequiresApproval: true,
          retryKey: expect.any(String),
        },
      ],
    ]);
    expect(said()).toMatchObject({ kind: "done", title: "Project created" });
    expect(env.free).toHaveBeenCalled();
    expect(env.router.replace.mock.calls).toEqual([[{ pathname: "/project/[id]", params: { company: "c", id: "made" } }]]);
  });

  it("takes the reviewer away who becomes the owner", async () => {
    await openNew();
    await press("Reviewer");
    await press("Arjun Shah");
    expect(find("Reviewer, Arjun Shah")).toBeTruthy();
    await press("Owner");
    await press("Arjun Shah");
    expect(find("Reviewer, No reviewer")).toBeTruthy();
  });

  it("lets a head choose only the own department", async () => {
    env.w = workspace("head");
    await openNew();
    await press("Department");
    expect(find("Engineering")).toBeTruthy();
    expect(find("Manufacturing")).toBeUndefined();
    expect(find("No department")).toBeUndefined();
  });

  it.each(["member", "viewer", "finance"])("is not for the role %s", async (role) => {
    env.w = workspace(role);
    await openNew();
    expect(host.textContent).toContain("You cannot make a project");
    expect(nameField()).toBeNull();
  });

  it("locks the form after a lost answer, and sends the same data with the same key again", async () => {
    env.save.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer"));
    await openNew();
    await writeName("Handover north");
    await save();
    expect(host.textContent).toContain("We do not know if the project was created");
    expect(note()).toContain("No answer yet");
    expect(nameField().readOnly).toBe(true);
    expect(env.held).toBe(false); // it is kept, so leaving asks nothing
    expect(env.router.replace).not.toHaveBeenCalled();
    await press("Send again");
    const [first, second] = bodies();
    expect(second).toEqual(first);
    expect(env.router.replace).toHaveBeenCalledOnce();
  });

  it("gives the form back with its text when the unknown result is discarded", async () => {
    env.save.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer"));
    await openNew();
    await writeName("Handover north");
    await save();
    await press("Discard");
    expect(dialog()?.textContent).toContain("The project may be there already");
    await press("Discard");
    expect(nameField().value).toBe("Handover north");
    expect(nameField().readOnly).toBe(false);
    expect(host.textContent).not.toContain("We do not know");
  });

  it("says why the server refused it, and every field can be changed again", async () => {
    env.save.mockRejectedValueOnce(new NativeApiError(422, "invalid", "Project name is already used."));
    await openNew();
    await writeName("Handover");
    await save();
    expect(host.textContent).toContain("Project name is already used.");
    expect(nameField().readOnly).toBe(false);
    await writeName("Handover north");
    expect(host.textContent).not.toContain("Project name is already used.");
    await save();
    expect(bodies()[1]).toMatchObject({ name: "Handover north" });
    expect(bodies()[1].retryKey).not.toBe(bodies()[0].retryKey);
  });

  it("keeps the text without internet and sends nothing", async () => {
    await openNew();
    await writeName("Handover north");
    env.strip = { state: "off" };
    await openNew();
    await save();
    expect(said()).toMatchObject({ kind: "failed", title: "No internet" });
    expect(nameField().value).toBe("Handover north");
    expect(env.save).not.toHaveBeenCalled();
  });

  it("keeps the text while the access is checked again", async () => {
    await openNew();
    await writeName("Handover north");
    env.w = { ...env.w, work: null, foreground: false };
    await openNew();
    expect(nameField().value).toBe("Handover north");
    await save();
    expect(said()).toMatchObject({ kind: "info", title: "We are checking your access" });
    expect(env.save).not.toHaveBeenCalled();
  });

  it("asks before typed words are lost", async () => {
    await openNew();
    expect(env.held).toBe(false);
    await writeName("Handover north");
    expect(env.held).toBe(true);
    const repeat = vi.fn();
    await settle(() => env.ask({ repeat }));
    expect(dialog()?.textContent).toContain("Leave this form?");
    await press("Keep writing");
    expect(repeat).not.toHaveBeenCalled();
    expect(nameField().value).toBe("Handover north");
    await settle(() => env.ask({ repeat }));
    await press("Leave");
    expect(repeat).toHaveBeenCalledOnce();
    expect(nameField().value).toBe("");
  });
});

describe("a change of a project", () => {
  it("starts with what the project has, and saves with the version that the person saw", async () => {
    await openEdit();
    expect(host.querySelector("h1")?.textContent).toBe("Edit project");
    expect(nameField().value).toBe("Phoenix Tower");
    for (const field of ["Department, Engineering", "Owner, required, Arjun Shah", "Team, Meera Iyer", "Status, Active"])
      expect(find(field), field).toBeTruthy();
    await writeName("Phoenix north");
    await press("Status");
    await press("On hold");
    await save();
    expect(env.save).toHaveBeenCalledOnce();
    const [path, method, body] = env.save.mock.calls[0];
    expect([path, method]).toEqual(["/companies/c/projects/p1", "PATCH"]);
    expect(body).toMatchObject({
      version: 7, name: "Phoenix north", status: "on_hold", memberIds: ["meera"], dueDate: "2027-01-30", color: "#112233", // check-ui-ok: a colour of the test, not of a screen
    });
    // An older server does not know the start date, so it goes only when it was changed
    expect(body).not.toHaveProperty("startDate");
    // The version alone protects a change of a project: the server takes no key and no other field here
    for (const field of ["retryKey", "companyId", "id"]) expect(body).not.toHaveProperty(field);
    expect(said()).toMatchObject({ kind: "done", title: "Project saved" });
    expect(env.router.back).toHaveBeenCalledOnce();
  });

  it("does not save an end before the start", async () => {
    env.detail = detailOf({ startDate: "2027-01-10" });
    await openEdit();
    await press("In a week"); // the last one on the page belongs to the end date
    expect(host.textContent).toContain("The end date is before the start date.");
    expect(note()).toContain("The dates do not fit");
    await save();
    expect(env.save).not.toHaveBeenCalled();
    await press("Remove the start date");
    expect(host.textContent).not.toContain("The end date is before the start date.");
    await save();
    expect(bodies()[0]).toMatchObject({ startDate: "", dueDate: "2026-12-31" });
  });

  it("has no start date when the server has none", async () => {
    env.detail = detailOf({ startDate: undefined });
    await openEdit();
    expect(host.textContent).not.toContain("Start date");
    expect(host.textContent).toContain("End date");
  });

  it("keeps the text when somebody else changed the project, until the newest version is loaded", async () => {
    await openEdit();
    await writeName("Phoenix north");
    env.save.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "Changed"));
    env.detail = detailOf({ version: 8, name: "Phoenix south" });
    await save();
    expect(host.textContent).toContain("Somebody else changed this project");
    expect(nameField().value).toBe("Phoenix north");
    await save();
    expect(said()).toMatchObject({ kind: "missing", title: "Somebody changed this project" });
    expect(env.save).toHaveBeenCalledOnce();
    await press("Load the newest version");
    expect(nameField().value).toBe("Phoenix south");
    expect(host.textContent).not.toContain("Somebody else changed this project");
    await writeName("Phoenix east");
    await save();
    expect(bodies()[1]).toMatchObject({ version: 8, name: "Phoenix east" });
  });

  it("shows the newest version by itself while nothing is typed", async () => {
    await openEdit();
    env.detail = detailOf({ version: 8, name: "Phoenix south" });
    env.w = { ...env.w, executionEpoch: 1 };
    await openEdit();
    expect(nameField().value).toBe("Phoenix south");
    expect(host.textContent).not.toContain("Somebody else changed this project");
    expect(env.held).toBe(false);
  });

  it("keeps the text after a lost answer, and sees when it was saved after all", async () => {
    env.save
      .mockRejectedValueOnce(new NativeApiError(0, "network", "No answer"))
      .mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "Changed"));
    await openEdit();
    await writeName("Phoenix north");
    await save();
    expect(host.textContent).toContain("We do not know if the project was saved");
    expect(nameField().value).toBe("Phoenix north");
    env.detail = detailOf({ version: 8, name: "Phoenix north" });
    await press("Send again");
    expect(host.textContent).toContain("The project has your changes already");
    expect(host.textContent).not.toContain("Somebody else changed this project");
    await save();
    expect(env.save).toHaveBeenCalledTimes(2);
    expect(said()).toMatchObject({ kind: "done", title: "Project saved" });
    expect(env.router.back).toHaveBeenCalledOnce();
  });

  it("is not for a person without the right", async () => {
    env.detail = detailOf({}, false);
    await openEdit();
    expect(host.textContent).toContain("You cannot change this project");
    expect(nameField()).toBeNull();
  });

  it("takes the text away when the project is refused", async () => {
    await openEdit();
    await writeName("Private words");
    env.read.mockRejectedValue(new NativeApiError(404, "not_found", "Not found"));
    env.w = { ...env.w, executionEpoch: 1 };
    await openEdit();
    expect(host.textContent).toContain("This project is not available to you");
    expect(nameField()).toBeNull();
    env.read.mockImplementation(async () => structuredClone(env.detail));
    await press("Try again");
    expect(nameField().value).toBe("Phoenix Tower");
  });

  it("says when it did not load, and tries again", async () => {
    env.read.mockRejectedValueOnce(new NativeApiError(500, "server", "Broken"));
    await openEdit();
    expect(host.textContent).toContain("We could not load the form");
    await press("Try again");
    expect(nameField().value).toBe("Phoenix Tower");
  });
});
