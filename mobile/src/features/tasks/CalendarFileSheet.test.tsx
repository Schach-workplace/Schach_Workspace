// @vitest-environment happy-dom
// C-TASK-19: the deadlines as a calendar file, the row of one deadline and the filters of the calendar.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { calendarMonth, defaultAgendaFilters, type AgendaTask, type AgendaView } from "../../deadlineAgenda";
import { formatWorkDate } from "../../workDates";
import { CalendarFileSheet } from "./CalendarFileSheet";
import { DeadlineFiltersSheet } from "./DeadlineFiltersSheet";
import { DeadlineRow } from "./DeadlineRow";
import type { DeadlineFilters } from "./useTaskDeadlines";

const env = vi.hoisted(() => ({
  valid: true, // the same person in the same company
  read: {} as unknown,
  request: vi.fn(),
  share: vi.fn(),
  retry: vi.fn(),
  say: vi.fn(),
}));
vi.mock("../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    company: "co",
    foreground: true,
    work: {
      company: { timezone: "Asia/Kolkata" },
      people: [{ id: "p", name: "Ada", departmentId: "d" }],
      departments: [{ id: "d", name: "Design" }],
      projects: [{ id: "x", name: "Launch" }],
    },
  }),
}));
vi.mock("../../execution", () => ({
  useExecutionRead: () => ({ ready: true, data: env.read, retry: env.retry }),
  useExecutionGuard: () => () => () => env.valid,
}));
vi.mock("../../client", () => ({ client: { request: env.request } }));
vi.mock("../../shareDocument", () => ({ shareDocument: env.share }));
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const TICK = "I checked what is in the file and who will get it";
const FINISHED = "Include finished tasks, Also tasks that are cancelled";
const task = (id: string, title: string, dueDate = "2026-10-20") =>
  ({ id, title, status: "todo", ownerId: "p", dueDate, deadlineMode: "all_day", dueAt: "" }) satisfies AgendaTask;
let view: AgendaView;
let host: HTMLElement;
let root: Root;
const show = (element: ReactNode) => act(async () => root.render(element));
const byLabel = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
// A second tap in the same moment is a double tap, so every press is one second later
const press = (target: HTMLElement) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 1000);
    target.click();
  });
const click = (title: string) =>
  press([...host.querySelectorAll("button")].find((one) => one.textContent === title)!);
const setView = (more: Partial<AgendaView>) => {
  view = { ...view, ...more };
  env.read = view;
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  env.valid = true;
  setView({ tasks: [task("t", "Drawings")], complete: true, timezone: "Asia/Kolkata" });
  for (const mock of [env.share, env.retry, env.say]) mock.mockReset();
  env.request.mockReset().mockImplementation(async () => view);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

const file = (onClose = () => {}, filters?: DeadlineFilters) => (
  <CalendarFileSheet open from="2026-10-18" to="2026-11-14" filters={filters} onClose={onClose} />
);

it.each(["current", "changed", "revoked", "failed"])(
  "reads the list again before it is shared, and needs the tick: %s",
  async (mode) => {
    const close = vi.fn();
    await show(file(close));
    expect(host.textContent).toContain("Drawings");
    await click("Share file");
    expect(env.request).not.toHaveBeenCalled();
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title: "Tick the box first" }));
    await press(byLabel(TICK));
    if (mode === "changed") env.request.mockResolvedValue({ ...view, tasks: [] });
    if (mode === "revoked")
      env.request.mockImplementation(async () => {
        env.valid = false;
        return view;
      });
    if (mode === "failed") env.request.mockRejectedValueOnce(new Error("Cannot reach the server."));
    await click("Share file");
    expect(env.request.mock.calls[0][0]).toContain("/companies/co/planning/calendar?from=2026-10-18&to=2026-11-14");
    expect(env.share).toHaveBeenCalledTimes(mode === "current" ? 1 : 0);
    expect(close).toHaveBeenCalledTimes(mode === "current" ? 1 : 0);
    if (mode === "changed" || mode === "failed") {
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        mode === "changed" ? "The deadlines changed" : "Cannot reach the server.",
      );
      expect(env.retry).toHaveBeenCalledTimes(mode === "changed" ? 1 : 0);
      // The tick is gone, so nothing can be shared before a new look
      expect(byLabel(TICK).getAttribute("aria-checked")).toBe("false");
      await click("Share file");
      expect(env.request).toHaveBeenCalledOnce();
    }
    if (mode === "failed") {
      await press(byLabel(TICK));
      await click("Share file");
      expect(env.share).toHaveBeenCalledOnce();
      expect(env.share.mock.calls[0][0]).toBe("workspace-deadlines-2026-10-18.ics");
      expect(env.share.mock.calls[0][1]).toContain("SUMMARY:Drawings");
    }
  },
);

