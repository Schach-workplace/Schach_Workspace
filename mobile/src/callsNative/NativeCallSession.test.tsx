// @vitest-environment happy-dom
// Batch 2 integration (T030 x T032): exactly one owner of the audio route.
// While Android Telecom owns the call's audio, the T032 AudioSession route
// controls are never mounted (their effects would call selectAudioOutput and
// fight Telecom); otherwise they render unchanged.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  owner: null as string | null,
  audio: undefined as undefined | ((state: unknown) => void),
  raw: { owned: true, current: "earpiece", available: ["earpiece", "speaker", "bluetooth"], muted: false } as unknown,
  fallbackMounts: 0,
  routes: [] as string[],
  said: [] as unknown[][],
  room: {
    remoteParticipants: new Map([["a", { name: "Aditi Rao" }]]),
    listeners: new Map<string, Set<() => void>>(),
    on(event: string, listener: () => void) {
      this.listeners.set(event, (this.listeners.get(event) ?? new Set()).add(listener));
    },
    off(event: string, listener: () => void) {
      this.listeners.get(event)?.delete(listener);
    },
  },
  person: { isMicrophoneEnabled: true, setMicrophoneEnabled: async () => {} },
}));

vi.mock("./bridge", async (importActual) => {
  const actual = await importActual<typeof import("./bridge")>();
  return {
    ...actual,
    nativeCalls: () => ({
      audioState: async () => h.raw,
      setCallActive: async () => {},
      updateCall: async (...said: unknown[]) => void h.said.push(said),
    }),
    onNativeAudio: (listener: (state: unknown) => void) => {
      h.audio = listener;
      return () => {};
    },
  };
});
vi.mock("./activeCall", async (importActual) => {
  const actual = await importActual<typeof import("./activeCall")>();
  return {
    ...actual,
    nativeCallOwnsAudio: (callId?: string) => h.owner !== null && (callId === undefined || h.owner === callId),
    requestNativeRoute: async (route: string) => void h.routes.push(route),
  };
});
vi.mock("@livekit/react-native", () => ({ useRoomContext: () => h.room, useLocalParticipant: () => ({ localParticipant: h.person }) }));
vi.mock("../ConnectPresentation", () => ({
  CallIconButton: ({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) =>
    createElement("button", { "aria-label": label, "data-testid": testID, onClick: onPress }, label),
}));

import { NativeCallSession, TelecomAudioRoutes } from "./NativeCallSession";

function Fallback() {
  useEffect(() => {
    h.fallbackMounts++;
  }, []);
  return createElement("span", {}, "session routes");
}

let root: Root;
let container: HTMLElement;

async function render(props: { callId: string; visible?: boolean }) {
  await act(async () => root.render(createElement(TelecomAudioRoutes, { ...props, fallback: createElement(Fallback) })));
  await act(async () => await new Promise((r) => setTimeout(r, 5)));
}

beforeEach(() => {
  h.owner = null;
  h.fallbackMounts = 0;
  h.routes = [];
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
});

it("renders the AudioSession route controls when Telecom does not own the call", async () => {
  await render({ callId: "call_1" });
  expect(container.textContent).toBe("session routes");
  expect(h.fallbackMounts).toBe(1);
  // Another call owned by Telecom does not take this call's routes.
  h.owner = "call_other";
  await render({ callId: "call_1" });
  expect(container.textContent).toBe("session routes");
});

it("shows Telecom's endpoints and never mounts the AudioSession controls while Telecom owns the call", async () => {
  h.owner = "call_1";
  await render({ callId: "call_1" });
  expect(h.fallbackMounts).toBe(0);
  const labels = [...container.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
  expect(labels).toContain("Use earpiece (in use)");
  expect(labels.length).toBe(3);
  await act(async () => (container.querySelector('[data-testid="call-route-speaker"]') as HTMLElement).click());
  expect(h.routes).toEqual(["speaker"]);
  // Hidden in the background; Telecom keeps following headsets itself.
  await render({ callId: "call_1", visible: false });
  expect(container.querySelectorAll("button").length).toBe(0);
  expect(h.fallbackMounts).toBe(0);
});

it("U-NOTIF-14: says the name and the microphone of the room to the locked page, and stops with the call", async () => {
  h.owner = "call_1";
  h.said = [];
  const hangUp = () => {};
  await act(async () => root.render(createElement(NativeCallSession, { callId: "call_1", onHangUp: hangUp })));
  const emit = (event: string) => h.room.listeners.get(event)?.forEach((listener) => listener());
  emit("connected");
  h.person.isMicrophoneEnabled = false;
  emit("trackMuted");
  expect(h.said).toEqual([["call_1", "Aditi Rao", false, false], ["call_1", "Aditi Rao", true, false]]);
  await act(async () => root.render(null));
  expect([...h.room.listeners.values()].every((set) => set.size === 0)).toBe(true);
});

it("shows nothing (not the AudioSession controls) until the OS reports its endpoints", async () => {
  h.owner = "call_1";
  h.raw = { owned: false, current: "", available: [], muted: false };
  await render({ callId: "call_1" });
  expect(container.textContent).toBe("");
  expect(h.fallbackMounts).toBe(0);
  await act(async () => h.audio?.({ owned: true, current: "speaker", available: ["speaker", "earpiece"], muted: false }));
  expect(container.querySelectorAll("button").length).toBe(2);
});
