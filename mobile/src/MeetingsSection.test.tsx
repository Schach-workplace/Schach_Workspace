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
  setCall: vi.fn(),
  answer: vi.fn(),
  consent: vi.fn(),
  occurrences: [] as unknown[],
  detail: [] as unknown[],
  meetingState: "scheduled",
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
vi.mock("./CallRuntime", () => ({
  supportsNativeCalls: () => true,
  prejoinNativeCall: async () => ({ ok: true, blocking: "", audioOnly: false, warning: "" }),
  answerNativeCall: h.answer,
}));
vi.mock("./RecordingConsent", () => ({ useRecordingConsentPrompt: () => ({ ask: h.consent, sheet: null }) }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "co",
    session: { user: { id: "me" } },
    select: h.select,
    device: "phone",
    setCall: h.setCall,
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

import MeetingsSection, { MeetingOccurrenceScreen } from "./MeetingsSection";

function meetingDetail() {
  return {
    id: "meet-1",
    conversationId: "room-1",
    organizerId: "owner",
    title: "Weekly sync",
    description: "",
    kind: "recurring",
    timeZone: "Asia/Kolkata",
    localStart: "2027-03-03T19:30",
    durationMinutes: 30,
    rrule: "FREQ=WEEKLY;INTERVAL=1;BYDAY=WE;WKST=MO;COUNT=4",
    recurrence: { frequency: "weekly", interval: 1, byDay: ["WE"], count: 4 },
    reminderMinutes: 10,
    state: h.meetingState,
    version: 4,
    sequence: 2,
    invitees: [
      { userId: "owner", role: "organizer", response: "accepted" },
      { userId: "alice", role: "attendee", response: "needs_action" },
    ],
    occurrences: h.detail,
    invited: true,
    canManage: true,
    canJoin: true,
  };
}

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
  for (const f of [h.request, h.ics, h.share, h.push, h.select, h.setCall, h.answer]) f.mockReset();
  h.answer.mockResolvedValue({ call: { id: "call-1" } });
  h.request.mockImplementation(async (path: string, method?: string) => {
    if (path.includes("/meetings?")) return { timeZone: "UTC", complete: true, occurrences: h.occurrences };
    if (path.endsWith("/start")) return { callId: "call-1", occurrenceId: "occ-1" };
    if (/\/meetings\/meet-1(\?|$)/.test(path) && !method) return meetingDetail();
    if (path === "/companies/co/conversations/room-1")
      return {
        members: [
          { userId: "owner", active: true },
          { userId: "alice", displayName: "Alice", active: true },
          { userId: "peer", displayName: "Peer", active: true },
          { userId: "gone", displayName: "Gone", active: false },
        ],
      };
    // T038: the lobby view and the join request (an invitee enters directly).
    if (path.includes("/lobby"))
      return {
        lobby: { occurrenceId: new URL(path, "https://local.test").searchParams.get("occurrenceId") ?? "occ-1", locked: false, lobbyMode: "guests", capacity: 100, seatsTaken: 0, version: 0, canManage: false },
        you: { state: path.endsWith("/lobby/join") ? "admitted" : "none", canRequest: true },
        entries: [],
        pollAfterMs: 3000,
      };
    return {};
  });
  h.meetingState = "scheduled";
  h.detail = ["2027-03-03", "2027-03-10", "2027-03-17", "2027-03-24"].map((day, i) =>
    occurrence({ id: `occ-${i}`, recurrenceLocal: `${day}T19:30`, localStart: `${day}T19:30`, startAt: `${day}T14:00:00Z`, endAt: `${day}T14:30:00Z` }),
  );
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
  expect(node.textContent).toContain("19:30–20:00");
  expect(node.textContent).not.toContain("19:30 Asia/Kolkata");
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
  expect(h.setCall).toHaveBeenCalledWith({ call: { id: "call-1" } });
  expect(h.push).not.toHaveBeenCalled();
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
  await act(async () => button("Confirm cancellation")!.click());
  expect(node.querySelector('[role="alert"]')?.textContent).toMatch(/changed since you opened it/);
});

