// @vitest-environment happy-dom
// C-TASK-18: the list of the templates, the form, archive, and what happens when somebody else was faster.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForms } from "../shell/keepForm";
import { TaskTemplatesScreen } from "./TaskTemplatesScreen";
import { TemplateFormScreen } from "./TemplateFormScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  request: vi.fn(),
  execute: vi.fn(),
  abandon: vi.fn(),
  attempt: null as object | null,
  strip: null as { state: string } | null,
  router: { push: vi.fn(), back: vi.fn(), canGoBack: () => true, dismissTo: vi.fn() },
  held: false,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean) => {
    env.held = held;
    return () => {};
  },
}));
vi.mock("../../client", () => ({
  client: { generation: 1, endpoint: "https://x.test", request: env.request },
  NativeApiError: class extends Error {},
}));
vi.mock("../../execution", () => ({
  useExecutionMutation: () => ({ attempt: env.attempt, busy: false, error: "", execute: env.execute, abandon: env.abandon }),
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, children, strip, floating }: any) =>
    createElement("main", {}, createElement("h1", {}, title), children, floating, createElement("footer", {}, strip)),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions, error }: any) =>
    open ? createElement("section", { role: "dialog", "aria-label": `Sheet ${title}` }, children, error, actions) : null,
}));
vi.mock("../../ui/useMotion", () => ({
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

const person = (id: string, name: string, more = {}) => ({
  id, name, title: "", role: "member", departmentId: "d1", managerId: "", active: true, ...more,
});
const template = (id: string, more = {}) => ({
  id, companyId: "c", version: 3, kind: "task", name: `Template ${id}`, description: "", scopeOwnerId: "me",
  scopeDepartmentId: "", archived: false,
  defaults: { title: "Inspect", description: "", priority: "high", checklist: ["Oil"], status: "todo", ownerPolicy: "actor" },
  ...more,
});

let root: Root;
let host: HTMLElement;
const as = (role: string) => {
  const me = person("me", "Rohan Mehta", { role });
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } },
    work: {
      me, company: { id: "c", timezone: "Asia/Kolkata" }, people: [me, person("dev", "Dev Kulkarni")],
      departments: [{ id: "d1", name: "Finance" }], projects: [], tasks: [],
    },
  };
};
const show = (page: ReactNode) => act(async () => root.render(page));
const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.findLast((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
const press = (label: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500);
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const write = (label: string, words: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const valueOf = (label: string) => (find(label) as HTMLInputElement).value;
const saved = () => expect.objectContaining({ kind: "done" });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.request.mockReset();
  env.execute.mockReset().mockImplementation(async (_path, _body, _method, committed) => committed({}));
  env.attempt = null;
  env.strip = null;
  keptForms.clear();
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

it("lists the templates, the archived ones apart, and opens one", async () => {
  env.request.mockResolvedValue({ templates: [template("1"), template("2", { archived: true, scopeOwnerId: "dev" })] });
  await show(<TaskTemplatesScreen kind="task" onKind={vi.fn()} />);
  const rows = [...host.querySelectorAll('[data-testid="template-row"]')].map((row) => row.getAttribute("aria-label"));
  expect(rows).toEqual(["Template 1, for Rohan Mehta, 1 check", "Template 2, for Dev Kulkarni, 1 check"]);
  expect(host.textContent).toContain("Archived");
  await press("Template 1");
  expect(env.router.push).toHaveBeenCalledWith({
    pathname: "/task/templates", params: { company: "c", kind: "task", template: "1" },
  });
});

it("says that there are none, and offers Try again after an error", async () => {
  env.request.mockRejectedValueOnce(new Error("x")).mockResolvedValue({ templates: [] });
  await show(<TaskTemplatesScreen kind="checklist" onKind={vi.fn()} />);
  expect(host.textContent).toContain("The templates did not load");
  await press("Try again");
  expect(host.textContent).toContain("No checklists yet");
});

it("gives a viewer neither the list nor the form", async () => {
  as("viewer");
  await show(<TaskTemplatesScreen kind="task" onKind={vi.fn()} />);
  expect(host.textContent).toContain("You cannot change templates");
  await show(<TemplateFormScreen id="" kind="task" />);
  expect(host.textContent).toContain("You cannot change templates");
  expect(env.request).not.toHaveBeenCalled();
});

it("makes a new template, after it said what is missing", async () => {
  await show(<TemplateFormScreen id="" kind="task" />);
  await press("Save template");
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "missing", title: "Name is missing" }));
  expect(env.execute).not.toHaveBeenCalled();
  await write("Name of the template", "Inspection");
  await write("Task title", "Inspect the machine");
  await write("Days until the deadline", "7");
  expect(env.held).toBe(true);
  await press("Save template");
  const [path, body, method] = env.execute.mock.calls[0];
  expect([path, method]).toEqual(["/task-templates", "POST"]);
  expect(body).toMatchObject({
    kind: "task", name: "Inspection", scopeOwnerId: "me", defaults: { title: "Inspect the machine", relativeDueDays: 7 },
  });
  expect(env.say).toHaveBeenLastCalledWith(saved());
  expect(env.router.back).toHaveBeenCalledOnce();
  expect(keptForms.unsaved).toBe(false);
});

