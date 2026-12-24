// @vitest-environment happy-dom
// Connect 2.0 T036 on mobile: meetings in the calendar screen.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import LiveMeetingInvites from "./LiveMeetingInvites";
import PrivateMeetingNotes, { createNoteDraft } from "./PrivateMeetingNotes";
import MeetingsSection, { CalendarMeetings, EditMeetingSheet, InviteSheet, MeetingOccurrenceScreen, ScheduleMeetingSheet, useMeetingCalendar } from "./MeetingsSection";
import { clearMeetingDrafts, emptyMeetingForm, meetingRetryKey } from "../../shared/communication/meetings";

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
const form = vi.hoisted(() => ({ typed: vi.fn(), sent: vi.fn() }));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    form.typed(typed);
    return form.sent;
  },
}));
vi.mock("./shareDocument", () => ({ shareDocument: h.share }));
vi.mock("@react-native-community/datetimepicker", () => ({ default: () => null }));
vi.mock("expo-router", () => ({ router: { push: h.push } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "uuid-1" }));
vi.mock("./CallRuntime", () => ({
  supportsNativeCalls: () => true,
  prejoinNativeCall: async () => ({ ok: true, blocking: "", audioOnly: false, warning: "" }),
  answerNativeCall: h.answer,
}));
vi.mock("./features/calls/engine/useRecordingConsent", () => ({ useRecordingConsent: () => ({ ask: h.consent, view: null, answer: () => {}, dismiss: () => {} }) }));
vi.mock("./features/calls/incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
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
  Box: ({ children, ref, focusable, accessibilityRole, accessibilityLabel }: any) =>
    createElement("div", { ref, tabIndex: focusable ? -1 : undefined, role: accessibilityRole, "aria-label": accessibilityLabel }, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", { "aria-label": accessibilityLabel, value, onChange: (e: any) => onChangeText(e.target.value) }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children, title }: any) => createElement("section", { "aria-label": title }, children),
  Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("./MobileUI", () => ({
  mobileUI: {},
  Surface: ({ children }: any) => createElement("div", {}, children),
  SectionHeading: ({ title, description }: any) => createElement("h2", {}, `${title} ${description ?? ""}`),
  StatusNotice: ({ children, action }: any) => createElement("p", { role: "alert" }, children, action),
}));
vi.mock("./copy", () => ({ copy: {} }));
// M9-T04.4: the sheet has its own tests. Here: what the old pages give it
vi.mock("./features/guests/HostLinkSheet", () => ({
  HostLinkSheet: ({ reconnecting, onInvitePeople, onRetryPeople, endAt }: any) =>
    createElement("section", { "aria-label": "Share meeting link", "data-end": endAt },
      reconnecting ? null : createElement("button", {}, "Make a link"),
      onInvitePeople ? createElement("button", { onClick: onInvitePeople }, "Invite people of this chat") : null,
      onRetryPeople ? createElement("button", { onClick: onRetryPeople }, "Retry meeting") : null),
}));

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
  clearMeetingDrafts();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.occurrences = [occurrence()];
  for (const f of [h.request, h.ics, h.share, h.push, h.select, h.setCall, h.answer, form.typed, form.sent]) f.mockReset();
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
  document.body.appendChild(node);
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
  clearMeetingDrafts();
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
const click = (name: string) => act(async () => button(name)!.click());
const field = (label: string) => node.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const posts = () => h.request.mock.calls.filter(([, method]) => method === "POST");

function Month({ selected }: { selected: string }) {
  const view = useMeetingCalendar("2032-03-01", "2032-03-31", "UTC");
  return <CalendarMeetings view={view} selectedDay={selected} />;
}

it("filters meetings on the selected viewer day and distinguishes a restored draft from the fresh date", async () => {
  h.occurrences = [
    occurrence({ viewerLocalStart: "2032-03-17T23:30", viewerLocalEnd: "2032-03-18T00:30" }),
    occurrence({ id: "other", title: "Other meeting", viewerLocalStart: "2032-03-19T09:00", viewerLocalEnd: "2032-03-19T10:00" }),
  ];
  await act(async () => root.render(<Month selected="2032-03-18" />));
  expect(node.textContent!.split("Weekly sync")).toHaveLength(2);
  expect(node.textContent).not.toContain("Other meeting");
  await act(async () => root.render(<Month selected="" />));
  expect(node.textContent!.split("Weekly sync")).toHaveLength(3);
  expect(node.textContent).toContain("Other meeting");
  await act(async () => root.render(<Month selected="2032-03-18" />));
  expect(h.request.mock.calls.filter(([path]) => path.includes("/meetings?"))).toHaveLength(1);
  meetingRetryKey("co:me", emptyMeetingForm("UTC", "2032-03-21"), () => "draft");
  await click("Schedule meeting");
  expect(node.textContent).toContain("saved meeting draft");
  expect(field("Date (YYYY-MM-DD)").value).toBe("2032-03-21");
  await click("Discard draft");
  expect(field("Date (YYYY-MM-DD)").value).toBe("2032-03-18");
});

const renderInvite = (onSaved = vi.fn()) => act(async () => root.render(
  <InviteSheet meetingId="meet-1" conversationId="room-1" onClose={vi.fn()} onSaved={onSaved} />,
));

it("waits for meeting details, retries in place, and blocks a role change", async () => {
  let reject!: (error: Error) => void;
  const detail = new Promise((_, fail) => { reject = fail; });
  h.request.mockImplementation(async (path: string) => path.endsWith("/room-1")
    ? { members: [{ userId: "peer", displayName: "Peer" }] } : detail);
  await renderInvite();
  expect(button("Peer")!.disabled).toBe(true);
  expect(button("Send invitations")!.disabled).toBe(true);
  await act(async () => reject(new Error("Offline")));
  expect(button("Peer")!.disabled).toBe(true);
  expect(document.activeElement?.textContent).toBe("Offline");
  h.request.mockResolvedValueOnce({ ...meetingDetail(), canManage: false });
  await click("Retry meeting");
  expect(node.textContent).toContain("Only the current organizer");
  expect(button("Send invitations")!.disabled).toBe(true);
  expect(h.request.mock.calls.filter(([path]) => path.endsWith("/room-1"))).toHaveLength(1);
  expect(posts()).toHaveLength(0);
});

it("keeps distinct choices across search, freezes them during send and retries once with the same ID", async () => {
  let resolve!: (result: unknown) => void;
  const detail = new Promise((done) => { resolve = done; });
  const members = [
    ...Array.from({ length: 20 }, (_, i) => ({ userId: `p${i}`, displayName: `Person ${i}` })),
    { userId: "A", displayName: "Sam" }, { userId: "B", displayName: "Sam" },
  ];
  h.request.mockImplementation(async (path: string) => path.endsWith("/room-1") ? { members } : detail);
  const saved = vi.fn();
  await renderInvite(saved);
  await act(async () => resolve(meetingDetail()));
  expect(button("More members")).toBeDefined();
  await type("Search conversation members", "Sam");
  await click("Sam · B");
  await type("Search conversation members", "Person");
  expect(node.textContent).toContain("1 selected");
  await type("Search conversation members", "Sam");
  let fail!: (error: Error) => void;
  h.request.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await act(async () => { button("Send invitations")!.click(); button("Send invitations")!.click(); });
  expect(button("Sam · A")!.disabled).toBe(true);
  expect(button("Sam · B")!.disabled).toBe(true);
  expect(posts()).toHaveLength(1);
  await act(async () => fail(new Error("Network interrupted")));
  expect(document.activeElement?.textContent).toBe("Network interrupted");
  await click("Send invitations");
  expect(saved).toHaveBeenCalledTimes(1);
  expect(posts().map(([, , body]) => body.inviteeIds)).toEqual([["B"], ["B"]]);
});

it.each([99, 100])("enforces 100 invitations starting with %i attendees, excluding host and guests", async (existing) => {
  const detail = meetingDetail();
  const attendees = Array.from({ length: existing }, (_, i) => ({ ...detail.invitees[1], userId: `guest-${i}` }));
  h.request.mockImplementation(async (path: string) => path.endsWith("/room-1")
    ? { members: [{ userId: "a", displayName: "Ada" }, { userId: "b", displayName: "Bob" }] }
    : { ...detail, invitees: [detail.invitees[0], ...attendees], capacity: 10 });
  await renderInvite();
  expect(node.textContent).toContain(`${100 - existing} of 100 invitations remaining`);
  expect(node.textContent).toContain("10 meeting seats");
  await click("Ada");
  expect(button("Bob")!.disabled).toBe(true);
  await click("Bob");
  await click("Send invitations");
  expect(posts().map(([, , body]) => body.inviteeIds)).toEqual(existing === 99 ? [["a"]] : []);
});

it("retries conversations, keeps same-room invitees, asks before changing and posts a validated local date", async () => {
  h.request.mockRejectedValueOnce(new Error("Offline")).mockImplementation(async (path: string) => {
    if (path.endsWith("/conversations")) return { conversations: [
      { id: "room-1", kind: "group", title: "Design" },
      { id: "r2", kind: "dm", peerName: "Jo", peerId: "two" },
      { id: "r3", kind: "dm", peerName: "Jo", peerId: "three" },
    ] };
    if (path.endsWith("/room-1")) return { members: [{ userId: "a", displayName: "Sam" }, { userId: "b", displayName: "Sam" }] };
    return meetingDetail();
  });
  await act(async () => root.render(<ScheduleMeetingSheet zone="UTC" date="2032-03-18" onClose={vi.fn()} onScheduled={vi.fn()} />));
  await type("Title", "Planning");
  await click("Repeats");
  await type("Time (HH:MM)", "10:30");
  await click("Retry conversations");
  await click("Design");
  await click("Sam · b");
  await click("Design");
  expect(node.textContent).toContain("1 selected");
  await click("Jo · two");
  expect(node.textContent).toContain("will clear 1 selected invitee");
  expect(button("Schedule")!.disabled).toBe(true);
  await click("Keep current conversation");
  for (const [label, value] of [["Duration (minutes)", "5"], ["Every (interval)", "2"], ["Number of meetings", "5"]]) {
    for (const invalid of ["", "-30", "1.5"]) {
      await type(label, invalid);
      await click("Schedule");
      expect(field(label).value).toBe(invalid);
      expect(posts()).toHaveLength(0);
    }
    await type(label, value);
  }
  await type("Title", "क".repeat(67));
  await click("Schedule");
  expect(node.textContent).toContain("200 UTF-8 bytes");
  expect(field("Title").value).toBe("क".repeat(67));
  await type("Title", "क".repeat(66));
  await type("Description", "क".repeat(667));
  await click("Schedule");
  expect(node.textContent).toContain("2000 UTF-8 bytes");
  expect(posts()).toHaveLength(0);
  await type("Description", "क".repeat(666));
  await click("Schedule");
  expect(posts()[0][2]).toMatchObject({
    conversationId: "room-1", inviteeIds: ["b"], timeZone: "UTC", localStart: "2032-03-18T10:30",
    durationMinutes: 5, recurrence: { interval: 2, count: 5 },
  });
});

it("distinguishes an empty room list and previews both clock transitions after changing zone", async () => {
  h.request.mockResolvedValue({ conversations: [] });
  await act(async () => root.render(<ScheduleMeetingSheet zone="UTC" date="2032-03-18" onClose={vi.fn()} onScheduled={vi.fn()} />));
  expect(node.textContent).toContain("Start a conversation");
  await type("Time zone", "America/New_York");
  await type("Date (YYYY-MM-DD)", "2027-03-14");
  await type("Time (HH:MM)", "02:30");
  expect(node.textContent).toContain("does not exist");
  expect(node.textContent).toContain("07:30 your time (UTC)");
  await type("Date (YYYY-MM-DD)", "2027-11-07");
  await type("Time (HH:MM)", "01:30");
  expect(node.textContent).toContain("happens twice");
  expect(node.textContent).toContain("05:30 your time (UTC)");
});

it("confirms a room change, waits for the new roster and drops only the old selection", async () => {
  let resolve!: (result: unknown) => void;
  const roomTwo = new Promise((done) => { resolve = done; });
  h.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/conversations")) return { conversations: [
      { id: "room-1", kind: "group", title: "Design" },
      { id: "room-2", kind: "group", title: "Finance" },
    ] };
    if (path.endsWith("/room-1")) return { members: [{ userId: "a", displayName: "Ada" }] };
    if (path.endsWith("/room-2")) return roomTwo;
    return meetingDetail();
  });
  await act(async () => root.render(<ScheduleMeetingSheet zone="UTC" date="2032-03-18" onClose={vi.fn()} onScheduled={vi.fn()} />));
  await type("Title", "Review");
  await click("Design");
  await click("Ada");
  await click("Finance");
  await click("Change conversation");
  expect(button("Schedule")!.disabled).toBe(true);
  expect(button("Ada")).toBeUndefined();
  await act(async () => resolve({ members: [{ userId: "b", displayName: "Bob" }] }));
  expect(node.textContent).toContain("0 selected");
  await click("Bob");
  await click("Schedule");
  expect(posts()[0][2]).toMatchObject({ conversationId: "room-2", title: "Review", inviteeIds: ["b"] });
});

