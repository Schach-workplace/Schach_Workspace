// @vitest-environment happy-dom
// T038 on mobile: prejoin through the permission seam, the member's lobby,
// and the host's lobby sheet (members and labelled guests, admit, lock).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ request: vi.fn(), prejoin: vi.fn(), answer: vi.fn(), setCall: vi.fn(), consent: vi.fn() }));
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
vi.mock("./CallRuntime", () => ({ prejoinNativeCall: h.prejoin, supportsNativeCalls: () => true, answerNativeCall: h.answer }));
vi.mock("./Workspace", () => ({ useWorkspace: () => ({ company: "co", device: "phone", session: { user: { id: "me" } }, setCall: h.setCall }) }));
vi.mock("./features/calls/engine/useRecordingConsent", () => ({ useRecordingConsent: () => ({ ask: h.consent, view: null, answer: () => {}, dismiss: () => {} }) }));
vi.mock("./features/calls/incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
vi.mock("./GluestackUI", () => ({
  Text: ({ children }: any) => createElement("span", {}, children),
  Box: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) => createElement("input", { "aria-label": accessibilityLabel, value, onChange: (event: any) => onChangeText?.(event.target.value) }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children, title, onClose, busy }: any) => createElement("section", { "aria-label": title }, createElement("button", { onClick: onClose, disabled: busy }, "Close"), children),
  Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("./MobileUI", () => ({
  StatusNotice: ({ children, action }: any) => createElement("div", { role: "alert" }, children, action),
}));
vi.mock("./copy", () => ({ copy: {} }));
vi.mock("./features/shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));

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
  h.answer.mockReset().mockResolvedValue({ call: { id: "c1" } });
  h.setCall.mockReset();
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
  expect(h.setCall).toHaveBeenCalledWith({ call: { id: "c1" } });
  expect(devices.release).toHaveBeenCalled();
});

it("a camera-off participant still starts a video room and joins with only their camera off", async () => {
  h.request.mockImplementation(async (path: string) => path.endsWith("/start") ? { callId: "c1" } : view("admitted"));
  const onJoined = vi.fn();
  await act(async () => root.render(<MeetingPrejoinSheet company="co" meetingId="m1" occurrenceId="o1" conversationId="r" title="W" onJoined={onJoined} onClose={vi.fn()} devices={okDevices()} />));
  await act(async () => button("Join without camera")!.click());
  await act(async () => button("Join now")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/start", "POST", { occurrenceId: "o1", callKind: "video" });
  expect(h.answer).toHaveBeenCalledWith("co", "phone", "c1", "video", expect.objectContaining({ audioOnly: true }), expect.any(Function), expect.any(Function), "token");
});

it("preserves an organizer's explicit audio meeting and offers no camera toggle", async () => {
  h.request.mockImplementation(async (path: string) => path.endsWith("/start") ? { callId: "c1" } : view("admitted"));
  const devices = okDevices();
  await act(async () => root.render(<MeetingPrejoinSheet company="co" meetingId="m1" occurrenceId="o1" conversationId="r" roomKind="audio" title="W" onJoined={vi.fn()} onClose={vi.fn()} devices={devices} />));
  expect(devices.check).toHaveBeenCalledWith("audio");
  expect(button("Join with camera")).toBeUndefined();
  await act(async () => button("Join muted")!.click());
  await act(async () => button("Join now")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/start", "POST", { occurrenceId: "o1", callKind: "audio" });
  expect(h.answer).toHaveBeenCalledWith("co", "phone", "c1", "audio", expect.objectContaining({ startMuted: true }), expect.any(Function), expect.any(Function), "token");
});

it("consumes one admission intent, and requires Retry after a refused start", async () => {
  let requests = 0;
  let state = "none";
  h.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/lobby/join")) { state = "waiting"; return view(state); }
    if (path.endsWith("/start")) {
      if (++requests === 1) throw new NativeApiError(409, "room_call_busy", "Busy");
      return { callId: "c1" };
    }
    return view(state);
  });
  await act(async () => root.render(<MeetingPrejoinSheet company="co" meetingId="m1" occurrenceId="o1" conversationId="r" title="W" onJoined={vi.fn()} onClose={vi.fn()} devices={okDevices()} pollMs={10} />));
  await act(async () => button("Join meeting")!.click());
  state = "admitted";
  await act(async () => new Promise((resolve) => setTimeout(resolve, 130)));
  expect(requests).toBe(1);
  expect(h.answer).not.toHaveBeenCalled();
  expect(button("Join now")!.disabled).toBe(true);
  await act(async () => button("Test again")!.click());
  await act(async () => button("Join now")!.click());
  expect(requests).toBe(2);
  expect(h.setCall).toHaveBeenCalledTimes(1);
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

it("releases devices and stops waiting when the server ends the occurrence", async () => {
  let state = "none";
  let ended = false;
  h.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/lobby/join")) state = "waiting";
    return ended ? { ...view(state), you: { state, canRequest: false, endReason: "ended" }, pollAfterMs: 0 } : view(state);
  });
  const devices = okDevices();
  await act(async () => root.render(<MeetingPrejoinSheet company="co" meetingId="m1" occurrenceId="o1" conversationId="r" title="W" onJoined={vi.fn()} onClose={vi.fn()} devices={devices} pollMs={10} />));
  await act(async () => button("Join meeting")!.click());
  ended = true;
  await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
  expect(node.textContent).toContain("This meeting has ended.");
  expect(devices.release).toHaveBeenCalled();
  expect(button("Test again")).toBeUndefined();
  expect(h.answer).not.toHaveBeenCalled();
});

it("waits for an in-flight admission request before withdrawing and closing", async () => {
  let receive: (value: unknown) => void = () => undefined;
  const pending = new Promise((resolve) => { receive = resolve; });
  h.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/lobby/join")) return pending;
    return view(path.endsWith("/lobby/leave") ? "left" : "none");
  });
  const close = vi.fn();
  await act(async () => root.render(<MeetingPrejoinSheet company="co" meetingId="m1" occurrenceId="o1" conversationId="r" title="W" onJoined={vi.fn()} onClose={close} devices={okDevices()} />));
  await act(async () => button("Join meeting")!.click());
  await act(async () => button("Close")!.click());
  expect(close).not.toHaveBeenCalled();
  await act(async () => receive(view("waiting")));
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/lobby/leave", "POST", { occurrenceId: "o1" });
  expect(close).toHaveBeenCalledTimes(1);
  expect(h.answer).not.toHaveBeenCalled();
});

it("rechecks access after a transient initial access failure and clears stale errors", async () => {
  let count = 0;
  h.request.mockImplementation(async () => {
    if (++count === 1) throw new NativeApiError(503, "unavailable", "Temporary failure");
    if (count === 2) return {};
    return view("admitted");
  });
  await act(async () => root.render(<MeetingPrejoinSheet company="co" meetingId="m1" occurrenceId="o1" conversationId="r" title="W" onJoined={vi.fn()} onClose={vi.fn()} devices={okDevices()} />));
  expect(node.textContent).toContain("Temporary failure");
  await act(async () => button("Test again")!.click());
  expect(node.textContent).toContain("The lobby response could not be read. Retry.");
  await act(async () => button("Retry lobby")!.click());
  expect(button("Join now")!.disabled).toBe(false);
  expect(node.textContent).not.toContain("The lobby response could not be read.");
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
