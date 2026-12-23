// @vitest-environment happy-dom
// Connect 2.0 T027 on mobile: schedule sheet (explicit zone, DST), the room's
// schedules (cancel, lost race) and the forward sheet (preview, refusal).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  inputs: new Map<string, (v: string) => void>(),
  calls: [] as { path: string; method: string; body?: unknown }[],
  answer: (_path: string, _method: string, _body?: unknown): unknown => ({}),
}));

const form = vi.hoisted(() => ({ typed: vi.fn(), sent: vi.fn() }));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    form.typed(typed);
    return form.sent;
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "client-1" }));
vi.mock("react-native", () => ({ Share: { share: vi.fn(async () => ({})) } }));
vi.mock("./GluestackUI", () => ({
  Box: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
  Text: ({ children, accessibilityRole }: any) => createElement("span", { role: accessibilityRole }, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) => {
    env.inputs.set(accessibilityLabel, onChangeText);
    return createElement("input", { "aria-label": accessibilityLabel, value, readOnly: true });
  },
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ title, children }: any) => createElement("section", { "aria-label": title }, children),
  Action: ({ title, accessibilityLabel, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel ?? title }, title),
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
  return {
    NativeApiError,
    client: {
      request: vi.fn(async (path: string, method = "GET", body?: unknown) => {
        env.calls.push({ path, method, body });
        return env.answer(path, method, body);
      }),
    },
  };
});

import { ForwardSheet, ScheduleSheet, ScheduledMessages, ScheduledOverviewSheet, type ScheduleValue } from "./ScheduleForward";
import { NativeApiError } from "./client";
import { LOST_ROOM_LABEL, scheduledStore, type ScheduledMessage } from "../../shared/communication/scheduling";

let root: Root | null = null;
let host: HTMLElement;

async function mount(element: ReturnType<typeof createElement>) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
}

async function type(label: string, value: string) {
  const change = env.inputs.get(label);
  if (!change) throw Error(`no input ${label}`);
  await act(async () => change(value));
}

async function press(label: string) {
  const button = [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label);
  if (!button) throw Error(`no button ${label}`);
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
}

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label);

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  env.inputs.clear();
  env.calls = [];
  env.answer = () => ({});
  scheduledStore.clear();
});

it("schedules in an explicit zone and reads the instant back", async () => {
  const submitted: ScheduleValue[] = [];
  await mount(
    createElement(ScheduleSheet, {
      preview: "Quarterly numbers",
      onClose: () => {},
      onSubmit: async (value: ScheduleValue) => {
        submitted.push(value);
      },
    }),
  );
  expect(form.typed).toHaveBeenLastCalledWith(false);
  await type("Time zone (IANA, for example Asia/Kolkata)", "America/New_York");
  await type("Date (YYYY-MM-DD)", "2027-07-15");
  await type("Time (24-hour HH:MM)", "09:00");
  expect(host.textContent).toContain("Sends");
  expect(host.textContent).toContain("America/New_York");
  expect(form.typed).toHaveBeenLastCalledWith(true);
  expect(form.sent).not.toHaveBeenCalled();
  await press("Schedule");
  expect(form.sent).toHaveBeenCalledOnce();
  expect(submitted).toHaveLength(1);
  expect(submitted[0].zone).toBe("America/New_York");
  expect(submitted[0].local).toBe("2027-07-15T09:00");
  expect(new Date(submitted[0].choice.sendAt!).toISOString()).toBe("2027-07-15T13:00:00.000Z");
});

it("refuses a skipped wall time and asks which repeated hour is meant", async () => {
  const submitted: ScheduleValue[] = [];
  await mount(
    createElement(ScheduleSheet, {
      onClose: () => {},
      onSubmit: async (value: ScheduleValue) => {
        submitted.push(value);
      },
    }),
  );
  await type("Time zone (IANA, for example Asia/Kolkata)", "America/New_York");
  await type("Date (YYYY-MM-DD)", "2027-03-14");
  await type("Time (24-hour HH:MM)", "02:30");
  expect(host.querySelector("[role=alert]")?.textContent).toBeTruthy();
  expect(button("Schedule")?.disabled).toBe(true);

  await type("Date (YYYY-MM-DD)", "2027-11-07");
  await type("Time (24-hour HH:MM)", "01:30");
  expect(button("Schedule")?.disabled).toBe(true);
  const choices = [...host.querySelectorAll("[aria-label^='This time happens twice'] button")];
  expect(choices).toHaveLength(2);
  await act(async () => (choices[1] as HTMLButtonElement).click());
  await press("Schedule");
  expect(new Date(submitted[0].choice.sendAt!).toISOString()).toBe("2027-11-07T06:30:00.000Z");
});

