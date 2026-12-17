// @vitest-environment happy-dom
// T038 on mobile: prejoin through the permission seam, the member's lobby,
// and the host's lobby sheet (members and labelled guests, admit, lock).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ request: vi.fn(), prejoin: vi.fn() }));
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
vi.mock("./CallRuntime", () => ({ prejoinNativeCall: h.prejoin }));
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

import MeetingPrejoinSheet from "./MeetingPrejoinSheet";
import MeetingLobbySheet from "./MeetingLobbySheet";
import { NativeApiError } from "./client";
import { nativePrejoinDevices } from "./prejoinDevices";

const view = (you: string, canManage = false, locked = false) => ({
  lobby: { occurrenceId: "o1", locked, lobbyMode: "everyone", capacity: 4, seatsTaken: 1, version: 1, canManage },
  you: { state: you, canRequest: true },
  entries: [
    { id: "mlbe_1", kind: "member", userId: "u_alice", guest: false, state: "admitted", version: 2 },
    { id: "mgst_1", kind: "guest", displayName: "Sam", guest: true, state: "waiting", version: 1 },
  ],
  pollAfterMs: 3000,
});

let node: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.request.mockReset();
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
});

const button = (title: string) => [...node.querySelectorAll("button")].find((b) => b.textContent === title);
const okDevices = () => ({ check: vi.fn(async () => ({ ok: true, blocking: "", audioOnly: false, warning: "" })), release: vi.fn() });

it("waits in the lobby and starts only once admitted", async () => {
  let state = "none";
  h.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/lobby/join")) {
      state = "waiting";
      return view(state);
    }
    if (path.endsWith("/start")) {
      if (state !== "admitted") throw new Error("started before admission");
      return { callId: "c1" };
    }
    return view(state);
  });
  const onJoined = vi.fn();
  const devices = okDevices();
  await act(async () =>
    root.render(
      <MeetingPrejoinSheet company="co" meetingId="m1" occurrenceId="o1" conversationId="room-1" title="Weekly" onJoined={onJoined} onClose={vi.fn()} devices={devices} pollMs={20} />,
    ),
  );
  await act(async () => button("Join meeting")!.click());
  expect(node.textContent).toContain("You are in the lobby");
  expect(h.request.mock.calls.some((c) => String(c[0]).endsWith("/start"))).toBe(false);
  state = "admitted";
  await act(async () => new Promise((r) => setTimeout(r, 80)));
  expect(onJoined).toHaveBeenCalledWith("room-1");
  expect(devices.release).toHaveBeenCalled();
});

it("blocks without a microphone and explains a locked meeting", async () => {
  h.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/lobby/join")) throw new NativeApiError(409, "meeting_locked", "locked");
    return view("none", false, true);
  });
  const blocked = { check: vi.fn(async () => ({ ok: false, blocking: "Microphone access is off.", audioOnly: false, warning: "" })), release: vi.fn() };
  await act(async () =>
    root.render(<MeetingPrejoinSheet company="co" meetingId="m1" occurrenceId="o1" conversationId="r" title="W" onJoined={vi.fn()} onClose={vi.fn()} devices={blocked} />),
  );
  expect(node.textContent).toContain("Microphone access is off.");
  expect(button("Join meeting")!.disabled).toBe(true);
  await act(async () =>
    root.render(<MeetingPrejoinSheet company="co" meetingId="m1" occurrenceId="o1" conversationId="r" title="W" onJoined={vi.fn()} onClose={vi.fn()} devices={okDevices()} />),
  );
  await act(async () => button("Join meeting")!.click());
  expect(node.textContent).toContain("Nobody new can join");
});

it("maps the permission check: microphone blocks, camera degrades to audio", async () => {
  const mic = nativePrejoinDevices(async () => {
    throw new Error("Microphone permission is required to join a call.");
  });
  expect(await mic.check("video")).toMatchObject({ ok: false, blocking: "Microphone permission is required to join a call." });
  // The default check is T029's native prejoin, its result unchanged.
  const result = { ok: true, blocking: "", audioOnly: true, warning: "Camera access is off for Workspace." };
  h.prejoin.mockResolvedValue(result);
  expect(await nativePrejoinDevices().check("video")).toEqual(result);
  expect(h.prejoin).toHaveBeenCalledWith("video");
});

it("host lobby: members and labelled guests; admit with the version; lock", async () => {
  h.request.mockImplementation(async () => view("host", true));
  await act(async () =>
    root.render(<MeetingLobbySheet company="co" meetingId="m1" occurrenceId="o1" title="W" names={(id) => (id === "u_alice" ? "Alice" : "?")} onClose={vi.fn()} />),
  );
  expect(node.querySelector('[aria-label="Sam (guest), waiting"]')).toBeTruthy();
  expect(node.querySelector('[aria-label="Alice, admitted"]')).toBeTruthy();
  await act(async () => button("Admit")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/lobby/mgst_1/admit", "POST", { expectedVersion: 1 });
  await act(async () => button("Lock meeting")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/lobby/lock", "POST", { occurrenceId: "o1", locked: true });
});
