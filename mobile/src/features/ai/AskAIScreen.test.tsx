// @vitest-environment happy-dom
// C-AI-02: Ask AI switched off, failed, without internet and with an empty question. Also: the answer with
// its sources and pages, one project, a person with @, and nothing left when the access changes.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companyNetworkMessage, NativeApiError } from "../../client";
import type { TopBarAction } from "../../ui/TopBar";
import { AskAIScreen } from "./AskAIScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  read: {} as { capabilities?: object; error: string; retry: () => void },
  projects: {} as { data?: object; error?: string; denied?: boolean; retry: () => void },
  strip: null as object | null,
  reconnect: vi.fn(async () => {}),
  request: vi.fn(),
  router: { push: vi.fn(), dismissTo: vi.fn() },
  fontScale: 1,
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  client: { endpoint: "https://work.example.test", requestReportQuestion: env.request },
}));
vi.mock("../../execution", () => ({
  useExecutionRead: (_path: string, enabled: boolean) => (enabled ? env.projects : { retry: () => {} }),
}));
vi.mock("../../useReportQuestionCapabilities", () => ({ useReportQuestionCapabilities: () => env.read }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: env.reconnect }),
  openNetworkSettings: async () => {},
}));
// The frame has its own tests (C-SHELL-01)
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, actions = [], children, strip }: {
    title: string;
    subtitle: string;
    actions?: TopBarAction[];
    children?: ReactNode;
    strip?: ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      <p>{subtitle}</p>
      {actions.map(({ label, onPress }) => <button key={label} aria-label={label} onClick={onPress} />)}
      {children}
      {strip}
    </main>
  ),
}));
// The sheet has its own tests (C-UI-05)
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, onClose, children, actions }: {
    open: boolean;
    title: string;
    onClose: () => void;
    children?: ReactNode;
    actions?: ReactNode;
  }) =>
    open ? (
      <section role="dialog" aria-label={title}>
        <button aria-label="Close" onClick={onClose} />
        {children}
        {actions}
      </section>
    ) : null,
}));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) =>
        (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: {
      isVisible: () => false,
      metrics: () => undefined,
      addListener: () => ({ remove() {} }),
      dismiss: () => {},
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: env.fontScale }),
  };
});

const on = { enabled: true, intents: [], workspaceChat: true, projectChat: true };
const projects = [{ id: "p_1", name: "Tower B" }, { id: "p_2", name: "Phoenix site" }];
const workspace = (role = "founder", more: Record<string, unknown> = {}) => ({
  company: "c_1",
  foreground: true,
  policyEpoch: 1,
  session: { user: { id: "u_1", name: "Rohan Mehta" } },
  work: {
    company: { id: "c_1" },
    readBasis: "basis",
    me: { role },
    departments: [{ id: "d_1", name: "Engineering" }],
    people: [{ id: "u_dev", name: "Dev Kulkarni", title: "Engineer", departmentId: "d_1", active: true }],
  },
  ...more,
});
const late = {
  state: "answered",
  answer: "There is 1 overdue task. See https://example.test",
  sources: [{ taskId: "t_1", label: "SCH-1005 · Reconcile", detail: "In progress · Owner: Dev Kulkarni" }],
  destinations: [
    { view: "tasks", label: "Open All tasks" },
    { view: "projects", projectId: "p_1", label: "Open Tower B" },
    { view: "webinars", label: "Open Webinars" },
  ],
};
const taskAnswer = {
  asOf: "2026-12-24T08:00:00Z",
  timezone: "Asia/Kolkata",
  tasks: [{
    id: "t_1", code: "SCH-1005", title: "Reconcile", status: "in_progress", priority: "high",
    owner: { name: "Dev Kulkarni", state: "active" }, due: null, dueState: "undated",
  }],
  sources: [{ kind: "task", id: "t_1", apiPath: "/tasks/t_1" }],
  detail: {
    blockerReason: "Waits for the bank",
    dependencies: [
      { id: "t_2", code: "SCH-1", title: "Close the ledger", status: "todo", owner: { name: "Asha", state: "active" }, unresolved: true },
    ],
  },
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T08:00:00Z") });
  vi.clearAllMocks();
  Object.assign(env, {
    w: workspace(),
    read: { capabilities: on, error: "", retry: vi.fn() },
    projects: { data: { projects }, retry: vi.fn() },
    strip: null,
    fontScale: 1,
  });
  env.request.mockReset().mockImplementation(async (_company: string, path: string) =>
    path === "/reports/questions" ? taskAnswer : late);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (project?: string) => act(async () => root.render(<AskAIScreen initialProject={project} />));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    vi.setSystemTime(Date.now() + 1000); // not a double tap
    button.click();
  });
const field = () => find("Ask a question") as HTMLTextAreaElement | null;
const write = (words: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), words);
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
const questions = () => env.request.mock.calls.filter(([, path]) => String(path).endsWith("/chat"));