it("flags stale meetings after a failed refresh and replaces them on retry", async () => {
  const { NativeApiError } = await import("./client");
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" now={() => Date.parse("2027-03-01T00:00:00Z")} />));
  h.request.mockResolvedValueOnce({}).mockRejectedValueOnce(new NativeApiError(503, "offline", "Offline"));
  await click("Going");
  expect(node.textContent).toContain("Previously loaded meetings may be out of date");
  expect(node.textContent).toContain("Weekly sync");
  h.occurrences = [occurrence({ title: "Rescheduled" })];
  await click("Retry meetings");
  expect(node.textContent).toContain("Rescheduled");
  expect(node.textContent).not.toContain("Previously loaded meetings");
  h.request.mockResolvedValueOnce({}).mockRejectedValueOnce(new NativeApiError(403, "forbidden", "Denied"));
  await click("Going");
  expect(node.textContent).toContain("This is not available any more.");
  expect(node.textContent).not.toContain("Rescheduled");
});

it("closes an open form about a meeting when the calendar is refused", async () => {
  const { NativeApiError } = await import("./client");
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" now={() => Date.parse("2027-03-01T00:00:00Z")} />));
  let refuse!: (error: Error) => void;
  h.request.mockResolvedValueOnce({}).mockReturnValueOnce(new Promise((_, fail) => { refuse = fail; }));
  await click("Going");
  await click("Move this one");
  expect(node.querySelector('section[aria-label="Move this meeting"]')).not.toBeNull();
  await act(async () => refuse(new NativeApiError(404, "not_found", "Not found")));
  expect(node.querySelector('section[aria-label="Move this meeting"]')).toBeNull();
  expect(node.textContent).not.toContain("Weekly sync");
  expect(node.textContent).toContain("This is not available any more.");
});

