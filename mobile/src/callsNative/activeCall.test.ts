import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  log: [] as string[],
  owns: true,
  module: undefined as unknown,
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  NativeModules: {
    get SchachNativeCalls() {
      return native.module;
    },
  },
  NativeEventEmitter: class {
    addListener() {
      return { remove() {} };
    }
  },
}));

import { nativeCallMirror, resetNativeCalls } from "../../../shared/communication/nativeCallMirror";
import { beginNativeCallAudio, bindNativeCallSession, endNativeCallAudio, nativeCallOwnsAudio, routeChoices } from "./activeCall";
import { nativeCallDelivery, parseNativeAudioState, parseNativeCallAction, type NativeAudioState, type NativeCallAction } from "./bridge";

function fakeModule(capability = "android_telecom_v1") {
  return {
    capability: vi.fn(async () => capability),
    startCall: vi.fn(async (id: string, company: string, kind: string, _name: string, outgoing: boolean) => {
      native.log.push(`start:${id}:${company}:${kind}:${outgoing ? "out" : "in"}`);
      return native.owns;
    }),
    endCall: vi.fn(async (id: string, reason: string) => void native.log.push(`end:${id}:${reason}`)),
  };
}

beforeEach(() => {
  native.log = [];
  native.owns = true;
  native.module = fakeModule();
  resetNativeCalls("logout");
  endNativeCallAudio();
  native.log = [];
});

describe("Telecom ownership of the active call", () => {
  it("registers the call with Telecom and ends it once", async () => {
    expect(await beginNativeCallAudio("co_1", "call_1", "video", true)).toBe(true);
    expect(nativeCallOwnsAudio("call_1")).toBe(true);
    expect(nativeCallMirror.get("call_1")?.state).toBe("active");
    endNativeCallAudio("left");
    endNativeCallAudio("left");
    expect(native.log).toEqual(["start:call_1:co_1:video:out", "end:call_1:left"]);
    expect(nativeCallOwnsAudio()).toBe(false);
  });

  it("ends the Telecom call of the moved call only (T033)", async () => {
    const { nativeCallBridge } = await import("../callBridge");
    const bridge = nativeCallBridge(async () => ({}));
    await beginNativeCallAudio("co_1", "call_1", "audio", false);
    bridge.reportHandedOff("call_2");
    expect(nativeCallOwnsAudio("call_1")).toBe(true);
    bridge.reportHandedOff("call_1");
    bridge.reportHandedOff("call_1");
    expect(native.log).toEqual(["start:call_1:co_1:audio:in", "end:call_1:moved"]);
    expect(nativeCallOwnsAudio()).toBe(false);
  });

  it("falls back to the previous audio path when Telecom declines or the bridge is missing", async () => {
    native.owns = false;
    expect(await beginNativeCallAudio("co_1", "call_1", "audio", false)).toBe(false);
    expect(nativeCallOwnsAudio()).toBe(false);
    native.module = undefined;
    expect(await beginNativeCallAudio("co_1", "call_1", "audio", false)).toBe(false);
    native.module = { startCall: vi.fn(async () => { throw new Error("telecom"); }) };
    expect(await beginNativeCallAudio("co_1", "call_1", "audio", false)).toBe(false);
  });

  it("fix round 1 (I7): reports ownership only when Telecom registered the call", async () => {
    // The native side resolves startCall false when addCall did not register.
    native.owns = false;
    expect(await beginNativeCallAudio("co_1", "call_1", "audio", false)).toBe(false);
    expect(nativeCallOwnsAudio("call_1")).toBe(false);
    expect(nativeCallMirror.get("call_1")).toBeUndefined();
    endNativeCallAudio("left");
    expect(native.log).toEqual(["start:call_1:co_1:audio:in"]);
  });
});

describe("device capability", () => {
  it("declares the bridge only when it can ring now; omits the field without a bridge", async () => {
    expect(await nativeCallDelivery()).toBe("android_telecom_v1");
    native.module = fakeModule("");
    expect(await nativeCallDelivery()).toBe("");
    native.module = fakeModule("something_else");
    expect(await nativeCallDelivery()).toBe("");
    native.module = undefined;
    expect(await nativeCallDelivery()).toBeUndefined();
  });
});

