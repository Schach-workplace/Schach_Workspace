// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ request: vi.fn(), push: vi.fn() }));
vi.mock("./client", () => ({ client: { request: h.request } }));
vi.mock("./realtime", () => ({ acquireRealtime: () => null }));
vi.mock("expo-router", () => ({ router: { push: h.push } }));
vi.mock("./GluestackUI", () => ({
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, disabled, onPress }: any) => createElement("button", { disabled, onClick: onPress }, title),
}));
vi.mock("./MobileUI", () => ({ StatusNotice: ({ children, action }: any) => createElement("div", { role: "alert" }, children, action) }));
import NativeMeetingInvitationCard from "./NativeMeetingInvitationCard";

const occurrence = {
  id: "occurrence", meetingId: "meeting", conversationId: "source", title: "Weekly team",
  state: "scheduled", recurrenceLocal: "2027-03-17T19:30", localStart: "2027-03-17T19:30",
  timeZone: "Asia/Kolkata", startAt: "2027-03-17T14:00:00Z", endAt: "2027-03-17T14:30:00Z",
  resolution: "exact", version: 1, sequence: 0, overridden: false,
};
const host = document.createElement("div");
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  h.request.mockReset(); h.push.mockReset(); vi.useRealTimers();
});

it("re-authorizes a DM invitation on tap before entering its occurrence", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2027-03-17T13:50:00Z"));
  h.request.mockResolvedValue(occurrence);
  root = createRoot(host);
  await act(async () => root!.render(<NativeMeetingInvitationCard company="c" conversation="dm" message="invite" foreground />));
  expect(host.textContent).toContain("Weekly team");
  const join = [...host.querySelectorAll("button")].find((button) => button.textContent === "Join meeting")!;
  await act(async () => join.click());
  expect(h.request.mock.calls).toEqual([
    ["/companies/c/conversations/dm/messages/invite/meeting-invitation"],
    ["/companies/c/conversations/dm/messages/invite/meeting-invitation"],
  ]);
  expect(h.push).toHaveBeenCalledWith({ pathname: "/meeting/[id]", params: { id: "meeting", occurrence: "occurrence", company: "c", panel: "join" } });
});

it("does not open a stale invitation when access was lost on tap", async () => {
  h.request.mockResolvedValueOnce(occurrence).mockRejectedValueOnce(new Error("Gone"));
  root = createRoot(host);
  await act(async () => root!.render(<NativeMeetingInvitationCard company="c" conversation="dm" message="invite" foreground />));
  await act(async () => host.querySelector("button")!.click());
  expect(h.push).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not open");
});
