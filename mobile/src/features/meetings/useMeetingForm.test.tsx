// @vitest-environment happy-dom
// U-MEET-03: every limit has a text, and the same form is sent with the same key.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMeetingDrafts, type MeetingForm } from "../../../../shared/communication/meetings";
import { NativeApiError } from "../../client";
import { useEditMeeting, useMeetingForm } from "./useMeetingForm";

const env = vi.hoisted(() => ({ request: vi.fn(), sent: vi.fn(), typed: vi.fn(), keys: 0 }));
vi.mock("../../client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: env.request } };
});
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("../../shareDocument", () => ({ shareDocument: vi.fn() }));
vi.mock("../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed(typed);
    return env.sent;
  },
}));

const meeting = {
  id: "m",
  conversationId: "room",
  organizerId: "me",
  title: "Weekly sync",
  description: "",
  kind: "one_time",
  timeZone: "UTC",
  localStart: "2032-03-18T10:30",
  durationMinutes: 30,
  reminderMinutes: 10,
  state: "scheduled",
  version: 4,
  canManage: true,
  invitees: [
    { userId: "me", role: "organizer", response: "accepted" },
    { userId: "p1", role: "attendee", response: "accepted" },
    { userId: "left", role: "attendee", response: "accepted" },
  ],
  occurrences: [],
};
const members = Array.from({ length: 101 }, (_, i) => ({ userId: `p${i}`, displayName: `Person ${i}` }));
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([, , body]) => body);

let root: Root;
let form: ReturnType<typeof useMeetingForm>;
let edit: ReturnType<typeof useEditMeeting>;
const onScheduled = vi.fn();
const onSaved = vi.fn();
function NewProbe() {
  const next = useMeetingForm({ company: "co", userId: "me", zone: "UTC", date: "2032-03-18", onScheduled });
  useLayoutEffect(() => {
    form = next;
  });
  return null;
}
function EditProbe() {
  const next = useEditMeeting({ company: "co", meetingId: "m", people: [{ id: "left", name: "Lena" }], onSaved });
  useLayoutEffect(() => {
    edit = next;
  });
  return null;
}
const render = (probe: () => null) => act(async () => root.render(createElement(probe)));
const set = (patch: Partial<MeetingForm>) => act(async () => form.set(patch));
const submit = () => act(async () => form.submit());

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  clearMeetingDrafts();
  env.keys = 0;
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (path.endsWith("/conversations"))
      return { conversations: [{ id: "room", kind: "group", title: "Design" }, { id: "two", kind: "group", title: "Finance" }] };
    if (path.includes("/conversations/")) return { members };
    return method === "PATCH" ? {} : meeting;
  });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearMeetingDrafts();
});

it("has a sentence for every limit and sends nothing", async () => {
  await render(NewProbe);
  await act(async () => form.chooseRoom("room"));
  const good: Partial<MeetingForm> = { ...form.form, title: "Planning", kind: "recurring", date: "2032-03-18", time: "10:30" };
  const limits: [Partial<MeetingForm>, string][] = [
    [{ title: " " }, "title on one line"],
    [{ title: "a".repeat(201) }, "200 UTF-8 bytes"],
    [{ description: "a".repeat(2001) }, "2000 UTF-8 bytes"],
    [{ timeZone: "Mars/Base" }, "valid time zone"],
    [{ durationMinutes: "4" }, "5 to 1440 whole minutes"],
    [{ durationMinutes: "1441" }, "5 to 1440 whole minutes"],
    [{ inviteeIds: members.map((m) => m.userId) }, "at most 100 invitees"],
    [{ time: "25:00" }, "valid date and time"],
    [{ date: "2020-03-18" }, "in the future"],
    [{ interval: "31" }, "from 1 to 30"],
    [{ count: "201" }, "from 1 to 200"],
    [{ end: "until", until: "2032-03-17" }, "on or after the first meeting"],
    [{ end: "until", until: "2035-03-18" }, "within two years"],
    [{ byDay: ["MO"] }, "one of the chosen weekdays"],
  ];
  for (const [patch, text] of limits) {
    await set({ ...good, ...patch });
    await submit();
    expect(form.problem).toContain(text);
  }
  expect(posts()).toEqual([]);
});

