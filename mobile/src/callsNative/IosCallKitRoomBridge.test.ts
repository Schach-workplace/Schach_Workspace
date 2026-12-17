import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomEvent } from "livekit-client";

vi.mock("@livekit/react-native", () => ({ useRoomContext: () => ({}) }));

import { bindIosCallKitRoom } from "./IosCallKitRoomBridge";
import { setActiveIosCallKit } from "./iosCallKitState";
import type { IosCallKitCoordinator } from "./iosCallKitCoordinator";

function fakeRoom() {
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  const room = {
    localParticipant: {
      isMicrophoneEnabled: true,
      setMicrophoneEnabled: vi.fn(async (enabled: boolean) => {
        room.localParticipant.isMicrophoneEnabled = enabled;
      }),
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      let set = handlers.get(event);
      if (!set) handlers.set(event, (set = new Set()));
      set.add(listener);
    },
    off(event: string, listener: (...args: unknown[]) => void) {
      handlers.get(event)?.delete(listener);
    },
    emit(event: string) {
      for (const listener of handlers.get(event) ?? []) listener();
    },
    count: () => [...handlers.values()].reduce((n, set) => n + set.size, 0),
  };
  return room;
}

function fakeCoordinator() {
  let request: ((muted: boolean) => void) | undefined;
  return {
    request: (muted: boolean) => request?.(muted),
    onMuteRequest: vi.fn((_callId: string, listener: (muted: boolean) => void) => {
      request = listener;
      return () => (request = undefined);
    }),
    localMuteChanged: vi.fn(),
    mediaConnected: vi.fn(),
  };
}

afterEach(() => setActiveIosCallKit(undefined));

describe("IosCallKitRoomBridge (T031.03)", () => {
  it("uses livekit-client's room event names", () => {
    expect([RoomEvent.TrackSubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.LocalTrackPublished]).toEqual([
      "trackSubscribed",
      "trackMuted",
      "trackUnmuted",
      "localTrackPublished",
    ]);
  });

  it("does nothing without a CallKit coordinator (Android, web, Expo Go)", () => {
    const room = fakeRoom();
    const cleanup = bindIosCallKitRoom(room, "call_1");
    expect(room.count()).toBe(0);
    cleanup();
  });

  it("keeps CallKit's mute button and the room's microphone in step", async () => {
    const coordinator = fakeCoordinator();
    setActiveIosCallKit(coordinator as unknown as IosCallKitCoordinator);
    const room = fakeRoom();
    const cleanup = bindIosCallKitRoom(room, "call_1");
    expect(coordinator.onMuteRequest).toHaveBeenCalledWith("call_1", expect.any(Function));

    coordinator.request(true);
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(false);
    await Promise.resolve();
    room.emit(RoomEvent.TrackMuted);
    expect(coordinator.localMuteChanged).toHaveBeenLastCalledWith("call_1", true);

    room.localParticipant.isMicrophoneEnabled = true;
    room.emit(RoomEvent.TrackUnmuted);
    expect(coordinator.localMuteChanged).toHaveBeenLastCalledWith("call_1", false);

    room.emit(RoomEvent.TrackSubscribed);
    expect(coordinator.mediaConnected).toHaveBeenCalledWith("call_1");

    cleanup();
    expect(room.count()).toBe(0);
    coordinator.request(false);
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledTimes(1);
  });
});