const pending: ScheduledMessage = {
  id: "s1",
  conversationId: "room",
  clientMessageId: "c1",
  body: "Later text",
  mentionIds: [],
  mentionAll: false,
  replyToId: "",
  sendAt: "2027-07-15T13:00:00Z",
  timeZone: "America/New_York",
  localTime: "2027-07-15T09:00",
  status: "scheduled",
  version: 3,
  createdAt: "2026-12-16T10:00:00Z",
  updatedAt: "2026-12-16T10:00:00Z",
};

it("cancels a schedule with its version and explains a lost race", async () => {
  const key = scheduledStore.key("co", "me");
  scheduledStore.set(key, [pending]);
  env.answer = (path) => {
    if (path.endsWith("/cancel")) return { scheduledMessage: { ...pending, status: "cancelled", body: "", version: 4 } };
    return { scheduledMessages: [] };
  };
  await mount(
    createElement(ScheduledMessages, {
      company: "co",
      storeKey: key,
      rows: [pending],
      conversationId: "room",
      reload: async () => {},
    }),
  );
  expect(host.textContent).toContain("Later text");
  expect(host.textContent).toContain("Scheduled for");
  await press("Cancel schedule");
  expect(env.calls[0]).toEqual({
    path: "/companies/co/connect/v2/scheduled-messages/s1/cancel",
    method: "POST",
    body: { expectedVersion: 3 },
  });
  expect(host.textContent).toContain("Scheduled message cancelled.");
  // A cancelled schedule leaves the pending list.
  expect(scheduledStore.get(key)).toHaveLength(0);

  act(() => root?.unmount());
  host.remove();
  env.answer = () => {
    throw new NativeApiError(409, "scheduled_already_sent", "Already sent");
  };
  const reload = vi.fn(async () => {});
  await mount(
    createElement(ScheduledMessages, { company: "co", storeKey: key, rows: [pending], conversationId: "room", reload }),
  );
  await press("Cancel schedule");
  expect(host.textContent).toContain("Already sent: the scheduled time came first.");
  expect(reload).toHaveBeenCalled();
});

it("shows why a schedule failed and lets the sender dismiss it", async () => {
  const key = scheduledStore.key("co", "me");
  const failed = { ...pending, status: "failed" as const, failureReason: "not_allowed" };
  scheduledStore.set(key, [failed]);
  await mount(
    createElement(ScheduledMessages, { company: "co", storeKey: key, rows: [failed], conversationId: "room", reload: async () => {} }),
  );
  expect(host.querySelector("[role=alert]")?.textContent).toBeTruthy();
  expect(button("Edit")).toBeUndefined();
  await press("Dismiss");
  expect(env.calls[0].path).toBe("/companies/co/connect/v2/scheduled-messages/s1/dismiss");
  expect(scheduledStore.get(key)).toHaveLength(0);
});

const rooms = [
  { id: "dest", name: "Finance", archived: false, postingBlocked: false },
  { id: "closed", name: "Archive", archived: true, postingBlocked: false },
] as any[];

it("previews a forward and posts it with one client ID", async () => {
  const forwarded: string[] = [];
  env.answer = (path, method) => {
    if (path.includes("/forwards/preview"))
      return { allowed: true, omittedAttachments: 1, sourceVisibility: "members", body: "Secret", format: "" };
    if (method === "POST") return { message: { id: "copy" } };
    return {};
  };
  await mount(
    createElement(ForwardSheet, {
      company: "co",
      message: { id: "m1", body: "Secret", conversationId: "src" } as any,
      sourceConversationId: "src",
      sourceTitle: "Leads",
      rooms,
      label: (room: any) => room.name,
      onClose: () => {},
      onForwarded: (room: any) => forwarded.push(room.id),
    }),
  );
  expect(button("Archive")).toBeUndefined();
  await press("Finance");
  expect(env.calls[0].path).toBe(
    "/companies/co/conversations/dest/forwards/preview?sourceConversationId=src&sourceMessageId=m1",
  );
  expect(host.textContent).toContain("1 attachment will not be forwarded.");
  expect(host.textContent).toContain("Forwarded from a private conversation");
  await press("Forward to Finance");
  expect(env.calls[1]).toEqual({
    path: "/companies/co/conversations/dest/forwards",
    method: "POST",
    body: { clientMessageId: "client-1", sourceConversationId: "src", sourceMessageId: "m1" },
  });
  expect(forwarded).toEqual(["dest"]);
});

it("explains a refused forward and does not post", async () => {
  env.answer = () => ({ allowed: false, reason: "forwarding_not_allowed", omittedAttachments: 0, sourceVisibility: "members", body: "" });
  await mount(
    createElement(ForwardSheet, {
      company: "co",
      message: { id: "m1", body: "Secret", conversationId: "src" } as any,
      sourceConversationId: "src",
      sourceTitle: "Leads",
      rooms,
      label: (room: any) => room.name,
      onClose: () => {},
      onForwarded: () => {},
    }),
  );
  await press("Finance");
  expect(host.querySelector("[role=alert]")?.textContent).toContain("does not allow forwarding");
  expect(button("Forward to Finance")?.disabled).toBe(true);
  expect(env.calls.filter((c) => c.method === "POST")).toHaveLength(0);
});