it("closes after sharing, also while the access is read again", async () => {
  const close = vi.fn();
  // Android: the share page is another app, so the guard says no when the person comes back
  env.share.mockImplementation(async () => {
    env.valid = false;
  });
  await show(file(close));
  await press(byLabel(TICK));
  await click("Share file");
  expect(close).toHaveBeenCalledOnce();
});

it("takes the tick away when the list changes under it, and offers Try again for an incomplete list", async () => {
  await show(file());
  await press(byLabel(TICK));
  expect(byLabel(TICK).getAttribute("aria-checked")).toBe("true");
  setView({ tasks: [...view.tasks, task("u", "Second", "2026-10-21")] });
  await show(file());
  expect(byLabel(TICK).getAttribute("aria-checked")).toBe("false");
  setView({ complete: false });
  await show(file());
  expect(byLabel(TICK)).toBeNull();
  await click("Share file");
  expect(env.request).not.toHaveBeenCalled();
  await click("Try again");
  expect(env.retry).toHaveBeenCalledOnce();
});

it("shares exactly the filtered days that it names", async () => {
  await show(file(undefined, { departmentId: "d", ownerId: "p", openOnly: false }));
  expect(host.textContent).toContain(`1 deadline, ${formatWorkDate("2026-10-18")} to ${formatWorkDate("2026-11-14")}`);
  expect(host.textContent).toContain("Open, finished and cancelled tasks");
  await press(byLabel(TICK));
  await click("Share file");
  expect(env.request).toHaveBeenCalledWith(
    "/companies/co/planning/calendar?from=2026-10-18&to=2026-11-14&departmentId=d&ownerId=p&openOnly=false",
  );
});

it("says the status, the time and the owner of a deadline", async () => {
  const open = vi.fn();
  await show(
    <>
      <DeadlineRow
        task={{ id: "timed", title: "Pour slab", status: "blocked" }}
        time="16:30"
        owner="Ada"
        onPress={open}
      />
      <DeadlineRow task={{ id: "new", title: "Check steel", status: "on_ice" }} time="" owner="Ada" onPress={() => {}} />
    </>,
  );
  expect(byLabel("Pour slab, Blocked, Due 16:30, Ada").querySelector('[data-icon="blocked"]')).not.toBeNull();
  expect(byLabel("Check steel, on ice, All day, Ada")).not.toBeNull();
  await press(byLabel("Pour slab, Blocked, Due 16:30, Ada"));
  expect(open).toHaveBeenCalledOnce();
});

it("changes the filters only with its button", async () => {
  const change = vi.fn();
  const close = vi.fn();
  const sheet = (open: boolean, filters: DeadlineFilters = defaultAgendaFilters) => (
    <DeadlineFiltersSheet open={open} filters={filters} onChange={change} onClose={close} />
  );
  await show(sheet(true));
  await press(byLabel(FINISHED));
  await press(byLabel("Close"));
  expect(close).toHaveBeenCalledOnce();
  expect(change).not.toHaveBeenCalled();
  await show(sheet(false));
  await show(sheet(true));
  expect(byLabel(FINISHED).getAttribute("aria-checked")).toBe("false");
  await press(byLabel("Department, All departments"));
  await press(byLabel("Design"));
  await press(byLabel("Owner, Everyone"));
  await press(byLabel("Ada"));
  await press(byLabel(FINISHED));
  expect(change).not.toHaveBeenCalled();
  await click("Show deadlines");
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ departmentId: "d", ownerId: "p", openOnly: false }));
  await click("Clear");
  expect(change).toHaveBeenLastCalledWith(defaultAgendaFilters);
});

it("uses civil dates across leap months and the end of a year", () => {
  expect(calendarMonth("2028-01-31", 1)).toMatchObject({ from: "2028-02-01", to: "2028-02-29" });
  expect(calendarMonth("2028-01-01", -1).from).toBe("2027-12-01");
  expect(calendarMonth("2026-12-31", 1).to).toBe("2027-01-31");
});
