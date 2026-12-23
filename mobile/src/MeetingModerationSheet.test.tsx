// @vitest-environment happy-dom
// T039 on mobile: people and host controls; consent before unmute; a
// moderation frame refreshes the sheet; nobody gets an unmute for another.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ request: vi.fn(), listeners: [] as ((m: any) => void)[], released: vi.fn() }));
vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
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
  return { NativeApiError, client: { request: h.request } };
});
vi.mock("./realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      onModeration: (l: (m: any) => void) => {
        h.listeners.push(l);
        return () => (h.listeners = h.listeners.filter((x) => x !== l));
      },
    },
    release: h.released,
  }),
}));
vi.mock("./GluestackUI", () => ({
  Text: ({ children }: any) => createElement("span", {}, children),
  Box: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children, title }: any) => createElement("section", { "aria-label": title }, children),
  Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("./MobileUI", () => ({
  StatusNotice: ({ children }: any) => createElement("p", { role: "alert" }, children),
}));
vi.mock("./copy", () => ({ copy: {} }));

import MeetingModerationSheet from "./MeetingModerationSheet";

const people = [
  { kind: "member", id: "host", name: "Hana", role: "host" },
  { kind: "member", id: "ana", name: "Ana", role: "participant", audioMuted: true },
  { kind: "guest", id: "g1", name: "Sam", role: "participant", guest: true },
];
const view = (me: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  meetingId: "m1",
  occurrenceId: "o1",
  hostId: "host",
  hostAvailable: true,
  me,
  participants: people,
  ...extra,
});
const PATH = "/companies/co/meetings/m1/occurrences/o1/moderation";

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  h.request.mockReset();
  h.listeners = [];
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}
function button(name: string) {
  return [...container.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
}

function mount(userId: string, confirm = async () => true) {
  act(() =>
    root.render(createElement(MeetingModerationSheet, { company: "co", meetingId: "m1", occurrenceId: "o1", title: "Review", userId, onClose: () => {}, confirm })),
  );
}

it("gives the host controls, asks before removing, never unmutes another", async () => {
  h.request.mockImplementation(async (path: string, method?: string) => {
    expect(path).toBe(PATH);
    if (method === "POST") return { changed: true, moderation: view({ role: "host", canModerate: true, canManageRoles: true, canEndForAll: true }) };
    return view({ role: "host", canModerate: true, canManageRoles: true, canEndForAll: true });
  });
  const confirm = vi.fn(async () => false);
  mount("host", confirm);
  await flush();
  expect(container.querySelector('[aria-label="Sam, guest, "]') ?? container.querySelector('[aria-label="Sam, guest"]')).toBeTruthy();
  expect(container.querySelector('[aria-label="Hana, Host"]')).toBeTruthy();
  expect(button("Ask to unmute")).toBeTruthy();
  expect(button("Unmute")).toBeUndefined();
  expect(button("End meeting for all")).toBeTruthy();
  act(() => button("Remove from meeting")!.click());
  await flush();
  expect(confirm).toHaveBeenCalled();
  expect(h.request.mock.calls.filter((c) => c[1] === "POST")).toHaveLength(0);
  act(() => button("Ask to unmute")!.click());
  await flush();
  expect(h.request).toHaveBeenCalledWith(PATH, "POST", { action: "request_unmute", targetKind: "member", targetId: "ana" });
});

it("empties people and controls when the server refuses the next read", async () => {
  h.request.mockResolvedValueOnce(view({ role: "participant" }));
  mount("ana");
  await flush();
  expect(container.textContent).toContain("Hana");
  h.request.mockRejectedValue(Object.assign(new Error("Server answer"), { status: 404 }));
  act(() => h.listeners.forEach((l) => l({ revision: 2, action: "video_stopped", meetingId: "m1", occurrenceId: "o1", callId: "c1" })));
  await flush();
  expect(container.textContent).not.toContain("Hana");
  expect(container.textContent).toContain("This is not available any more.");
});

it("lets the muted person consent, and refreshes on a moderation frame", async () => {
  let me: Record<string, unknown> = { role: "participant", audioMuted: true, unmuteRequested: true, canUnmute: true };
  h.request.mockImplementation(async (_path: string, method?: string, body?: unknown) => {
    if (method === "POST") {
      expect(body).toEqual({ action: "unmute_self" });
      me = { role: "participant" };
    }
    return view(me);
  });
  mount("ana");
  await flush();
  expect(container.textContent).toContain("A host asks you to unmute.");
  expect(button("Mute everyone")).toBeUndefined();
  act(() => button("Unmute me")!.click());
  await flush();
  expect(button("Unmute me")).toBeUndefined();
  const reads = h.request.mock.calls.filter((c) => c[1] === undefined).length;
  act(() => h.listeners.forEach((l) => l({ revision: 2, action: "video_stopped", meetingId: "m1", occurrenceId: "o1", callId: "c1" })));
  await flush();
  expect(container.textContent).toContain("A host stopped your video.");
  expect(h.request.mock.calls.filter((c) => c[1] === undefined).length).toBeGreaterThan(reads);
  // A frame about another meeting is ignored.
  act(() => h.listeners.forEach((l) => l({ revision: 3, action: "removed", meetingId: "other", occurrenceId: "o9", callId: "" })));
  await flush();
  expect(container.textContent).not.toContain("removed you");
});