function fakeRoom() {
  const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
  return {
    on(event: string, l: (...a: unknown[]) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(l);
    },
    off(event: string, l: (...a: unknown[]) => void) {
      listeners.get(event)?.delete(l);
    },
    emit(event: string) {
      for (const l of [...(listeners.get(event) ?? [])]) l();
    },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
}

describe("bindNativeCallSession", () => {
  it("marks the Telecom call active once, leaves on an OS hang-up and applies an OS mute", async () => {
    const room = fakeRoom();
    let actionListener: (a: NativeCallAction) => void = () => {};
    let audioListener: (s: NativeAudioState) => void = () => {};
    const active: string[] = [];
    let mic = true;
    const setMicrophone = vi.fn(async (enabled: boolean) => {
      mic = enabled;
    });
    const hangUp = vi.fn();
    const stop = bindNativeCallSession(room, "call_1", hangUp, {
      setActive: (id) => void active.push(id),
      setMicrophone,
      microphoneEnabled: () => mic,
      onAction: (l) => {
        actionListener = l;
        return () => {};
      },
      onAudio: (l) => {
        audioListener = l;
        return () => {};
      },
    });
    room.emit("connected");
    room.emit("localTrackPublished");
    expect(active).toEqual(["call_1"]);
    actionListener({ action: "hangup", callId: "other", companyId: "co_1" });
    expect(hangUp).not.toHaveBeenCalled();
    actionListener({ action: "hangup", callId: "call_1", companyId: "co_1" });
    expect(hangUp).toHaveBeenCalledTimes(1);
    audioListener({ owned: true, current: "bluetooth", available: ["bluetooth", "speaker"], muted: true });
    expect(setMicrophone).toHaveBeenCalledWith(false);
    await Promise.resolve();
    audioListener({ owned: true, current: "bluetooth", available: ["bluetooth"], muted: true });
    expect(setMicrophone).toHaveBeenCalledTimes(1);
    stop();
    expect(room.count()).toBe(0);
  });
});

describe("the locked page and the notice (U-NOTIF-14)", () => {
  it("mutes in the room, and both places show what the room says", async () => {
    const room = fakeRoom();
    let act: (a: NativeCallAction) => void = () => {};
    let mic = true;
    let others = ["Aditi Rao"];
    const reports: unknown[] = [];
    const hangUp = vi.fn();
    const stop = bindNativeCallSession(room, "call_1", hangUp, {
      setActive: () => {},
      setMicrophone: async (enabled) => void (mic = enabled),
      microphoneEnabled: () => mic,
      onAction: (l) => {
        act = l;
        return () => {};
      },
      onAudio: () => () => {},
      others: () => others,
      report: (state) => void reports.push(state),
    });
    room.emit("connected");
    expect(reports.at(-1)).toEqual({ name: "Aditi Rao", microphoneOff: false, weakNetwork: false });
    act({ action: "mute", callId: "other", companyId: "co_1" });
    expect(mic).toBe(true);
    act({ action: "mute", callId: "call_1", companyId: "co_1" });
    await vi.waitFor(() => expect(reports.at(-1)).toMatchObject({ microphoneOff: true }));
    act({ action: "unmute", callId: "call_1", companyId: "co_1" });
    await vi.waitFor(() => expect(reports.at(-1)).toMatchObject({ microphoneOff: false }));
    // Muted in the app: the locked page hears it too.
    mic = false;
    room.emit("trackMuted");
    expect(reports.at(-1)).toMatchObject({ microphoneOff: true });
    room.emit("reconnecting");
    expect(reports.at(-1)).toMatchObject({ weakNetwork: true });
    room.emit("reconnected");
    expect(reports.at(-1)).toMatchObject({ weakNetwork: false });
    // With several people there is not one name.
    others = ["Aditi Rao", "Neha Kulkarni"];
    room.emit("participantConnected");
    expect(reports.at(-1)).toMatchObject({ name: "" });
    act({ action: "hangup", callId: "call_1", companyId: "co_1" });
    expect(hangUp).toHaveBeenCalledTimes(1);
    stop();
    expect(room.count()).toBe(0);
  });
});

describe("OS audio events never un-mute the person (fix round 1, I6)", () => {
  function bind(initialMic: boolean) {
    let audio: (s: NativeAudioState) => void = () => {};
    const state = { mic: initialMic, calls: [] as boolean[] };
    bindNativeCallSession(fakeRoom(), "call_1", () => {}, {
      setActive: () => {},
      setMicrophone: async (enabled: boolean) => {
        state.calls.push(enabled);
        state.mic = enabled;
      },
      microphoneEnabled: () => state.mic,
      onAction: () => () => {},
      onAudio: (l) => {
        audio = l;
        return () => {};
      },
    });
    const os = (muted: boolean, current: NativeAudioState["current"] = "earpiece") =>
      audio({ owned: true, current, available: ["earpiece", "speaker", "bluetooth"], muted });
    return { state, os };
  }

  it("keeps an in-app mute through route changes and the first audio state", () => {
    const { state, os } = bind(false); // the person muted in the app
    os(false);
    os(false, "speaker");
    os(false, "bluetooth");
    expect(state.calls).toEqual([]);
    expect(state.mic).toBe(false);
  });

  it("follows Telecom's own mute toggle both ways", () => {
    const { state, os } = bind(true);
    os(false);
    os(true); // headset mute
    expect(state.calls).toEqual([false]);
    os(true, "speaker"); // route change while muted: nothing
    os(false); // headset unmute after Telecom muted
    expect(state.calls).toEqual([false, true]);
  });

  it("does not un-mute when Telecom un-mutes a call the person had muted themselves", () => {
    const { state, os } = bind(true);
    os(false);
    state.mic = false; // muted in the app (Telecom still unmuted)
    os(false, "speaker");
    expect(state.calls).toEqual([]);
    expect(state.mic).toBe(false);
  });
});

describe("audio routes follow the OS", () => {
  it("offers exactly the endpoints Telecom reports and marks the current one", () => {
    expect(routeChoices({ owned: true, current: "bluetooth", available: ["speaker", "bluetooth", "earpiece"], muted: false })).toEqual([
      { route: "earpiece", label: "Use earpiece", selected: false },
      { route: "speaker", label: "Use speaker", selected: false },
      { route: "bluetooth", label: "Use Bluetooth audio", selected: true },
    ]);
    // A wired headset replaces the earpiece when plugged in (the OS reports it).
    expect(routeChoices({ owned: true, current: "wired_headset", available: ["wired_headset", "speaker"], muted: false }).map((c) => c.route)).toEqual([
      "speaker",
      "wired_headset",
    ]);
    expect(routeChoices({ owned: false, current: "", available: ["speaker"], muted: false })).toEqual([]);
  });

  it("parses the native audio state defensively", () => {
    expect(parseNativeAudioState({ owned: true, current: "speaker", available: ["speaker", "speaker", "hdmi"], muted: "yes" })).toEqual({
      owned: true,
      current: "speaker",
      available: ["speaker"],
      muted: false,
    });
    expect(parseNativeAudioState(null)).toEqual({ owned: false, current: "", available: [], muted: false });
  });
});

describe("parseNativeCallAction", () => {
  it("accepts known actions with ids only", () => {
    expect(parseNativeCallAction({ action: "answer", callId: "call_1", companyId: "co_1", kind: "video", expiresAt: "60000", extra: "x" })).toEqual({
      action: "answer",
      callId: "call_1",
      companyId: "co_1",
      kind: "video",
      expiresAt: 60000,
    });
    expect(parseNativeCallAction({ action: "dial", callId: "call_1", companyId: "co_1" })).toBeNull();
    expect(parseNativeCallAction({ action: "answer", callId: "call 1", companyId: "co_1" })).toBeNull();
  });
});
