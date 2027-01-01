// Shared by the web and native suites (T029): the same media supervision
// runs on both clients against a LiveKit room.
export function registerCallMediaSessionCases(
  it: any,
  expect: any,
  implementation: typeof import("./callMediaSession"),
  media: typeof import("./callMedia"),
  lifecycle: typeof import("./callLifecycle"),
) {
  const { startCallMedia, mountCallMedia, CALL_ROOM_EVENTS, CALL_LINK_LOST_MS } = implementation;

  function fakeRoom() {
    const listeners = new Map<string, Set<(...args: any[]) => void>>();
    const stats = { audioSamples: 0, framesDecoded: 0, bytesIn: 0 };
    const statsReport = async () =>
      new Map<string, object>([
        ["T", { id: "T", type: "transport", selectedCandidatePairId: "CP" }],
        ["CP", { id: "CP", type: "candidate-pair", localCandidateId: "L", currentRoundTripTime: 0.05 }],
        ["L", { id: "L", type: "local-candidate", candidateType: "srflx", protocol: "udp", address: "198.51.100.3" }],
        ["IA", { id: "IA", type: "inbound-rtp", kind: "audio", totalSamplesReceived: stats.audioSamples, packetsReceived: 10, bytesReceived: stats.bytesIn }],
        ["IV", { id: "IV", type: "inbound-rtp", kind: "video", framesDecoded: stats.framesDecoded }],
      ]);
    const polls = { audio: 0, video: 0 };
    const video = {
      kind: "video",
      source: "camera",
      track: { getRTCStatsReport: () => (polls.video++, statsReport()) },
      enabled: [] as boolean[],
      quality: [] as number[],
    };
    const remoteVideo = {
      ...video,
      setEnabled: (v: boolean) => video.enabled.push(v),
      setVideoQuality: (q: number) => video.quality.push(q),
    };
    const remoteAudio = { kind: "audio", source: "microphone", track: { getRTCStatsReport: () => (polls.audio++, statsReport()) } };
    // failures: how many camera starts fail before one succeeds.
    const camera = { calls: [] as boolean[], failures: 0 };
    const local = {
      trackPublications: new Map<string, object>(),
      setCameraEnabled: async (on: boolean) => {
        camera.calls.push(on);
        if (camera.failures > 0) {
          camera.failures--;
          throw new Error("camera busy");
        }
      },
    };
    // The peer connections: one that sends, one that receives.
    const link = { publisher: "connected", subscriber: "connected" };
    const room = {
      state: "disconnected",
      engine: {
        pcManager: {
          publisher: { getConnectionState: () => link.publisher },
          subscriber: { getConnectionState: () => link.subscriber },
        },
      } as { pcManager?: object },
      localParticipant: local,
      remoteParticipants: new Map([["alice", { trackPublications: new Map<string, object>([["a", remoteAudio], ["v", remoteVideo]]) }]]),
      on(event: string, fn: (...args: any[]) => void) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
        return room;
      },
      off(event: string, fn: (...args: any[]) => void) {
        listeners.get(event)?.delete(fn);
        return room;
      },
      emit(event: string, ...args: any[]) {
        for (const fn of [...(listeners.get(event) ?? [])]) fn(...args);
      },
      count: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
    };
    return { room, link, stats, video, camera, local, polls, remoteAudio, remoteVideo };
  }

  function setup(kind: string, extra: object = {}, prepare?: (fake: ReturnType<typeof fakeRoom>) => void) {
    const fake = fakeRoom();
    prepare?.(fake);
    let clock = 0;
    const sent: any[] = [];
    const states: any[] = [];
    const reporter = lifecycle.createCallReporter({ deviceId: "d", reservationId: "r" }, async (body) => {
      sent.push(body);
    });
    const session = startCallMedia(fake.room, {
      kind,
      audioOnly: false,
      rtc: media.parseCallRtc(undefined),
      reporter,
      onState: (s) => states.push(s),
      now: () => clock,
      every: () => () => {},
      ...extra,
    });
    return {
      ...fake,
      session,
      sent,
      states,
      last: () => states[states.length - 1],
      advance: (ms: number) => {
        clock += ms;
      },
      flush: () => new Promise((r) => setTimeout(r, 0)),
    };
  }

  it("publishes the camera after the microphone in a video call (audio first)", async () => {
    const t = setup("video");
    await t.session.tick();
    expect(t.camera.calls).toEqual([]);
    t.room.emit(CALL_ROOM_EVENTS.LocalTrackPublished, { source: "microphone" });
    await t.session.tick();
    await t.session.tick();
    expect(t.camera.calls).toEqual([true]);
    t.session.stop();
  });

  it("counts the camera fallback wait from the signal connection, not from mount", async () => {
    const t = setup("video");
    // Slow signaling: the wait has not started yet.
    t.advance(media.AUDIO_FIRST_CAMERA_DELAY_MS * 2);
    await t.session.tick();
    expect(t.camera.calls).toEqual([]);
    t.room.emit(CALL_ROOM_EVENTS.SignalConnected);
    t.advance(media.AUDIO_FIRST_CAMERA_DELAY_MS - 1);
    await t.session.tick();
    expect(t.camera.calls).toEqual([]);
    t.advance(1);
    await t.session.tick();
    expect(t.camera.calls).toEqual([true]);
    t.session.stop();
  });

  it("retries a camera that cannot start once, then explains; never in an audio call", async () => {
    const t = setup("video");
    t.camera.failures = 2;
    t.room.emit(CALL_ROOM_EVENTS.SignalConnected);
    t.room.emit(CALL_ROOM_EVENTS.LocalTrackPublished, { source: "microphone" });
    await t.session.tick();
    await t.flush();
    expect(t.camera.calls).toEqual([true]);
    expect(t.states.some((s) => s.notice)).toBe(false);
    await t.session.tick();
    expect(t.camera.calls).toEqual([true]);
    t.advance(implementation.CALL_CAMERA_RETRY_MS);
    await t.session.tick();
    await t.flush();
    expect(t.camera.calls).toEqual([true, true]);
    expect(t.last().notice).toMatch(/camera could not start/);
    t.advance(implementation.CALL_CAMERA_RETRY_MS * 2);
    await t.session.tick();
    expect(t.camera.calls).toEqual([true, true]);
    // A camera that starts on the retry needs no notice.
    const retried = setup("video");
    retried.camera.failures = 1;
    retried.room.emit(CALL_ROOM_EVENTS.SignalConnected);
    retried.room.emit(CALL_ROOM_EVENTS.LocalTrackPublished, { source: "microphone" });
    await retried.session.tick();
    await retried.flush();
    retried.advance(implementation.CALL_CAMERA_RETRY_MS);
    await retried.session.tick();
    await retried.flush();
    expect(retried.camera.calls).toEqual([true, true]);
    expect(retried.states.some((s) => s.notice)).toBe(false);
    const audio = setup("audio");
    audio.room.emit(CALL_ROOM_EVENTS.LocalTrackPublished, { source: "microphone" });
    await audio.session.tick();
    expect(audio.camera.calls).toEqual([]);
    const audioOnly = setup("video", { audioOnly: true });
    audioOnly.room.emit(CALL_ROOM_EVENTS.LocalTrackPublished, { source: "microphone" });
    await audioOnly.session.tick();
    expect(audioOnly.camera.calls).toEqual([]);
  });

  it("reports decoded first frames once and a join sample with join timings, then interval samples", async () => {
    const t = setup("video");
    t.advance(300);
    t.room.emit(CALL_ROOM_EVENTS.SignalConnected);
    t.advance(200);
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    t.room.emit(CALL_ROOM_EVENTS.LocalTrackPublished, { source: "microphone" });
    expect(t.last()).toMatchObject({ connected: true, remoteMedia: false, failure: "" });
    await t.session.tick();
    expect(t.sent.map((b) => b.event)).toEqual([]);
    // Decode is polled every second early on: "decoded by t", 1 s resolution.
    t.advance(1000);
    t.stats.audioSamples = 4800;
    await t.session.tick();
    await t.flush();
    expect(t.sent.map((b) => b.event)).toEqual(["first_audio_decoded"]);
    expect(t.last().remoteMedia).toBe(true);
    const audioPolls = t.polls.audio;
    const videoPolls = t.polls.video;
    t.advance(1000);
    t.stats.framesDecoded = 3;
    t.stats.bytesIn = 1000;
    await t.session.tick();
    await t.flush();
    expect(t.sent.map((b) => b.event)).toEqual(["first_audio_decoded", "first_video_decoded"]);
    // Audio was already decoded: only the video track was polled.
    expect(t.polls.audio).toBe(audioPolls);
    expect(t.polls.video).toBe(videoPolls + 1);
    // Both decoded: the join sample follows with every track's stats.
    await t.session.tick();
    await t.flush();
    expect(t.sent.map((b) => b.event)).toEqual(["first_audio_decoded", "first_video_decoded", "stats"]);
    expect(t.polls.audio).toBe(audioPolls + 1);
    const join = t.sent[2].stats;
    expect(join).toMatchObject({ kind: "join", candidateType: "srflx", protocol: "udp", rttMs: 50, signalingMs: 300, mediaActiveMs: 500, firstAudioMs: 1500, firstVideoMs: 2500 });
    expect(JSON.stringify(join)).not.toContain("198.51.100");
    // Nothing more until the interval; then an interval sample with bitrate.
    await t.session.tick();
    expect(t.sent).toHaveLength(3);
    t.advance(media.CALL_STATS_INTERVAL_MS);
    t.stats.bytesIn = 1000 + 30_000;
    await t.session.tick();
    await t.flush();
    expect(t.sent).toHaveLength(4);
    expect(t.sent[3].stats).toMatchObject({ kind: "interval", inKbps: 16 });
    expect(t.sent[3].stats.signalingMs).toBeUndefined();
    t.session.stop();
    expect(t.room.count()).toBe(0);
  });

  it("polls decode every second for the first 15 s, then backs off", async () => {
    const t = setup("video");
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    const polledAt: number[] = [];
    for (let s = 0; s <= 30; s++) {
      const before = t.polls.video;
      await t.session.tick();
      await t.flush();
      if (t.polls.video > before) polledAt.push(s);
      t.advance(1000);
    }
    // Every second up to 14 s, then 2 s and 4 s gaps; 20 s is the join sample.
    expect(polledAt).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 20, 21, 25, 29]);
    t.session.stop();
  });

  it("reports a frame decoded at 3.1 s as decoded by 4 s (L029-COMPAT, E014)", async () => {
    const t = setup("video");
    t.room.emit(CALL_ROOM_EVENTS.SignalConnected);
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    for (let s = 0; s <= 6; s++) {
      if (s === 4) {
        // Decoded at 3.1 s, between the 3 s and 4 s polls.
        t.stats.audioSamples = 4800;
        t.stats.framesDecoded = 2;
      }
      await t.session.tick();
      await t.flush();
      t.advance(1000);
    }
    expect(t.sent.map((b) => b.event).slice(0, 2)).toEqual(["first_audio_decoded", "first_video_decoded"]);
    const join = t.sent.find((b) => b.event === "stats").stats;
    expect(join).toMatchObject({ firstAudioMs: 4000, firstVideoMs: 4000 });
    // Once both kinds are decoded no decode-only poll runs.
    const polls = t.polls.video;
    t.advance(10_000);
    await t.session.tick();
    expect(t.polls.video).toBe(polls);
  });

  it("picks up a room that is already connected when it mounts again", async () => {
    const t = setup("video", {}, (fake) => {
      fake.room.state = "connected";
      fake.local.trackPublications.set("m", { kind: "audio", source: "microphone" });
      Object.assign(fake.remoteAudio, { isSubscribed: true });
    });
    expect(t.last()).toMatchObject({ connected: true, remoteMedia: true, reconnecting: false, failure: "" });
    // The microphone is already up: the camera follows at once.
    await t.session.tick();
    expect(t.camera.calls).toEqual([true]);
    t.advance(60_000);
    await t.session.tick();
    await t.flush();
    expect(t.states.some((s) => s.failure)).toBe(false);
    const again = setup("video", {}, (fake) => {
      fake.room.state = "reconnecting";
      fake.local.trackPublications.set("m", { kind: "audio", source: "microphone" });
      fake.local.trackPublications.set("c", { kind: "video", source: "camera" });
    });
    expect(again.last()).toMatchObject({ connected: true, reconnecting: true, remoteMedia: false });
    await again.session.tick();
    // The camera is already published: not asked again.
    expect(again.camera.calls).toEqual([]);
  });

  it("no longer says reconnecting when a new connection of the same room is up", () => {
    const t = setup("video");
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    t.room.emit(CALL_ROOM_EVENTS.Reconnecting);
    expect(t.last()).toMatchObject({ reconnecting: true });
    // LiveKit gave up, and the call joined again with a new grant: there is no "reconnected"
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    expect(t.last()).toMatchObject({ connected: true, reconnecting: false });
  });

  // LiveKit says "reconnecting" only after its first attempt failed, half a minute
  // after the network went: until then the call looked fine and nobody heard anything.
  for (const side of ["publisher", "subscriber"] as const) {
    it(`says reconnecting when the ${side} link is lost, before LiveKit does`, async () => {
      const t = setup("audio");
      t.room.emit(CALL_ROOM_EVENTS.Connected);
      await t.session.tick();
      t.link[side] = "disconnected";
      await t.session.tick();
      expect(t.last().reconnecting).toBe(false);
      t.advance(CALL_LINK_LOST_MS);
      await t.session.tick();
      expect(t.last()).toMatchObject({ connected: true, reconnecting: true, failure: "" });
      // The new attempt is not a connection yet.
      for (const state of ["failed", "connecting"]) {
        t.link[side] = state;
        t.advance(1_000);
        await t.session.tick();
        expect(t.last().reconnecting).toBe(true);
      }
      t.link[side] = "connected";
      await t.session.tick();
      expect(t.last().reconnecting).toBe(false);
      t.session.stop();
    });
  }

  it("says nothing about a gap in the link that heals at once", async () => {
    const t = setup("audio");
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    t.link.subscriber = "disconnected";
    await t.session.tick();
    t.advance(CALL_LINK_LOST_MS - 1);
    t.link.subscriber = "connected";
    await t.session.tick();
    // A later gap starts its own wait.
    t.advance(CALL_LINK_LOST_MS);
    t.link.subscriber = "disconnected";
    await t.session.tick();
    expect(t.states.some((s) => s.reconnecting)).toBe(false);
    t.session.stop();
  });

  it("keeps saying reconnecting while LiveKit builds new connections", async () => {
    const t = setup("audio");
    const { pcManager } = t.room.engine;
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    t.link.publisher = "failed";
    await t.session.tick();
    t.advance(CALL_LINK_LOST_MS);
    await t.session.tick();
    t.room.engine.pcManager = undefined;
    await t.session.tick();
    expect(t.last().reconnecting).toBe(true);
    t.room.engine.pcManager = pcManager;
    t.link.publisher = "new";
    t.link.subscriber = "new";
    await t.session.tick();
    expect(t.last().reconnecting).toBe(true);
    // Back: LiveKit's own word counts at once.
    t.link.publisher = "connected";
    t.link.subscriber = "connected";
    t.room.emit(CALL_ROOM_EVENTS.Reconnected);
    expect(t.last().reconnecting).toBe(false);
    t.session.stop();
  });

  it("does not take LiveKit's reconnecting back while the link looks fine", async () => {
    const t = setup("audio");
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    t.room.emit(CALL_ROOM_EVENTS.Reconnecting);
    t.advance(CALL_LINK_LOST_MS);
    await t.session.tick();
    expect(t.last().reconnecting).toBe(true);
    t.session.stop();
  });

  it("takes a link that sends nothing yet as a good one, and a join as no lost link", async () => {
    const listener = setup("audio");
    listener.link.publisher = "new";
    listener.room.emit(CALL_ROOM_EVENTS.Connected);
    await listener.session.tick();
    listener.advance(CALL_LINK_LOST_MS);
    await listener.session.tick();
    const joining = setup("audio");
    joining.link.subscriber = "disconnected";
    await joining.session.tick();
    joining.advance(CALL_LINK_LOST_MS);
    await joining.session.tick();
    for (const t of [listener, joining]) {
      expect(t.states.some((s) => s.reconnecting)).toBe(false);
      t.session.stop();
    }
  });

  it("mounts a session for a monitor and releases it on cleanup", () => {
    const fake = fakeRoom();
    const control: { current?: any } = {};
    const states: any[] = [];
    const cleanup = mountCallMedia(fake.room, {
      kind: "audio",
      audioOnly: false,
      rtc: media.parseCallRtc(undefined),
      onState: (s) => states.push(s),
      control,
    });
    expect(control.current).toBeDefined();
    expect(fake.room.count()).toBeGreaterThan(0);
    fake.room.emit(CALL_ROOM_EVENTS.Connected);
    expect(states.at(-1)?.connected).toBe(true);
    cleanup();
    expect(control.current).toBeUndefined();
    expect(fake.room.count()).toBe(0);
  });

  it("sends a join sample after a while even when no remote media is decoded", async () => {
    const t = setup("audio");
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    t.advance(20_000);
    await t.session.tick();
    await t.flush();
    expect(t.sent.map((b) => b.event)).toEqual(["stats"]);
    expect(t.sent[0].stats.kind).toBe("join");
  });

  it("caps remote video on a weak link and keeps audio", async () => {
    const t = setup("video");
    t.room.emit(CALL_ROOM_EVENTS.ConnectionQualityChanged, "poor", t.local);
    expect(t.video.quality).toEqual([0]);
    expect(t.last().notice).toMatch(/reduced/);
    t.room.emit(CALL_ROOM_EVENTS.ConnectionQualityChanged, "lost", t.local);
    expect(t.video.enabled.at(-1)).toBe(false);
    expect(t.last().notice).toMatch(/keep the audio/);
    // Another participant's quality does not change this device's subscriptions.
    t.room.emit(CALL_ROOM_EVENTS.ConnectionQualityChanged, "excellent", { identity: "alice" });
    expect(t.video.enabled.at(-1)).toBe(false);
    t.room.emit(CALL_ROOM_EVENTS.ConnectionQualityChanged, "excellent", t.local);
    expect(t.video.enabled.at(-1)).toBe(true);
    expect(t.video.quality.at(-1)).toBe(0);
    expect(t.last().notice).toMatch(/reduced/);
    t.room.emit(CALL_ROOM_EVENTS.ConnectionQualityChanged, "excellent", t.local);
    t.room.emit(CALL_ROOM_EVENTS.ConnectionQualityChanged, "excellent", t.local);
    expect(t.video.quality.at(-1)).toBe(2);
    expect(t.last().notice).toBe("");
  });

  it("leaves subscriptions to adaptive stream until the link degrades", async () => {
    const t = setup("video");
    t.room.emit(CALL_ROOM_EVENTS.TrackSubscribed, {}, t.room.remoteParticipants.get("alice")!.trackPublications.get("v"));
    expect(t.video.quality).toEqual([]);
    expect(t.video.enabled).toEqual([]);
    expect(t.last().remoteMedia).toBe(true);
  });

  it("turns a media path that never connects into an actionable failure, reported once", async () => {
    const t = setup("audio", { deadlineMs: 30_000 });
    t.advance(29_000);
    await t.session.tick();
    expect(t.states.some((s) => s.failure)).toBe(false);
    t.advance(1_000);
    await t.session.tick();
    await t.flush();
    expect(t.last().failure).toMatch(/TURN relay on port 443/);
    expect(t.sent.map((b) => `${b.event}:${b.reason}`)).toEqual(["left:connectivity_failed"]);
    await t.session.tick();
    t.session.connectError(Object.assign(new Error("could not establish pc connection"), { name: "ConnectionError" }));
    await t.flush();
    expect(t.sent).toHaveLength(1);
  });

  it("fails at once on a connection error, probing the relay route", async () => {
    const pc: any = {
      onicecandidate: null,
      createDataChannel() {},
      async createOffer() {
        return {};
      },
      async setLocalDescription() {
        setTimeout(() => {
          pc.onicecandidate({ candidate: { candidate: "candidate:1 1 udp 1 203.0.113.2 4000 typ relay" } });
          pc.onicecandidate({ candidate: null });
        }, 0);
      },
      close() {},
    };
    const t = setup("audio", {
      rtc: media.parseCallRtc({ iceServers: [{ urls: ["turns:t.test:443"], username: "u", credential: "p" }] }),
      createPeerConnection: () => pc,
    });
    t.session.connectError(Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }));
    await t.flush();
    expect(t.states.some((s) => s.failure)).toBe(false);
    t.session.connectError(Object.assign(new Error("could not establish pc connection"), { name: "ConnectionError" }));
    await new Promise((r) => setTimeout(r, 10));
    expect(t.last().failure).toMatch(/relay route is reachable/);
    expect(t.sent.map((b) => b.reason)).toEqual(["connectivity_failed"]);
  });

  it("never fails a call whose transport connected", async () => {
    const t = setup("audio");
    t.room.emit(CALL_ROOM_EVENTS.Connected);
    t.advance(60_000);
    await t.session.tick();
    t.session.connectError(Object.assign(new Error("could not establish pc connection"), { name: "ConnectionError" }));
    await t.flush();
    expect(t.states.some((s) => s.failure)).toBe(false);
    t.room.emit(CALL_ROOM_EVENTS.Reconnecting);
    expect(t.last().reconnecting).toBe(true);
    t.room.emit(CALL_ROOM_EVENTS.Reconnected);
    expect(t.last().reconnecting).toBe(false);
  });
}