describe("empty page", () => {
  it("greets the person, offers four questions and says that the answer can be wrong", async () => {
    await show();
    expect(host.textContent).toContain("What do you want to know, Rohan?");
    expect(host.textContent).toContain("It can be wrong. Check the source.");
    for (const question of ["What is late?", "What needs my answer?", "Who has too much work?", "What is next today?"])
      expect(find(question), question).not.toBeNull();
    expect(find("New chat")).toBeNull();
  });

  it("does not offer a viewer the question about too much work", async () => {
    env.w = workspace("viewer");
    await show();
    expect(find("What is late?")).not.toBeNull();
    expect(find("Who has too much work?")).toBeNull();
  });

  it("opens the history of the AI help requests", async () => {
    await show();
    await press("History");
    expect(env.router.push).toHaveBeenCalledWith({
      pathname: "/intelligence/[id]", params: { id: "history", company: "c_1" },
    });
  });
});

describe("answer", () => {
  it("shows plain text, its sources and only the pages that the app knows", async () => {
    await show();
    await press("What is late?");
    expect(questions()[0]).toEqual(["c_1", "/chat", "POST", { question: "What is late?" }, expect.any(AbortSignal)]);
    expect(find("You asked: What is late?")).not.toBeNull();
    expect(host.textContent).toContain("There is 1 overdue task. See https://example.test");
    expect(host.querySelector("a")).toBeNull();
    expect(find("Open Webinars")).toBeNull();
    await press("Open Tower B");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/project/[id]", params: { id: "p_1", company: "c_1" } });
    await press("Open Tasks");
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/(tabs)/work", params: { company: "c_1" } });
  });

  it("opens a source as the server shows it now, and then the task", async () => {
    await show();
    await press("What is late?");
    await press("Source: SCH-1005 · Reconcile, In progress · Owner: Dev Kulkarni");
    const sheet = find("Source of the answer")!;
    expect(sheet.textContent).toContain("In progress");
    expect(find("Owner, Dev Kulkarni")).not.toBeNull();
    expect(find("Deadline, No deadline")).not.toBeNull();
    expect(find("Blocked by, Waits for the bank")).not.toBeNull();
    // This one is not among the sources, so it cannot be opened
    expect(sheet.textContent).toContain("Close the ledger");
    expect(sheet.textContent).toContain("Not finished");
    await press("Open task");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "t_1", company: "c_1" } });
    expect(find("Source of the answer")).toBeNull();
  });

  it.each([
    ["refused", async () => { throw new NativeApiError(404, "not_found", "Gone"); }],
    ["empty", async () => ({ ...taskAnswer, tasks: [], sources: [] })],
  ])("does not open a source that the person may not see any more: %s", async (_name, reply) => {
    await show();
    await press("What is late?");
    env.request.mockImplementation(reply);
    await press("Source: SCH-1005 · Reconcile, In progress · Owner: Dev Kulkarni");
    expect(alerts()[0]).toContain("You cannot open this task now.");
    expect(find("Open task")).toBeNull();
  });

  it("stops a slow question and puts it back, and starts a new chat", async () => {
    await show();
    await press("What is late?");
    env.request.mockImplementation(() => new Promise(() => {}));
    await write("Which ones?");
    await press("Ask");
    expect(find("Looking for the answer")).not.toBeNull();
    await press("Stop");
    expect(field()!.value).toBe("Which ones?");
    expect(find("You asked: Which ones?")).toBeNull();
    await press("New chat");
    expect(field()!.value).toBe("");
    expect(find("You asked: What is late?")).toBeNull();
    expect(host.textContent).toContain("What do you want to know");
  });

  it("names a person with @ and sends the ID", async () => {
    await show();
    await write("What is @dev");
    await press("Mention Dev Kulkarni, Engineer · Engineering");
    expect(field()!.value).toBe("What is @Dev Kulkarni ");
    await press("Ask");
    expect(questions()[0][3]).toEqual({ question: "What is @Dev Kulkarni", personId: "u_dev" });
  });
});

describe("problems", () => {
  it("says when AI is switched off, without a field", async () => {
    env.read = { capabilities: { enabled: false, intents: [], workspaceChat: false, projectChat: false }, error: "Off", retry: vi.fn() };
    await show();
    expect(host.textContent).toContain("AI is not switched on for your company");
    expect(field()).toBeNull();
    expect(env.request).not.toHaveBeenCalled();
  });

  it("keeps a failed question in the field and sends it again", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(500, "internal", "Broken"));
    await show();
    await write("What is late?");
    await press("Ask");
    expect(alerts()[0]).toContain("Your question is still here.");
    expect(field()!.value).toBe("What is late?");
    await press("Try again");
    expect(questions()).toHaveLength(2);
    expect(alerts()).toEqual([]);
    expect(host.textContent).toContain("There is 1 overdue task.");
  });

  it("sends nothing for an empty question", async () => {
    await show();
    await press("Ask");
    expect(alerts()).toEqual(["Write a question first."]);
    expect(document.activeElement).toBe(field());
    await write("What");
    expect(alerts()).toEqual([]);
    expect(questions()).toEqual([]);
  });

  it("sends nothing without internet, and the question goes out when it is back", async () => {
    env.strip = { state: "off" };
    await show();
    await write("What is late?");
    await press("Ask");
    expect(alerts()[0]).toContain("There was no internet.");
    await press("Try again");
    expect(env.reconnect).toHaveBeenCalled();
    expect(questions()).toEqual([]);
    env.strip = null;
    await show();
    await press("Try again");
    expect(questions()).toHaveLength(1);
    expect(host.textContent).toContain("There is 1 overdue task.");
  });

  it.each([
    [companyNetworkMessage, "Ask AI needs internet"],
    ["Could not check availability. Try again.", "Ask AI did not open"],
  ])("offers a new try when the page did not open: %s", async (error, title) => {
    env.read = { error, retry: vi.fn() };
    await show();
    expect(host.textContent).toContain(title);
    await press("Try again");
    expect(env.read.retry).toHaveBeenCalled();
  });
});