it("sends the version with a change, and nothing when nothing changed", async () => {
  env.request.mockResolvedValue({ template: template("1") });
  await show(<TemplateFormScreen id="1" kind="task" />);
  await press("Save template");
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Nothing changed" }));
  await write("Name of the template", "New name");
  await press("Save template");
  expect(env.execute.mock.calls[0].slice(0, 3)).toEqual([
    "/task-templates/1", expect.objectContaining({ name: "New name", version: 3, archived: false }), "PATCH",
  ]);
});

it("keeps what was typed when somebody else saved first", async () => {
  env.request.mockResolvedValueOnce({ template: template("1") });
  await show(<TemplateFormScreen id="1" kind="task" />);
  await write("Name of the template", "Mine");
  env.request.mockResolvedValue({
    template: template("1", { version: 4, name: "Theirs", defaults: { ...template("1").defaults, title: "Their title" } }),
  });
  env.execute.mockRejectedValueOnce(Object.assign(new Error("x"), { status: 409, code: "version_conflict" }));
  await press("Save template");
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Someone changed this template" }));
  expect(valueOf("Name of the template")).toBe("Mine");
  expect(valueOf("Task title")).toBe("Their title");
  await press("Save template");
  expect(env.execute.mock.lastCall![1]).toMatchObject({ name: "Mine", version: 4 });
});

it("takes the form and its text away when the template is refused", async () => {
  env.request.mockResolvedValueOnce({ template: template("1") });
  await show(<TemplateFormScreen id="1" kind="task" />);
  await write("Name of the template", "Mine");
  expect(keptForms.unsaved).toBe(true);
  env.request.mockRejectedValue(Object.assign(new Error("x"), { status: 404 }));
  env.execute.mockRejectedValueOnce(Object.assign(new Error("x"), { status: 409, code: "version_conflict" }));
  await press("Save template");
  expect(host.textContent).toContain("You cannot open this template");
  expect(find("Name of the template")).toBeUndefined();
  expect(host.textContent).not.toContain("Inspect");
  expect(keptForms.unsaved).toBe(false);
});

it("keeps the text after a no of the server, and can send it as a new try", async () => {
  env.execute.mockRejectedValueOnce(Object.assign(new Error("Choose an active person."), { status: 422 }));
  await show(<TemplateFormScreen id="" kind="task" />);
  await write("Name of the template", "Inspection");
  await write("Task title", "Inspect");
  await press("Save template");
  expect(env.abandon).toHaveBeenCalledOnce();
  expect(env.say).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: "failed", title: "Template not saved", detail: "Choose an active person." }),
  );
  expect(valueOf("Name of the template")).toBe("Inspection");
});

it("offers only Try again after a lost answer", async () => {
  env.attempt = { payload: {} };
  await show(<TemplateFormScreen id="" kind="task" />);
  expect(host.textContent).toContain("We do not know if it was saved.");
  expect(find("Save template")).toBeUndefined();
  await press("Try again");
  expect(env.execute).toHaveBeenCalledOnce();
});

it("asks before it archives, and can use a template again", async () => {
  env.request.mockResolvedValue({ template: template("1") });
  await show(<TemplateFormScreen id="1" kind="task" />);
  await press("Archive this template");
  expect(env.execute).not.toHaveBeenCalled();
  await press("Archive");
  expect(env.execute.mock.lastCall!.slice(0, 3)).toEqual([
    "/task-templates/1", expect.objectContaining({ version: 3, archived: true }), "PATCH",
  ]);
  env.request.mockResolvedValue({ template: template("2", { archived: true }) });
  await show(<TemplateFormScreen id="2" kind="task" />);
  await press("Use again");
  expect(env.execute.mock.lastCall![1]).toMatchObject({ archived: false });
});

it("does not let a member change the template of somebody else", async () => {
  as("member");
  env.request.mockResolvedValue({ template: template("1", { scopeOwnerId: "dev" }) });
  await show(<TemplateFormScreen id="1" kind="task" />);
  expect(host.textContent).toContain("You cannot change this template");
  expect(host.textContent).toContain("Ask Dev Kulkarni");
});

it("sends nothing without internet", async () => {
  env.strip = { state: "off" };
  await show(<TemplateFormScreen id="" kind="task" />);
  await write("Name of the template", "Inspection");
  await write("Task title", "Inspect");
  await press("Save template");
  expect(env.execute).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "No internet" }));
});
