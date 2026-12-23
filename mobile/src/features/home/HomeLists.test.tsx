// @vitest-environment happy-dom
// C-HOME-02: each list of Home loads, is empty or fails by itself. C-HOME-03: the rings of the team.
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tone } from "../../ui/theme";
import { LateWork } from "./LateWork";
import { yourDay, type NeedsYou, type TeamMember, type YourDayList } from "./listRules";
import { MyTasks } from "./MyTasks";
import { NeedsYouNow } from "./NeedsYouNow";
import { TeamWeek } from "./TeamWeek";
import type { HomeList } from "./useHomeLists";
import { YourDay } from "./YourDay";

const phone = vi.hoisted(() => ({ fontScale: 1 }));
vi.mock("react-native-svg", () => {
  const part = ({ children, stroke }: { children?: ReactNode; stroke?: string }) =>
    createElement("i", { "data-stroke": stroke }, children);
  return { default: part, Circle: part };
});
vi.mock("../../ui/icons", () => ({
  icons: new Proxy({}, { get: (_target, name) => () => createElement("i", { "data-icon": String(name) }) }),
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<typeof import("react-native")>("react-native-web")),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: phone.fontScale }),
}));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  phone.fontScale = 1;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const ready = <T,>(data: T): HomeList<T> => ({ state: "ready", data });
const nothing = () => undefined;

const needs: NeedsYou = {
  first: {
    id: "a", title: "Approve the site expenses", action: "Review now", owner: "Dev Kapoor",
    waits: "Dev waits for your review", late: "1 day late",
    route: { pathname: "/expense/[id]", params: { company: "c", id: "e" } },
  },
  others: "4 more wait for your answer",
};
const day = (list: HomeList<YourDayList>) => (
  <YourDay list={list} onCalendar={nothing} onOpen={nothing} onJoin={nothing} />
);
const team = (list: HomeList<TeamMember[]>) => <TeamWeek list={list} onOpen={nothing} onWorkload={nothing} />;