it("uses the same key for the same form and a new one after a change", async () => {
  await render(NewProbe);
  await act(async () => form.chooseRoom("room"));
  await set({ title: "Planning" });
  for (let i = 0; i < 2; i++) {
    env.request.mockRejectedValueOnce(new Error("Connection lost"));
    await submit();
    expect(form.problem).toBe("Connection lost");
  }
  await set({ title: "Planning 2" });
  await submit();
  expect(posts().map((body) => body.retryKey)).toEqual(["key-1", "key-1", "key-2"]);
  expect(onScheduled).toHaveBeenCalledOnce();
  expect(env.sent).toHaveBeenCalledOnce();
});

it("makes one meeting for two presses", async () => {
  await render(NewProbe);
  await act(async () => form.chooseRoom("room"));
  await set({ title: "Planning" });
  await act(async () => {
    void form.submit();
    void form.submit();
  });
  expect(posts()).toHaveLength(1);
});

it("brings the kept text back, and can throw it away", async () => {
  await render(NewProbe);
  await set({ title: "Planning" });
  expect(env.typed).toHaveBeenLastCalledWith(true);
  await act(async () => form.keep());
  await act(async () => root.render(null));
  await render(NewProbe);
  expect(form).toMatchObject({ restored: true, form: { title: "Planning" } });
  await act(async () => form.discard());
  expect(form).toMatchObject({ restored: false, form: { title: "" } });
  expect(env.typed).toHaveBeenLastCalledWith(false);
  await act(async () => form.keep());
  await act(async () => root.render(null));
  await render(NewProbe);
  expect(form.restored).toBe(false);
});

it("asks before another chat clears the chosen people, and reads the chats again after a failure", async () => {
  env.request.mockRejectedValueOnce(new Error("Offline"));
  await render(NewProbe);
  expect(form).toMatchObject({ roomError: true, rooms: null, disabled: true });
  await act(async () => form.retryRooms());
  expect([...form.labels.values()]).toEqual(["Design", "Finance"]);
  await act(async () => form.chooseRoom("room"));
  await set({ inviteeIds: ["p1"] });
  await act(async () => form.chooseRoom("two"));
  expect(form).toMatchObject({ pendingRoom: "two", disabled: true, form: { conversationId: "room" } });
  await act(async () => form.keepRoom());
  expect(form).toMatchObject({ pendingRoom: "", form: { conversationId: "room", inviteeIds: ["p1"] } });
  await act(async () => form.chooseRoom("two"));
  await act(async () => form.confirmRoom());
  expect(form.form).toMatchObject({ conversationId: "two", inviteeIds: [] });
});

it("sends only what changed, and after a conflict loads the meeting again", async () => {
  await render(EditProbe);
  expect(edit.form).toMatchObject({ title: "Weekly sync", inviteeIds: ["p1", "left"] });
  expect(edit.former.map((i) => i.userId)).toEqual(["left"]);
  expect(edit.labels.get("left")).toBe("Lena");
  expect(edit.successors.map((m) => m.userId)).toEqual(["p1"]);
  await act(async () => edit.set({ title: "Renamed" }));
  await act(async () => edit.removeInvitee("left"));
  env.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "stale"));
  await act(async () => edit.submit());
  expect(edit).toMatchObject({ busy: false, problem: { refresh: true }, form: { title: "Renamed" } });
  expect(onSaved).not.toHaveBeenCalled();

  env.request.mockResolvedValueOnce({ ...meeting, title: "Changed by Ada", version: 5 });
  await act(async () => edit.load());
  expect(edit).toMatchObject({ problem: null, form: { title: "Changed by Ada" } });
  await act(async () => edit.set({ title: "Renamed" }));
  await act(async () => edit.submit());
  expect(env.request).toHaveBeenLastCalledWith("/companies/co/meetings/m", "PATCH", {
    expectedVersion: 5,
    title: "Renamed",
  });
  expect(env.sent).toHaveBeenCalledOnce();
  expect(onSaved).toHaveBeenCalledOnce();
});

it("gives the meeting to another person only after a choice", async () => {
  await render(EditProbe);
  await act(async () => edit.transfer());
  expect(posts()).toEqual([]);
  await act(async () => edit.setTransferTo("p1"));
  await act(async () => edit.transfer());
  expect(posts()).toEqual([{ expectedVersion: 4, userId: "p1" }]);
  expect(onSaved).toHaveBeenCalledOnce();
});
