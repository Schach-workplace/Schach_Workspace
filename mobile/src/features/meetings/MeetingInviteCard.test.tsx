// @vitest-environment happy-dom
// The cases of NativeMeetingInvitationCard.test.tsx, and the word of every state (G-MEET-C34).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MeetingInviteCard } from "./MeetingInviteCard";

const env = vi.hoisted(() => ({ request: vi.fn(), push: vi.fn() }));
vi.mock("../../client", () => ({ client: { request: env.request } }));
vi.mock("../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("./useMeetingCalendar", () => ({ deviceTimeZone: () => "Asia/Kolkata" }));
vi.mock("../../ui/icons", () => {
  const Icon = () => createElement("i");
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

const occurrence = {
  id: "occurrence", meetingId: "meeting", conversationId: "source", title: "Weekly team",
  state: "scheduled", recurrenceLocal: "2027-03-17T19:30", localStart: "2027-03-17T19:30",
  timeZone: "Asia/Kolkata", startAt: "2027-03-17T14:00:00Z", endAt: "2027-03-17T14:30:00Z",
  resolution: "exact", version: 1, sequence: 0, overridden: false,
};
let root: Root;
let host: HTMLElement;
const show = (foreground = true) =>
  act(async () => {
    root.render(<MeetingInviteCard company="c" conversation="dm" message="invite" foreground={foreground} />);
    await vi.advanceTimersByTimeAsync(1);
  });
const press = (label: string) =>
  act(async () => {
    const button = host.querySelector<HTMLElement>(`[aria-label^="${label}"]`);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2027-03-17T13:50:00Z") });
  vi.resetAllMocks();
  env.request.mockResolvedValue(occurrence);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("re-authorizes a DM invitation on tap before entering its occurrence", async () => {
  await show();
  expect(host.textContent).toContain("Weekly team");
  expect(host.textContent).toContain("Today, 7:30 to 8:00 pm");
  await press("Join Weekly team");
  expect(env.request.mock.calls).toEqual([
    ["/companies/c/conversations/dm/messages/invite/meeting-invitation"],
    ["/companies/c/conversations/dm/messages/invite/meeting-invitation"],
  ]);
  expect(env.push).toHaveBeenCalledWith({
    pathname: "/meeting/[id]", params: { id: "meeting", occurrence: "occurrence", company: "c", panel: "join" },
  });
});

it("does not open a stale invitation when access was lost on tap", async () => {
  await show();
  env.request.mockRejectedValueOnce(new Error("Gone"));
  await press("Join Weekly team");
  expect(env.push).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not open");
  expect(host.textContent).not.toContain("Weekly team");
  await press("Try again");
  expect(host.textContent).toContain("Weekly team");
  expect(env.push).not.toHaveBeenCalled();
});

it.each([
  ["2027-03-17T13:00:00Z", {}, "Scheduled", "Open"],
  ["2027-03-17T13:50:00Z", {}, "Scheduled", "Join"],
  ["2027-03-17T14:10:00Z", {}, "In progress", "Join"],
  ["2027-03-17T14:10:00Z", { canJoin: false }, "In progress", "Open"],
  ["2027-03-17T14:40:00Z", {}, "Ended", "Open"],
  ["2027-03-17T13:50:00Z", { state: "cancelled" }, "Cancelled", "Open"],
])("at %s with %o it says %s and %s", async (at, more, state, button) => {
  vi.setSystemTime(new Date(at));
  env.request.mockResolvedValue({ ...occurrence, ...more });
  await show();
  expect(host.textContent).toContain(state);
  await press(`${button} Weekly team`);
  expect(env.push.mock.calls[0][0].params.panel).toBe(button === "Join" ? "join" : undefined);
});

it("gets Join by itself 15 minutes before the start", async () => {
  vi.setSystemTime(new Date("2027-03-17T13:44:00Z"));
  await show();
  expect(host.querySelector('[aria-label="Open Weekly team"]')).not.toBeNull();
  await act(async () => void (await vi.advanceTimersByTimeAsync(60_010)));
  expect(host.querySelector('[aria-label="Join Weekly team"]')).not.toBeNull();
});

it("shows nothing of the meeting in the background", async () => {
  await show();
  await show(false);
  expect(host.textContent).not.toContain("Weekly team");
});
