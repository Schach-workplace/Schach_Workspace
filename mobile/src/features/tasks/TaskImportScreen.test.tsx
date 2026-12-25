// @vitest-environment happy-dom
// C-TASK-18: the three steps, errors with the row, an answer that is lost, and no import for a viewer.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TaskImportScreen } from "./TaskImportScreen";

const env = vi.hoisted(() => ({
  file: {} as any,
  say: vi.fn(),
  dismissTo: vi.fn(),
  strip: null as { state: string } | null,
}));
vi.mock("expo-router", () => ({ router: { dismissTo: env.dismissTo } }));
vi.mock("./useTaskFile", () => ({ useTaskFile: () => env.file }));
vi.mock("../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({ company: "c", work: { people: [{ id: "dev", name: "Dev Kulkarni" }] } }),
}));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, children, strip }: any) =>
    createElement("main", {}, createElement("h1", {}, title), children, createElement("footer", {}, strip)),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions }: any) =>
    open ? createElement("section", { role: "dialog", "aria-label": `Sheet ${title}` }, children, actions) : null,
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

const row = (title: string) => ({ title, ownerId: "dev", dueDate: "2026-12-30" });
let root: Root;
let host: HTMLElement;
const show = async (more = {}) => {
  env.file = {
    editable: true, projects: { error: "", retry: vi.fn() }, ready: true, rows: [], canImport: false, unanswered: false,
    error: "", rowErrors: [], notice: "", busy: false, shareTemplate: vi.fn(), choose: vi.fn(), confirmImport: vi.fn(),
    abandon: vi.fn(), ...more,
  };
  await act(async () => root.render(<TaskImportScreen />));
};
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].findLast((one) => one.getAttribute("aria-label") === label);
const press = (label: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500);
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.strip = null;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("starts with the sample file, and says that a file is missing", async () => {
  await show();
  await press("Get the sample file");
  expect(env.file.shareTemplate).toHaveBeenCalledOnce();
  await press("Import tasks");
  expect(env.file.confirmImport).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title: "No file to import" }));
  await press("Choose a file");
  expect(env.file.choose).toHaveBeenCalledOnce();
});

it("shows the number and the first five tasks before anything is added", async () => {
  await show({ canImport: true, rows: ["A", "B", "C", "D", "E", "F", "G"].map(row) });
  expect(host.textContent).toContain("7 tasks in this file");
  expect(host.querySelectorAll('[data-testid="import-row"]')).toHaveLength(5);
  expect(host.textContent).toContain("And 2 more");
  await press("Import 7 tasks");
  expect(env.file.confirmImport).toHaveBeenCalledOnce();
});

it("names the row that is wrong, in simple words", async () => {
  await show({ error: "Row 3: Choose a valid due date." });
  expect(host.textContent).toContain("Row 3: Choose a valid due date.");
  expect(host.textContent).toContain("Nothing was added.");
  await show({ error: "The CSV must include Title and Due date columns." });
  expect(host.textContent).toContain("The file must include Title and Due date columns.");
});

it("lets the person choose another file after the server refused rows", async () => {
  await show({ canImport: true, unanswered: true, rows: [row("A")], error: "Check the rows.", rowErrors: ["Row 2: No such owner."] });
  expect(host.textContent).toContain("Row 2: No such owner.");
  await press("Import tasks");
  expect(env.file.confirmImport).not.toHaveBeenCalled();
  await press("Choose another file");
  expect(env.file.abandon).toHaveBeenCalledOnce();
  expect(env.file.choose).toHaveBeenCalledOnce();
});

it("sends the same import again after a lost answer, and asks before it is given up", async () => {
  await show({ canImport: true, unanswered: true, rows: [row("A")], error: "No answer." });
  expect(host.textContent).toContain("We do not know if the tasks were added.");
  expect(find("Choose another file")).toBeUndefined();
  await press("Try again");
  expect(env.file.confirmImport).toHaveBeenCalledOnce();
  await press("Use another file instead");
  expect(env.file.abandon).not.toHaveBeenCalled();
  await press("Use another file");
  expect(env.file.abandon).toHaveBeenCalledOnce();
});

it("sends nothing without internet, and shows the result", async () => {
  env.strip = { state: "off" };
  await show({ canImport: true, rows: [row("A")] });
  await press("Import 1 task");
  expect(env.file.confirmImport).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "No internet" }));
  await show({ notice: "Imported 1 tasks." });
  await press("See the tasks");
  expect(env.dismissTo).toHaveBeenCalledWith({ pathname: "/(tabs)/work", params: { company: "c" } });
});

it("offers nothing to a viewer", async () => {
  await show({ editable: false });
  expect(host.textContent).toContain("You cannot add tasks");
  expect(find("Choose a file")).toBeUndefined();
});