it("schedules with a retry key from the scoped draft store", async () => {
  h.request.mockImplementation(async (path: string, method?: string) => {
    if (path.includes("/meetings?")) return { timeZone: "UTC", complete: true, occurrences: [] };
    if (path === "/companies/co/conversations") return { conversations: [{ id: "room-1", title: "Design", kind: "group" }] };
    if (path === "/companies/co/conversations/room-1") return { members: [{ userId: "me" }, { userId: "bob", displayName: "Bob" }] };
    if (path === "/companies/co/meetings" && method === "POST") return { ...meetingDetail(), id: "meet-2", conversationId: "room-1", title: "Planning" };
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

async function type(label: string, value: string) {
  const input = node.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const flush = () => act(async () => {});

it("lists a meeting over midnight on both device days", async () => {
  h.occurrences = [occurrence({ viewerLocalStart: "2027-03-16T23:30", viewerLocalEnd: "2027-03-17T00:30" })];
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" />));
  expect(node.textContent).toContain("2027-03-16");
  expect(node.textContent).toContain("2027-03-17");
  expect(node.textContent!.split("Weekly sync").length - 1).toBe(2);
});

it("edits a running series for this and following meetings, sending only the changed rule", async () => {
  const now = () => Date.parse("2027-03-12T00:00:00Z");
  h.occurrences = [occurrence({ id: "occ-2" })];
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" now={now} />));
  await act(async () => button("Edit series")!.click());
  await flush();
  expect(node.textContent).toContain(
    "Changes to the time or repeat apply to this and following meetings from 2027-03-17. Earlier meetings stay as they were.",
  );
  expect(node.querySelector<HTMLInputElement>('input[aria-label="Date (YYYY-MM-DD)"]')!.value).toBe("2027-03-17");
  await act(async () => button("FR")!.click());
  await act(async () => button("Save")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/meet-1", "PATCH", {
    expectedVersion: 4,
    recurrence: { frequency: "weekly", interval: 1, byDay: ["WE", "FR"], count: 4 },
  });
  expect(node.querySelector('section[aria-label="Edit series"]')).toBeNull();
});

it("offers Refresh when the meeting changed meanwhile, and refresh re-reads it", async () => {
  const { NativeApiError } = await import("./client");
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" now={() => Date.parse("2027-03-01T00:00:00Z")} />));
  await act(async () => button("Edit series")!.click());
  await flush();
  await type("Title", "Renamed");
  h.request.mockImplementationOnce(async () => {
    throw new NativeApiError(409, "meeting_superseded", "superseded");
  });
  await act(async () => button("Save")!.click());
  expect(node.querySelector('[role="alert"]')?.textContent).toMatch(/Refresh to open the current series/);
  const reads = () => h.request.mock.calls.filter(([path, method]) => path === "/companies/co/meetings/meet-1" && !method).length;
  const before = reads();
  await act(async () => button("Refresh")!.click());
  await flush();
  expect(reads()).toBe(before + 1);
});

it("moves one occurrence in its own zone and invites people through /invite", async () => {
  h.occurrences = [occurrence({ id: "occ-2" })];
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" now={() => Date.parse("2027-03-01T00:00:00Z")} />));
  await act(async () => button("Move this one")!.click());
  expect(node.textContent).toContain("Only this meeting moves. Time in Asia/Kolkata.");
  await type("Time (HH:MM)", "20:00");
  await act(async () => button("Move")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/meet-1/occurrences/occ-2", "PATCH", {
    expectedVersion: 3,
    localStart: "2027-03-17T20:00",
  });
  await act(async () => button("Invite")!.click());
  await flush();
  // Already invited (owner, alice) and inactive members are not offered.
  expect(button("Alice")).toBeUndefined();
  expect(button("Gone")).toBeUndefined();
  await act(async () => button("Peer")!.click());
  await act(async () => button("Send invitations")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/meet-1/invite", "POST", { expectedVersion: 4, inviteeIds: ["peer"] });
});

it("manages one occurrence kept by a series a split ended, but not the series", async () => {
  h.occurrences = [occurrence({ id: "occ-k", version: 5, overridden: true, canManage: false, canManageOccurrence: true })];
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" now={() => Date.parse("2027-03-01T00:00:00Z")} />));
  for (const title of ["Edit series", "Invite", "Cancel series"]) expect(button(title)).toBeUndefined();
  expect(button("Move this one")).toBeDefined();
  await act(async () => button("Cancel this one")!.click());
  await act(async () => button("Confirm cancellation")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/meet-1/cancel", "POST", { occurrenceId: "occ-k", expectedVersion: 5 });
});

it("an opened reminder shows its occurrence with Join, and says so when it was cancelled", async () => {
  const now = () => Date.parse("2027-03-17T13:50:00Z");
  await act(async () => root.render(<MeetingOccurrenceScreen meetingId="meet-1" occurrenceId="occ-2" fallbackZone="UTC" now={now} />));
  await flush();
  expect(h.request.mock.calls[0][0]).toMatch(/^\/companies\/co\/meetings\/meet-1\?timeZone=/);
  await act(async () => button("Join")!.click());
  await act(async () => button("Join meeting")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/meet-1/start", "POST", { occurrenceId: "occ-2", callKind: "video" });
  expect(h.setCall).toHaveBeenCalledWith({ call: { id: "call-1" } });
  expect(h.push).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  root = createRoot(node);
  h.meetingState = "cancelled";
  await act(async () => root.render(<MeetingOccurrenceScreen meetingId="meet-1" occurrenceId="occ-2" fallbackZone="UTC" now={now} />));
  await flush();
  expect(node.textContent).toContain("This meeting was cancelled or moved.");
  expect(button("Join")).toBeUndefined();
});

it("refreshes an open reminder as it crosses the join window and later ends", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2027-03-17T13:44:59Z"));
    await act(async () => root.render(<MeetingOccurrenceScreen meetingId="meet-1" occurrenceId="occ-2" fallbackZone="UTC" />));
    expect(button("Join")).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(button("Join")).toBeDefined();
    h.detail = h.detail.map((item) => (item as { id: string }).id === "occ-2" ? { ...(item as object), endedAt: "2027-03-17T13:45:00Z" } : item);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(button("Join")).toBeUndefined();
    expect(node.textContent).toContain("This meeting has ended.");
  } finally {
    vi.useRealTimers();
  }
});
