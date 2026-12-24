// @vitest-environment happy-dom
// C-PROJ-01: rows, search, filters and states of the project list.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectListScreen } from "./ProjectListScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  read: {} as any,
  strip: null as null | { state: string },
  say: vi.fn(),
  push: vi.fn(),
  client: { generation: 1 },
}));
vi.mock("expo-router", () => ({ router: { push: env.push }, useIsFocused: () => true }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../execution", () => ({ useExecutionRead: () => env.read }));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: async () => {} }),
  openNetworkSettings: async () => {},
}));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: unknown) => !!strip,
  PageFrame: ({ actions = [], subtitle, floating, children }: any) =>
    createElement(
      "main",
      {},
      createElement("p", { id: "subtitle" }, subtitle),
      actions.map((one: any) =>
        createElement("button", { key: one.testID, "aria-label": one.label, onClick: one.onPress }),
      ),
      children,
      floating,
    ),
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
    RefreshControl: ({ onRefresh, children }: any) =>
      createElement("div", {}, createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }), children),
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const project = (id: string, name: string, more: Record<string, unknown> = {}) => ({
  id, name, status: "active", ownerId: "arjun", departmentId: "eng", dueDate: "2027-01-30", ...more,
});
const task = (projectId: string, status: string, dueDate = "2026-12-30") => ({
  id: `${projectId}-${status}`, projectId, status, dueDate,
});
const projects = [
  project("p1", " Phoenix Tower "),
  project("p2", "Factory performance", { ownerId: "hidden", departmentId: "mfg", dueDate: "" }),
  project("p3", "Old yard", { status: "completed" }),
];
const answer = (rows?: unknown[], more: Record<string, unknown> = {}) => ({
  data: rows && { projects: rows },
  ready: !!rows,
  loading: false,
  denied: false,
  error: undefined,
  retry: vi.fn(),
  ...more,
});
const workspace = (role = "manager") => ({
  company: "c",
  foreground: true,
  policyEpoch: 1,
  session: { user: { id: "me" } },
  refresh: vi.fn(async () => {}),
  work: {
    readBasis: "one",
    me: { id: "me", role },
    company: { id: "c", timezone: "Asia/Kolkata" },
    people: [{ id: "arjun", name: "Arjun Shah" }],
    departments: [{ id: "eng", name: "Engineering" }, { id: "mfg", name: "Manufacturing" }],
    tasks: [task("p1", "done"), task("p1", "todo", "2026-12-20")],
  },
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.strip = null;
  env.w = workspace();
  env.read = answer(projects);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () => act(async () => root.render(<ProjectListScreen page="/projects" />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label).at(-1);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const type = (label: string, value: string) =>
  act(async () => {
    const input = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const rows = () =>
  [...host.querySelectorAll('[data-testid="project-row"]')].map((row) => row.getAttribute("aria-label"));
const headers = () => [...host.querySelectorAll('[role="heading"], h1, h2')].map((one) => one.textContent);
const subtitle = () => host.querySelector("#subtitle")?.textContent;

const PHOENIX = "Phoenix Tower, 50% done, 1 late task, details closed";
const FACTORY = "Factory performance, No tasks yet, details closed";

describe("rows", () => {
  it("starts with the active projects and says how far each one is", async () => {
    await show();
    expect(rows()).toEqual([PHOENIX, FACTORY]);
    expect(subtitle()).toBe("2 active projects");
  });

  it("opens one row at a time with its facts, and then the project", async () => {
    await show();
    await press(PHOENIX);
    for (const words of ["Active", "Ends 30 Jan 2027", "Owner: Arjun Shah", "Department: Engineering"])
      expect(host.textContent).toContain(words);
    await press("Open project Phoenix Tower");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/project/[id]", params: { id: "p1", company: "c" } });
    await press(FACTORY);
    expect(find("Open project Phoenix Tower")).toBeUndefined();
    expect(host.textContent).toContain("No end date");
    // A person this one may not see is not named
    expect(host.textContent).not.toContain("Owner:");
  });

  it("keeps the rows while the list is read again, and drops them when it is refused", async () => {
    await show();
    env.read = answer(undefined, { loading: true });
    await show();
    expect(rows()).toHaveLength(2);
    env.read = answer(undefined, { error: "Failed" });
    await show();
    expect(rows()).toHaveLength(2);
    await press("Load the projects again");
    expect(env.read.retry).toHaveBeenCalledOnce();
    env.read = answer(undefined, { error: "No", denied: true });
    await show();
    expect(rows()).toEqual([]);
    expect(headers()).toEqual(["You cannot open the projects"]);
  });
});

describe("search and filters", () => {
  it("finds by name, owner and department, and closing the search shows all again", async () => {
    await show();
    await press("Search projects");
    await type("Find a project", "MANUFACTURING");
    expect(rows()).toEqual([FACTORY]);
    expect(subtitle()).toBe("Showing 1 of 3");
    await type("Find a project", "arjun");
    expect(rows()).toEqual([PHOENIX]);
    await press("Close search");
    expect(rows()).toHaveLength(2);
  });

  it("filters by status, and a second tap takes the filter away", async () => {
    await show();
    await press("Completed");
    expect(rows()).toEqual(["Old yard, Completed, No tasks yet, details closed"]);
    await press("Completed");
    expect(rows()).toHaveLength(3);
  });

  it("filters by department", async () => {
    await show();
    await press("Department, all");
    await press("Manufacturing");
    expect(rows()).toEqual([FACTORY]);
    await press("Department, Manufacturing");
    await press("All departments");
    expect(rows()).toHaveLength(2);
  });

  it("offers Clear filters when nothing matches, and then shows every project", async () => {
    await show();
    await press("On hold");
    expect(headers()).toEqual(["No project matches"]);
    await press("Clear filters");
    expect(rows()).toHaveLength(3);
  });
});

describe("states", () => {
  it("has other words for a company without projects", async () => {
    env.read = answer([]);
    await show();
    expect(headers()).toEqual(["No projects yet"]);
    expect(find("Clear filters")).toBeUndefined();
    expect(find("Search projects")).toBeUndefined();
  });

  it("is loading, then failed with Try again", async () => {
    env.read = answer(undefined, { loading: true });
    await show();
    expect(find("Loading the projects")).toBeTruthy();
    env.read = answer(undefined, { error: "Failed" });
    await show();
    expect(headers()).toEqual(["We could not load the projects"]);
    await press("Try again");
    expect(env.read.retry).toHaveBeenCalledOnce();
  });

  it("says that there is no internet", async () => {
    env.strip = { state: "off" };
    env.read = answer(undefined, { error: "Failed" });
    await show();
    expect(headers()).toEqual(["Projects need internet"]);
    await press("Try again");
    expect(env.read.retry).toHaveBeenCalledOnce();
  });

  it("keeps the list and tells it when pulling down fails", async () => {
    env.w.refresh.mockRejectedValueOnce(new Error("Failed"));
    await show();
    await press("Pull to refresh");
    expect(env.w.refresh).toHaveBeenCalledWith("tasks");
    expect(env.say.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "failed", action: { label: "Try again" } });
    expect(rows()).toHaveLength(2);
  });
});

describe("new project", () => {
  it.each(["member", "viewer", "finance"])("is not offered to the role %s", async (role) => {
    env.w = workspace(role);
    await show();
    expect(find("New project")).toBeUndefined();
    env.read = answer([]);
    await show();
    expect(find("New project")).toBeUndefined();
  });

  // What happens after saving is in ProjectFormScreen.test.tsx. The new list comes with the news of the app
  it("opens the page with the form, from the button and from the empty list", async () => {
    await show();
    await press("New project");
    expect(env.push.mock.calls).toEqual([[{ pathname: "/project-form", params: { company: "c" } }]]);
    env.read = answer([]);
    await show();
    await act(async () => {
      const button = [...host.querySelectorAll<HTMLElement>('[aria-label="New project"]')][0];
      button.click();
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(env.push).toHaveBeenCalledTimes(2);
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/project-form", params: { company: "c" } });
  });

  it("shows a project that came with the news", async () => {
    await show();
    env.read = answer([...projects, project("p4", "New bridge")]);
    await show();
    expect(rows()).toContain("New bridge, No tasks yet, details closed");
  });
});