it("drops the edit form when the meeting is gone at the next read, and keeps it when the server is down", async () => {
  const { NativeApiError } = await import("./client");
  await act(async () => root.render(<EditMeetingSheet meetingId="meet-1" zone="UTC" now={() => Date.parse("2027-03-01T00:00:00Z")} onClose={vi.fn()} onSaved={vi.fn()} />));
  await flush();
  expect(form.typed).toHaveBeenLastCalledWith(false);
  await type("Title", "Renamed");
  expect(form.typed).toHaveBeenLastCalledWith(true);
  for (const [status, kept] of [[503, true], [404, false]] as const) {
    h.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "stale"));
    await click("Save");
    h.request.mockRejectedValueOnce(new NativeApiError(status, "error", "Server answer"));
    await click("Refresh");
    expect(field("Title")?.value).toBe(kept ? "Renamed" : undefined);
  }
  expect(node.textContent).toContain("This is not available any more.");
  expect(form.typed).toHaveBeenLastCalledWith(false);
  expect(form.sent).not.toHaveBeenCalled();
});

it("says when a moved meeting and chosen invitees are typed, and when they were sent", async () => {
  h.occurrences = [occurrence({ id: "occ-2" })];
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" now={() => Date.parse("2027-03-01T00:00:00Z")} />));
  await click("Move this one");
  expect(form.typed).toHaveBeenLastCalledWith(false);
  await type("Duration (minutes)", "45");
  expect(form.typed).toHaveBeenLastCalledWith(true);
  await click("Move");
  expect(form.sent).toHaveBeenCalledTimes(1);
  await click("Invite");
  await flush();
  expect(form.typed).toHaveBeenLastCalledWith(false);
  await click("Peer");
  expect(form.typed).toHaveBeenLastCalledWith(true);
  await click("Send invitations");
  expect(form.sent).toHaveBeenCalledTimes(2);
});

