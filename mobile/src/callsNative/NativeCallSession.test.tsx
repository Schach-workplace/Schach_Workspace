// @vitest-environment happy-dom
// T030: the room of a call and the phone (Android Telecom) know the same. Which part may choose the route of the
// sound is checked in features/calls/sheets/useAudioRoutes.test.tsx.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const START = { owned: true, current: "earpiece", available: ["earpiece", "speaker", "bluetooth"], muted: false };
const h = vi.hoisted(() => ({
  owner: null as string | null,
  audio: undefined as undefined | ((state: unknown) => void),
  raw: {} as unknown,
  reads: 0,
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
      audioState: async () => {
        h.reads++;
        return h.raw;
      },
      setCallActive: async () => {},
      updateCall: async (...said: unknown[]) => void h.said.push(said),
    }),
    onNativeAudio: (listener: (state: unknown) => void) => {
      h.audio = listener;
      return () => {
        h.audio = undefined;
      };
    },
  };
});
vi.mock("./activeCall", async (importActual) => {
  const actual = await importActual<typeof import("./activeCall")>();
  return {
    ...actual,
    nativeCallOwnsAudio: (callId?: string) => h.owner !== null && (callId === undefined || h.owner === callId),
  };
});
vi.mock("@livekit/react-native", () => ({ useRoomContext: () => h.room, useLocalParticipant: () => ({ localParticipant: h.person }) }));

import { routeChoices } from "./activeCall";
import { NativeCallSession, useNativeAudioState } from "./NativeCallSession";

/** The routes that a page can offer, the one in use with a star. */
function Routes({ callId }: { callId: string }) {
  const choices = routeChoices(useNativeAudioState(callId));
  return createElement("p", {}, choices.map(({ route, selected }) => route + (selected ? "*" : "")).join(" "));
}

let root: Root;
let container: HTMLElement;

async function render(callId: string) {
  await act(async () => root.render(createElement(Routes, { callId })));
  await act(async () => await new Promise((r) => setTimeout(r, 5)));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.owner = null;
  h.audio = undefined;
  h.raw = START;
  h.reads = 0;
  h.person.isMicrophoneEnabled = true;
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
});

it("reads no routes of the phone when Telecom does not own this call", async () => {
  await render("call_1");
  // Another call owned by Telecom does not give its routes to this one.
  h.owner = "call_other";
  await render("call_1");
  expect(container.textContent).toBe("");
  expect(h.reads).toBe(0);
  expect(h.audio).toBeUndefined();
});

it("reads the routes of Telecom, follows a change, and stops with the page", async () => {
  h.owner = "call_1";
  await render("call_1");
  expect(container.textContent!.split(" ").sort()).toEqual(["bluetooth", "earpiece*", "speaker"]);
  await act(async () => h.audio?.({ ...START, current: "speaker", available: ["speaker", "earpiece"] }));
  expect(container.textContent!.split(" ").sort()).toEqual(["earpiece", "speaker*"]);
  await act(async () => root.render(null));
  expect(h.audio).toBeUndefined();
});

it("has no route until the phone reports its endpoints", async () => {
  h.owner = "call_1";
  h.raw = { owned: false, current: "", available: [], muted: false };
  await render("call_1");
  expect(container.textContent).toBe("");
  await act(async () => h.audio?.({ owned: true, current: "speaker", available: ["speaker", "earpiece"], muted: false }));
  expect(container.textContent!.split(" ")).toHaveLength(2);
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