describe("one project", () => {
  it("starts with the project of the page that opened it", async () => {
    await show("p_1");
    expect(find("Ask about: Tower B. Change")).not.toBeNull();
    await press("Who is working on this project?");
    expect(questions()[0][1]).toBe("/projects/p_1/chat");
  });

  it("starts new with another project", async () => {
    await show();
    await press("What is late?");
    await press("Ask about: All my work. Change");
    expect(find("Ask about")!.textContent).toContain("Another choice starts a new chat.");
    await press("Phoenix site");
    expect(find("Ask about")).toBeNull();
    expect(find("You asked: What is late?")).toBeNull();
    expect(find("Which tasks are pending?")).not.toBeNull();
  });

  it("does not ask about a project that the person may not see", async () => {
    await show("p_secret");
    expect(host.textContent).toContain("You cannot ask about this project.");
    expect(field()).toBeNull();
    await press("Choose");
    await press("All my work");
    expect(field()).not.toBeNull();
  });

  it("keeps the questions about all work when the projects do not load", async () => {
    env.projects = { error: "Broken", retry: vi.fn() };
    await show();
    expect(field()).not.toBeNull();
    await press("Ask about: All my work. Change");
    await press("Load the projects again");
    expect(env.projects.retry).toHaveBeenCalled();
  });
});

describe("access", () => {
  const talk = async () => {
    await show();
    await press("What is late?");
    await write("Which ones?");
  };

  it("keeps the talk while the app checks the same access again", async () => {
    await talk();
    env.w = workspace("founder", { foreground: false, work: null });
    env.read = { error: "", retry: vi.fn() };
    await show();
    env.w = workspace();
    await show();
    env.read = { capabilities: { ...on }, error: "", retry: vi.fn() };
    await show();
    expect(find("You asked: What is late?")).not.toBeNull();
    expect(field()!.value).toBe("Which ones?");
  });

  it("closes the sheets, which the page cannot hide, while the access is not sure", async () => {
    await talk();
    await press("Source: SCH-1005 · Reconcile, In progress · Owner: Dev Kulkarni");
    await press("Ask about: All my work. Change");
    env.w = workspace("founder", { foreground: false, work: null });
    await show();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it.each<[string, () => void]>([
    ["other rights", () => { env.w = workspace("member"); }],
    ["a new check of the access", () => { env.w = workspace("founder", { policyEpoch: 2 }); }],
    ["another company", () => { env.w = workspace("founder", { company: "c_2" }); }],
    ["another person", () => { env.w = workspace("founder", { session: { user: { id: "u_2", name: "Aditi Rao" } } }); }],
  ])("forgets question and answer with %s", async (_name, change) => {
    await talk();
    change();
    await show();
    expect(find("You asked: What is late?")).toBeNull();
    expect(host.textContent).not.toContain("There is 1 overdue task.");
    expect(field()?.value ?? "").toBe("");
  });

  it("forgets the talk when the server refuses the AI", async () => {
    await talk();
    env.read = { error: "This feature is unavailable in your workspace.", retry: vi.fn() };
    await show();
    expect(host.textContent).not.toContain("There is 1 overdue task.");
    expect(field()).toBeNull();
  });

  it("forgets the talk about a project that is closed for the person", async () => {
    await show("p_1");
    await press("What is late?");
    env.projects = { data: { projects: [projects[1]] }, retry: vi.fn() };
    await show("p_1");
    expect(host.textContent).not.toContain("There is 1 overdue task.");
    expect(host.textContent).toContain("You cannot ask about this project.");
  });
});

it("gives the words of an answer room at 200% text", async () => {
  env.fontScale = 2;
  await show();
  await press("What is late?");
  for (const element of host.querySelectorAll<HTMLElement>("*")) {
    const hasWords = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());
    if (!hasWords) continue;
    for (let box: HTMLElement | null = element; box && box !== host; box = box.parentElement) {
      expect(box.className).not.toMatch(/\br-(height|maxHeight)-/);
      expect(box.style.height).toBe("");
    }
  }
});
