// @vitest-environment happy-dom
// C-MEET-04: meetings and deadlines on the right day. One of them can fail alone, and the page says what is missing.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultAgendaFilters } from "../../deadlineAgenda";
import { useCalendarDays } from "./useCalendarDays";

const env = vi.hoisted(() => ({ meetings: {} as any, deadlines: {} as any, asked: [] as any[] }));
vi.mock("../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({ company: "c", work: { company: { timezone: "Asia/Kolkata" } } }),
}));
vi.mock("../meetings/useMeetingCalendar", () => ({ useMeetingCalendar: () => env.meetings }));
vi.mock("../tasks/useTaskDeadlines", () => ({
  useTaskDeadlines: (options: unknown) => {
    env.asked.push(options);
    return env.deadlines;
  },
}));

type Hook = ReturnType<typeof useCalendarDays>;
let hook: Hook;
const capture = (value: Hook) => { hook = value; };
function Probe({ again, onHook }: { again: number; onHook: (value: Hook) => void }) {
  const value = useCalendarDays({ from: "2026-12-23", to: "2026-12-25", filters: defaultAgendaFilters, again });
  useEffect(() => void onHook(value));
  return null;
}
let root: Root;
const open = (again = 0) => act(async () => root.render(<Probe again={again} onHook={capture} />));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.asked = [];
  env.meetings = {
    zone: "Europe/London",
    days: new Map([["2026-12-23", [{ id: "night" }]], ["2026-12-24", [{ id: "night" }, { id: "morning" }]]]),
    calendar: { complete: true },
    error: "",
    refused: false,
    loading: false,
    load: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
  };
  env.deadlines = {
    zone: "Asia/Kolkata",
    byDay: new Map([["2026-12-24", [{ task: { id: "t" }, time: "16:30" }]]]),
    loading: false,
    incomplete: false,
    error: "",
    denied: false,
    retry: vi.fn(),
  };
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

const shape = () => hook.days.map((day) => [day.date, day.meetings.map((one) => one.id), day.deadlines.map((one) => one.task.id)]);

it("has every day, with its meetings and its deadlines", async () => {
  await open();
  expect(shape()).toEqual([
    ["2026-12-23", ["night"], []],
    ["2026-12-24", ["night", "morning"], ["t"]],
    ["2026-12-25", [], []],
  ]);
  expect(hook).toMatchObject({ missing: [], loading: false, phoneZone: "Europe/London", companyZone: "Asia/Kolkata" });
});

it("keeps the meetings when the deadlines fail, and says so", async () => {
  env.deadlines = { ...env.deadlines, byDay: new Map(), error: "Cannot reach the server." };
  await open();
  expect(shape()[1]).toEqual(["2026-12-24", ["night", "morning"], []]);
  expect(hook.missing.map((one) => [one.part, one.text])).toEqual([
    ["deadlines", "Deadlines could not be loaded. They are missing here."],
  ]);
  hook.missing[0].retry?.();
  expect(env.deadlines.retry).toHaveBeenCalledOnce();
  expect(env.meetings.retry).not.toHaveBeenCalled();
});

it("keeps the deadlines when the meetings fail, and says so", async () => {
  env.meetings = { ...env.meetings, days: new Map(), calendar: null, error: "Failed." };
  await open();
  expect(shape()[1]).toEqual(["2026-12-24", [], ["t"]]);
  expect(hook.missing.map((one) => one.part)).toEqual(["meetings"]);
  hook.missing[0].retry?.();
  expect(env.meetings.retry).toHaveBeenCalledOnce();
});

it("tells an old list from a missing one, and offers no second try after a refusal", async () => {
  env.meetings = { ...env.meetings, error: "Failed." };
  env.deadlines = { ...env.deadlines, byDay: new Map(), denied: true, error: "No access" };
  await open();
  expect(hook.missing[0].text).toContain("You see the ones that were loaded before.");
  expect(hook.missing[1]).toEqual({ part: "deadlines", text: "You cannot see the deadlines any more." });
});

it("reads both again when the page asks for it, not at the first look", async () => {
  await open();
  expect(env.meetings.load).not.toHaveBeenCalled();
  await open(1);
  expect(env.meetings.load).toHaveBeenCalledExactlyOnceWith(true);
  expect(env.deadlines.retry).toHaveBeenCalledOnce();
});