// T052 fix 1: content leaves the company only after an explicit yes.
it("marks a destination outsiders read and asks before forwarding there", async () => {
  const forwarded: string[] = [];
  const confirm = "I want people outside the company to read this message";
  env.answer = (path, method, body) => {
    if (path.includes("/forwards/preview")) return { allowed: true, omittedAttachments: 0, sourceVisibility: "members", body: "Secret" };
    // "late" was shared after the list was loaded.
    if (method === "POST" && !(body as any).confirmExternal)
      throw new NativeApiError(409, "external_confirmation_required", "Confirm that you want to share this message with them.");
    return { message: { id: "copy" } };
  };
  await mount(
    createElement(ForwardSheet, {
      company: "co",
      message: { id: "m1", body: "Secret", conversationId: "src" } as any,
      sourceConversationId: "src",
      sourceTitle: "Leads",
      rooms: [
        { id: "vendor", name: "Vendor", externalShared: true },
        { id: "late", name: "Late" },
      ] as any[],
      label: (room: any) => room.name,
      onClose: () => {},
      onForwarded: (room: any) => forwarded.push(room.id),
    }),
  );
  const posts = () => env.calls.filter((c) => c.method === "POST");
  await press("Vendor · Shared externally");
  expect(host.textContent).toContain("People outside your company can read this channel");
  expect(button("Forward to Vendor")?.disabled).toBe(true);
  await press(confirm);
  expect(button("Forward to Vendor")?.disabled).toBe(false);
  // The yes belongs to this destination only.
  await press("Late");
  expect(button(confirm)).toBeUndefined();
  await press("Forward to Late");
  expect(forwarded).toEqual([]);
  expect(button("Forward to Late")?.disabled).toBe(true);
  await press(confirm);
  await press("Forward to Late");
  expect(forwarded).toEqual(["late"]);
  expect(posts().map((c) => !!(c.body as any).confirmExternal)).toEqual([false, true]);
});

it("keeps Cancel (and no Edit) in a room where the sender cannot post", async () => {
  const key = scheduledStore.key("co", "me");
  scheduledStore.set(key, [pending]);
  env.answer = () => ({ scheduledMessage: { ...pending, status: "cancelled", body: "", version: 4 } });
  await mount(
    createElement(ScheduledMessages, { company: "co", storeKey: key, rows: [pending], conversationId: "room", reload: async () => {}, editable: false }),
  );
  expect(button("Edit")).toBeUndefined();
  await press("Cancel schedule");
  expect(env.calls[0].path).toBe("/companies/co/connect/v2/scheduled-messages/s1/cancel");
});

it("lists every room's schedules and never names a room the sender lost", async () => {
  const lost = { ...pending, id: "s2", conversationId: "secret", body: "My own words", roomAccessible: false };
  const failed = { ...pending, id: "s3", status: "failed" as const, failureReason: "not_allowed", roomAccessible: true };
  env.answer = (path) => {
    if (path.endsWith("/connect/v2/scheduled-messages")) return { scheduledMessages: [{ ...pending, roomAccessible: true }, lost, failed] };
    return { scheduledMessage: { ...lost, status: "cancelled", body: "", version: 4 } };
  };
  const opened: string[] = [];
  await mount(
    createElement(ScheduledOverviewSheet, {
      company: "co",
      userId: "me",
      rooms: [
        { id: "room", name: "Finance" },
        { id: "secret", name: "Board secrets" },
      ] as any,
      label: (room: any) => room.name,
      onOpen: (id: string) => opened.push(id),
      onClose: () => {},
    }),
  );
  expect(env.calls[0].path).toBe("/companies/co/connect/v2/scheduled-messages");
  expect(host.textContent).toContain("My own words");
  expect(host.textContent).toContain(`To ${LOST_ROOM_LABEL}`);
  expect(host.textContent).not.toContain("Board secrets");
  expect(host.textContent).toContain("To Finance");
  // Failed first, then by time; no Edit in the overview.
  expect(host.textContent!.indexOf("could no longer post")).toBeLessThan(host.textContent!.indexOf("My own words"));
  expect(button("Edit")).toBeUndefined();
  // Open conversation only where the sender can still open it.
  expect([...host.querySelectorAll("button")].filter((b) => b.textContent === "Open conversation")).toHaveLength(2);
  const cancels = [...host.querySelectorAll("button")].filter((b) => b.textContent === "Cancel schedule");
  const lostIndex = [...host.querySelectorAll("button")].indexOf(cancels[1]);
  await act(async () => (host.querySelectorAll("button")[lostIndex] as HTMLButtonElement).click());
  expect(env.calls.some((c) => c.path === "/companies/co/connect/v2/scheduled-messages/s2/cancel")).toBe(true);
  const open = [...host.querySelectorAll("button")].find((b) => b.textContent === "Open conversation")!;
  await act(async () => open.click());
  expect(opened).toEqual(["room"]);
});