describe("each list by itself", () => {
  it("shows the failure of one list, and the others stay", async () => {
    const retry = vi.fn();
    await show(
      <>
        <NeedsYouNow list={ready(needs)} onOpen={nothing} />
        {day({ state: "failed", retry })}
        {team({ state: "loading" })}
      </>,
    );
    expect(host.textContent).toContain("Approve the site expenses");
    expect(host.textContent).toContain("Your meetings could not be loaded.");
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(find("Loading your team")).not.toBeNull();
    await press("Try again: Your day");
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("says in words that there is nothing", async () => {
    await show(
      <>
        <NeedsYouNow list={ready<NeedsYou>({ first: null, others: "" })} onOpen={nothing} />
        {day(ready<YourDayList>({ rows: [], more: 0 }))}
        <LateWork list={null} onOpen={nothing} onAll={nothing} />
        <MyTasks list={ready([])} zone="UTC" now={new Date()} onOpen={nothing} onAll={nothing} />
        {team(ready<TeamMember[]>([]))}
      </>,
    );
    for (const words of ["Nothing waits for you.", "No meetings today.", "You have no open tasks.", "No planned work this week."])
      expect(host.textContent).toContain(words);
    expect(host.textContent).not.toMatch(/late/i);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("says without internet what is missing, and no error", async () => {
    await show(<>{day({ state: "offline" })}</>);
    expect(host.textContent).toContain("Your meetings show when you have internet.");
    expect(find("Try again: Your day")).toBeNull();
  });
});

describe("needs you now", () => {
  it("opens the item, and the Inbox for the others", async () => {
    const onOpen = vi.fn();
    await show(<NeedsYouNow list={ready(needs)} onOpen={onOpen} />);
    expect(host.textContent).toContain("Dev waits for your review, 1 day late");
    await press("Review now: Approve the site expenses");
    expect(onOpen).toHaveBeenLastCalledWith(needs.first?.route);
    await press("4 more wait for your answer");
    expect(onOpen).toHaveBeenLastCalledWith(undefined);
  });
});

describe("your day", () => {
  const now = new Date("2026-12-23T10:50:00Z");
  const meetings = [
    { id: "o1", meetingId: "m1", title: "Podium drawings", startAt: "2026-12-23T11:00:00Z", endAt: "2026-12-23T12:00:00Z", state: "scheduled" as const, capacity: 200 },
    { id: "o2", meetingId: "m2", title: "Site walk", startAt: "2026-12-23T12:30:00Z", endAt: "2026-12-23T13:15:00Z", state: "scheduled" as const },
  ];
  const rows = yourDay(meetings, { zone: "Asia/Kolkata", now });

  it("shows only the minutes while the server sends no number of people", async () => {
    await show(<>{day(ready(rows))}</>);
    expect(host.textContent).toContain("In 10 minutes");
    expect(host.textContent).not.toMatch(/people|200/);
  });

  it("joins the meeting that starts, and opens each one", async () => {
    const onOpen = vi.fn();
    const onJoin = vi.fn();
    await show(<YourDay list={ready(rows)} onCalendar={nothing} onOpen={onOpen} onJoin={onJoin} />);
    await press("Join Podium drawings");
    expect(onJoin.mock.calls[0][0]).toMatchObject({ id: "o1", meetingId: "m1" });
    expect(find("Join Site walk")).toBeNull();
    await press("Site walk, 6:00 pm, 45 minutes");
    expect(onOpen.mock.calls[0][0]).toMatchObject({ id: "o2", meetingId: "m2" });
  });
});

describe("the rings of the team", () => {
  const member = (id: string, more: Partial<TeamMember> = {}): TeamMember => ({
    id, name: `${id} Nair`, hours: "20 h", share: 0.5, tooMuch: false, spoken: `${id} Nair, 20 hours left, 40 hours a week`, ...more,
  });
  const strokes = (label: string) =>
    [...find(label)!.querySelectorAll("[data-stroke]")].map((ring) => ring.getAttribute("data-stroke"));
  const people = [
    member("Asha", { hours: "46 h", share: 1, tooMuch: true, spoken: "Asha Nair, 46 hours left, 40 hours a week, too much work" }),
    member("Ravi"),
    member("Meera", { share: 0, spoken: "Meera Nair, 20 hours left, weekly hours are not set" }),
  ];
  const [over, normal, unknown] = people.map(({ spoken }) => spoken);

  it("says too much work with a sign and a word, not only with red", async () => {
    await show(team(ready(people)));
    expect(strokes(over)).toContain(tone.red[0]);
    expect(find(over)?.querySelector('[data-icon="failed"]')).not.toBeNull();
    for (const label of [normal, unknown]) {
      expect(strokes(label)).not.toContain(tone.red[0]);
      expect(find(label)?.querySelector('[data-icon="failed"]')).toBeNull();
    }
  });

  it("shows only the grey ring and the hours without weekly hours", async () => {
    await show(team(ready(people)));
    expect(strokes(normal)).toHaveLength(2);
    expect(strokes(unknown)).toHaveLength(1);
    expect(find(unknown)?.textContent).toContain("20 h");
  });

  it("opens the person and the workload", async () => {
    const onOpen = vi.fn();
    const onWorkload = vi.fn();
    await show(<TeamWeek list={ready(people)} onOpen={onOpen} onWorkload={onWorkload} />);
    await press(normal);
    expect(onOpen).toHaveBeenCalledWith("Ravi");
    await press("Workload");
    expect(onWorkload).toHaveBeenCalledTimes(1);
  });
});

it("puts Join under its meeting with large text, and leaves out the picture of the person", async () => {
  phone.fontScale = 2;
  const now = new Date("2026-12-23T10:50:00Z");
  const rows = yourDay(
    [{ id: "o1", meetingId: "m1", title: "Podium drawings", startAt: "2026-12-23T11:00:00Z", endAt: "2026-12-23T12:00:00Z", state: "scheduled" }],
    { zone: "Asia/Kolkata", now },
  );
  await show(
    <>
      <NeedsYouNow list={ready(needs)} onOpen={nothing} />
      {day(ready(rows))}
    </>,
  );
  expect(host.textContent).not.toContain("DK");
  expect(find("Join Podium drawings")).not.toBeNull();
});