it("empties an opened meeting that the server refuses later", async () => {
  const { NativeApiError } = await import("./client");
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2027-03-17T13:50:00Z"));
    await act(async () => root.render(<MeetingOccurrenceScreen meetingId="meet-1" occurrenceId="occ-2" fallbackZone="UTC" />));
    expect(node.textContent).toContain("Weekly sync");
    h.request.mockRejectedValue(new NativeApiError(403, "forbidden", "Denied"));
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    expect(node.textContent).not.toContain("Weekly sync");
    expect(node.textContent).toContain("This is not available any more.");
  } finally {
    vi.useRealTimers();
  }
});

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
  for (const invalid of ["", "-30", "1.5"]) {
    await type("Duration (minutes)", invalid);
    await click("Move");
    expect(field("Duration (minutes)").value).toBe(invalid);
    expect(node.textContent).toContain("whole minutes");
    expect(h.request.mock.calls.some(([, method]) => method === "PATCH")).toBe(false);
  }
  await type("Duration (minutes)", "1440");
  await act(async () => button("Move")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/meet-1/occurrences/occ-2", "PATCH", {
    expectedVersion: 3,
    localStart: "2027-03-17T20:00",
    durationMinutes: 1440,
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

it.each([true, false])("checks organizer rights separately inside live invitations (organizer %s)", async canManage => {
  const closed = vi.fn();
  h.request.mockImplementation(async (path: string, method?: string) => {
    if (path.endsWith("/room-1")) return { members: [{ userId: "peer", displayName: "Peer" }] };
    if (method === "POST") return {};
    return { ...meetingDetail(), canManage };
  });
  const props = { company: "co", meetingId: "meet-1", occurrenceId: "occ-2", capacity: 50, title: "Sync", onClose: closed };
  await act(async () => root.render(<LiveMeetingInvites {...props} reconnecting={false} />));
  expect(button("Make a link")).toBeDefined();
  // No link may be chosen that is longer than the meeting
  expect(node.querySelector("[data-end]")?.getAttribute("data-end")).toBe("2027-03-17T14:30:00Z");
  expect(!!button("Invite people of this chat")).toBe(canManage);
  if (canManage) {
    await click("Invite people of this chat");
    await click("Peer");
    await click("Send invitations");
    expect(posts().map(([, , body]) => body.inviteeIds)).toEqual([["peer"]]);
    expect(closed).toHaveBeenCalledOnce();
  } else {
    await act(async () => root.render(<LiveMeetingInvites {...props} reconnecting />));
    expect(button("Make a link")).toBeUndefined();
    expect(posts()).toHaveLength(0);
  }
});

it("keeps private notes across panel changes, exports only on request and clears the draft on leave", async () => {
  const draft = createNoteDraft();
  const notes = <PrivateMeetingNotes draft={draft} onClose={vi.fn()} />;
  await act(async () => root.render(notes));
  await type("Your notes", "Local notes");
  await act(async () => root.render(null));
  await act(async () => root.render(notes));
  expect(field("Your notes").value).toBe("Local notes");
  expect(h.share).not.toHaveBeenCalled();
  await click("Export private notes");
  expect(h.share.mock.calls[0].slice(0,2)).toEqual(["meeting-notes.txt", "Local notes"]);
  expect(h.request).not.toHaveBeenCalled();
  draft.write("");
  expect(draft.read()).toBe("");
});

it("recovers member invitations in a live call without recreating a guest link", async () => {
  h.request.mockImplementation(async () => meetingDetail());
  const original = h.request.getMockImplementation()!;
  let offline = true;
  h.request.mockImplementation(async (path: string) => {
    if (offline && path.endsWith("/meetings/meet-1")) throw Error("Offline");
    return original(path);
  });
  await act(async () => root.render(<LiveMeetingInvites company="co" meetingId="meet-1" occurrenceId="occ-2"
    capacity={50} title="Sync" onClose={vi.fn()} reconnecting={false} />));
  expect(button("Make a link")).toBeDefined();
  expect(button("Invite people of this chat")).toBeUndefined();
  offline = false;
  await click("Retry meeting");
  expect(button("Invite people of this chat")).toBeDefined();
  expect(posts()).toEqual([]);
});

it.each([true, false])("opens the guest links only for the organizer (%s)", async (canManage) => {
  h.occurrences = [occurrence({ canManage })];
  await act(async () => root.render(<MeetingsSection from="2027-03-01" to="2027-03-31" fallbackZone="UTC" now={() => Date.parse("2027-03-01T00:00:00Z")} />));
  expect(!!button("Guests")).toBe(canManage);
  if (!canManage) return;
  await click("Guests");
  expect(button("Make a link")).toBeDefined();
});
