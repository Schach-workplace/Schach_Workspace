// @vitest-environment happy-dom
// Connect 2.0 T036 on mobile: meetings in the calendar screen.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  request: vi.fn(),
  ics: vi.fn(),
  share: vi.fn(),
  push: vi.fn(),
  select: vi.fn(),
  occurrences: [] as unknown[],
}));
vi.mock("./client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: h.request, requestMeetingIcs: h.ics } };
});
vi.mock("./shareDocument", () => ({ shareDocument: h.share }));
vi.mock("expo-router", () => ({ router: { push: h.push } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "uuid-1" }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "co",
    session: { user: { id: "me" } },
    select: h.select,
    work: { people: [{ id: "owner", name: "Owner" }] },
  }),
}));
vi.mock("./GluestackUI", () => ({
  Text: ({ children }: any) => createElement("span", {}, children),
  Box: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", { "aria-label": accessibilityLabel, value, onChange: (e: any) => onChangeText(e.target.value) }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children, title }: any) => createElement("section", { "aria-label": title }, children),
  Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("./MobileUI", () => ({
  Surface: ({ children }: any) => createElement("div", {}, children),
  SectionHeading: ({ title, description }: any) => createElement("h2", {}, `${title} ${description ?? ""}`),
  StatusNotice: ({ children, action }: any) => createElement("p", { role: "alert" }, children, action),
}));
vi.mock("./copy", () => ({ copy: {} }));

import MeetingsSection from "./MeetingsSection";

function occurrence(over: Record<string, unknown> = {}) {
  return {
    id: "occ-1",
    meetingId: "meet-1",
    conversationId: "room-1",
    recurrenceLocal: "2027-03-17T19:30",
    localStart: "2027-03-17T19:30",
    timeZone: "Asia/Kolkata",
    startAt: "2027-03-17T14:00:00Z",
    endAt: "2027-03-17T14:30:00Z",
    resolution: "exact",
    state: "scheduled",
    overridden: false,
    version: 3,
    sequence: 2,
    response: "needs_action",
    viewerLocalStart: "2027-03-17T10:00",
    viewerLocalEnd: "2027-03-17T10:30",
    title: "Weekly sync",
    organizerId: "owner",
    kind: "recurring",
    recurring: true,
    meetingVersion: 4,
    meetingState: "scheduled",
    canManage: true,
    ...over,
  };
}

let node: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.occurrences = [occurrence()];
  for (const f of [h.request, h.ics, h.share, h.push, h.select]) f.mockReset();
  h.request.mockImplementation(async (path: string) => {
    if (path.includes("/meetings?")) return { timeZone: "UTC", complete: true, occurrences: h.occurrences };
    if (path.endsWith("/start")) return { callId: "call-1", occurrenceId: "occ-1" };
    // T038: the lobby view and the join request (an invitee enters directly).
    if (path.includes("/lobby"))
      return {
        lobby: { occurrenceId: "occ-1", locked: false, lobbyMode: "guests", capacity: 100, seatsTaken: 0, version: 0, canManage: false },
        you: { state: path.endsWith("/lobby/join") ? "admitted" : "none", canRequest: true },
        entries: [],
        pollAfterMs: 3000,
      };
    return {};
  });
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
});

const button = (title: string) => [...node.querySelectorAll("button")].find((b) => b.textContent === title);

it("lists the device-zone calendar, answers one occurrence with its version and shares the server ICS", async () => {
  await act(async () =>
    root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="Asia/Kolkata" now={() => Date.parse("2027-03-01T00:00:00Z")} />),
  );
  expect(h.request.mock.calls[0][0]).toMatch(/^\/companies\/co\/meetings\?from=2027-03-01&to=2027-03-31&timeZone=/);
  expect(node.textContent).toContain("Weekly sync");
  expect(node.textContent).toContain("19:30 Asia/Kolkata");
  expect(node.textContent).toContain("Organizer Owner");
  expect(button("Join")).toBeUndefined();
  await act(async () => button("Going")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/meet-1/rsvp", "POST", {
    response: "accepted",
    occurrenceId: "occ-1",
    expectedVersion: 3,
  });
  h.ics.mockResolvedValue("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
  await act(async () => button("Share calendar file")!.click());
  expect(h.ics).toHaveBeenCalledWith("co", "meet-1");
  expect(h.share.mock.calls[0][0]).toBe("meeting.ics");
  expect(h.share.mock.calls[0][1]).toContain("BEGIN:VCALENDAR");
});

it("joins through the prejoin, the lobby and start inside the window and never offers join for a cancelled occurrence", async () => {
  const now = () => Date.parse("2027-03-17T13:50:00Z");
  const devices = { check: vi.fn(async () => ({ ok: true, blocking: "", audioOnly: false, warning: "" })), release: vi.fn() };
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" now={now} prejoinDevices={devices} />));
  await act(async () => button("Join")!.click());
  expect(h.request).not.toHaveBeenCalledWith("/companies/co/meetings/meet-1/start", "POST", expect.anything());
  await act(async () => button("Join meeting")!.click());
  const paths = h.request.mock.calls.map((c) => c[0]);
  expect(paths.indexOf("/companies/co/meetings/meet-1/lobby/join")).toBeLessThan(paths.indexOf("/companies/co/meetings/meet-1/start"));
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/meet-1/start", "POST", { occurrenceId: "occ-1", callKind: "video" });
  expect(devices.release).toHaveBeenCalled();
  expect(h.push).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "room-1", company: "co" } });
  h.occurrences = [occurrence({ state: "cancelled" })];
  await act(async () => root.render(<MeetingsSection from="2027-03-02" to="2027-03-31" fallbackZone="UTC" now={now} />));
  expect(button("Join")).toBeUndefined();
  expect(button("Going")).toBeUndefined();
  expect(node.textContent).toContain("Cancelled");
});

it("shows a stale-version conflict instead of overwriting", async () => {
  const { NativeApiError } = await import("./client");
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" />));
  h.request.mockImplementationOnce(async () => {
    throw new NativeApiError(409, "version_conflict", "stale");
  });
  await act(async () => button("Cancel this one")!.click());
  expect(node.querySelector('[role="alert"]')?.textContent).toMatch(/changed since you opened it/);
});

it("schedules with a retry key from the scoped draft store", async () => {
  h.request.mockImplementation(async (path: string, method?: string) => {
    if (path.includes("/meetings?")) return { timeZone: "UTC", complete: true, occurrences: [] };
    if (path === "/companies/co/conversations") return { conversations: [{ id: "room-1", title: "Design", kind: "group" }] };
    if (path === "/companies/co/conversations/room-1") return { members: [{ userId: "me" }, { userId: "bob", displayName: "Bob" }] };
    if (path === "/companies/co/meetings" && method === "POST") return { id: "meet-2", conversationId: "room-1" };
    return {};
  });
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" />));
  expect(node.textContent).toContain("No meetings in this range.");
  await act(async () => button("Schedule meeting")!.click());
  await act(async () => button("Design")!.click());
  await act(async () => button("Bob")!.click());
  const title = node.querySelector<HTMLInputElement>('input[aria-label="Title"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(title, "Planning");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Schedule")!.click());
  const create = h.request.mock.calls.find(([path, method]) => path === "/companies/co/meetings" && method === "POST");
  expect(create?.[2]).toMatchObject({ conversationId: "room-1", title: "Planning", inviteeIds: ["bob"], retryKey: "uuid-1" });
});
