// Shared by the web and native suites (T029): both clients take ICE routes,
// prejoin decisions, adaptive media rules and stats sampling from one place.
export function registerCallMediaCases(
  it: any,
  expect: any,
  implementation: typeof import("./callMedia"),
  lifecycle: typeof import("./callLifecycle"),
) {
  const {
    parseCallRtc,
    callConnectOptions,
    evaluatePrejoin,
    selectVideoCodec,
    callRoomOptions,
    CALL_LINK_REPAIR_MS,
    shouldPublishCamera,
    nextRemoteVideoCap,
    remoteVideoNotice,
    callStatusLabel,
    isConnectivityError,
    isLocalMediaError,
    connectivityFailureMessage,
    probeIceRoutes,
    createJoinTimer,
    summarizeStats,
    connectionQuality,
    hasRelay,
    callRoomSetup,
  } = implementation;

  // T029.01
  it("reads the ICE routes of a join grant and drops malformed entries", () => {
    const rtc = parseCallRtc({
      iceServers: [
        { urls: ["stun:turn.example.test:3478"] },
        { urls: ["turn:turn.example.test:3478?transport=udp", "turns:turn.example.test:443?transport=tcp"], username: "1700000000:grant_1", credential: "c2VjcmV0" },
        { urls: ["turns:turn.example.test:443"] },
        { urls: ["https://evil.test"] },
        { urls: "stun:other.test" },
        null,
      ],
      iceTransportPolicy: "relay",
      relayExpiresAt: "2026-12-16T10:10:00Z",
    });
    expect(rtc.iceServers).toEqual([
      { urls: ["stun:turn.example.test:3478"] },
      { urls: ["turn:turn.example.test:3478?transport=udp", "turns:turn.example.test:443?transport=tcp"], username: "1700000000:grant_1", credential: "c2VjcmV0" },
      { urls: ["stun:other.test"] },
    ]);
    expect(rtc.iceTransportPolicy).toBe("relay");
    expect(hasRelay(rtc)).toBe(true);
    expect(rtc.relayExpiresAt).toBe("2026-12-16T10:10:00Z");
  });

  it("keeps LiveKit's own ICE servers when the grant has none (older server or no TURN)", () => {
    for (const raw of [undefined, null, {}, { iceServers: [], iceTransportPolicy: "relay" }]) {
      const rtc = parseCallRtc(raw);
      expect(rtc).toEqual({ iceServers: [], iceTransportPolicy: "all", media: { dynacast: false, codecPreference: false } });
      expect(callConnectOptions(rtc).rtcConfig).toBeUndefined();
    }
    // Fix round 1: STUN alone must not replace LiveKit's servers (and its relay).
    const stunOnly = parseCallRtc({ iceServers: [{ urls: ["stun:s.test:3478"] }] });
    expect(stunOnly.iceServers).toHaveLength(1);
    expect(callConnectOptions(stunOnly).rtcConfig).toBeUndefined();
    const relayOnly = parseCallRtc({
      iceServers: [{ urls: ["turns:t.test:443"], username: "u", credential: "p" }],
      iceTransportPolicy: "relay",
    });
    expect(callConnectOptions(relayOnly).rtcConfig).toEqual({
      iceServers: [{ urls: ["turns:t.test:443"], username: "u", credential: "p" }],
      iceTransportPolicy: "relay",
    });
    const both = parseCallRtc({
      iceServers: [{ urls: ["stun:s.test"] }, { urls: ["turns:t.test:443"], username: "u", credential: "p" }],
    });
    expect(callConnectOptions(both).rtcConfig?.iceServers).toHaveLength(2);
    // A relay policy without a relay would leave no route: ignored.
    expect(parseCallRtc({ iceServers: [{ urls: ["stun:s.test"] }], iceTransportPolicy: "relay" }).iceTransportPolicy).toBe("all");
  });

  // T029.02
  const ready = {
    kind: "video",
    platform: "web" as const,
    secureContext: true,
    userMedia: true,
    microphone: "granted" as const,
    camera: "granted" as const,
    audioInputs: 1,
    videoInputs: 1,
    online: true,
  };
  it.each([
    ["ready", {}, { ok: true, audioOnly: false }],
    ["unknown everything (permission not asked yet)", { microphone: "unknown", camera: "prompt", audioInputs: null, videoInputs: null, online: null }, { ok: true, audioOnly: false }],
    ["insecure origin", { secureContext: false }, { ok: false, blocking: /secure HTTPS/ }],
    ["no media API", { userMedia: false }, { ok: false, blocking: /cannot use your microphone/ }],
    ["offline", { online: false }, { ok: false, blocking: /offline/ }],
    ["microphone denied", { microphone: "denied" }, { ok: false, blocking: /Microphone access is off.*site settings/ }],
    ["no microphone", { audioInputs: 0 }, { ok: false, blocking: /No microphone/ }],
    // Browsers may list no microphone until permission is granted.
    ["no microphone listed before permission", { microphone: "prompt", audioInputs: 0 }, { ok: true, audioOnly: false }],
    ["no microphone listed, permission unknown", { microphone: "unknown", audioInputs: 0 }, { ok: true, audioOnly: false }],
    ["camera denied in a video call", { camera: "denied" }, { ok: true, audioOnly: true, warning: /audio only/ }],
    ["no camera in a video call", { videoInputs: 0 }, { ok: true, audioOnly: true, warning: /No camera/ }],
    ["camera denied in an audio call", { kind: "audio", camera: "denied", videoInputs: 0 }, { ok: true, audioOnly: false, warning: "" }],
  ])("prejoin: %s", (_name: string, change: object, want: { ok: boolean; audioOnly?: boolean; blocking?: RegExp; warning?: RegExp | string }) => {
    const result = evaluatePrejoin({ ...ready, ...change } as any);
    expect(result.ok).toBe(want.ok);
    if (want.audioOnly !== undefined) expect(result.audioOnly).toBe(want.audioOnly);
    if (want.blocking) expect(result.blocking).toMatch(want.blocking);
    else expect(result.blocking).toBe("");
    if (want.warning instanceof RegExp) expect(result.warning).toMatch(want.warning);
    else if (want.warning !== undefined) expect(result.warning).toBe(want.warning);
  });

  it("names the device settings on native platforms", () => {
    expect(evaluatePrejoin({ ...ready, platform: "android", microphone: "denied" }).blocking).toMatch(/device Settings/);
  });

  // T029.03
  it("selects a video codec every receiver can decode", () => {
    expect(selectVideoCodec("web")).toBe("vp8");
    expect(selectVideoCodec("android", ["video/H264", "video/VP8"])).toBe("vp8");
    expect(selectVideoCodec("ios")).toBe("h264");
    expect(selectVideoCodec("ios", ["video/VP8"])).toBe("vp8");
    expect(selectVideoCodec("web", ["video/H264", "video/AV1"])).toBe("h264");
  });

  it("enables adaptive stream and audio priority; keeps LiveKit's simulcast and codec defaults", () => {
    const web = callRoomOptions("video", "web");
    // LiveKit repairs a short break by itself; after that the call renews its own grant.
    // LiveKit alone would go on for minutes while the screen says "Connecting again".
    const { nextRetryDelayInMs: next } = web.reconnectPolicy;
    expect(next({ retryCount: 0, elapsedMs: 0 })).toBeLessThanOrEqual(500);
    expect([1, 2, 3, 9].map((retryCount) => next({ retryCount, elapsedMs: CALL_LINK_REPAIR_MS - 1 }))).toEqual([300, 1200, 2700, 4000]);
    expect(next({ retryCount: 0, elapsedMs: CALL_LINK_REPAIR_MS })).toBeNull();
    expect(CALL_LINK_REPAIR_MS).toBe(10_000);
    expect(web.adaptiveStream).toBe(true);
    expect(web.publishDefaults.red).toBe(true);
    expect(web.publishDefaults.dtx).toBe(true);
    expect(web.publishDefaults.audioPreset.priority).toBe("high");
    expect(web.publishDefaults.videoEncoding.priority).toBe("low");
    expect(web.videoCaptureDefaults.resolution.height).toBe(720);
    // LiveKit's own defaults (simulcast on, VP8, backup codec) are not overridden.
    for (const key of ["simulcast", "videoCodec", "backupCodec"]) expect(key in web.publishDefaults).toBe(false);
    const phone = callRoomOptions("video", "android");
    expect(phone.videoCaptureDefaults.resolution.height).toBe(540);
    expect(phone.publishDefaults.videoEncoding.maxBitrate).toBeLessThan(web.publishDefaults.videoEncoding.maxBitrate);
  });

  it("keeps dynacast and the codec preference off unless the server turns them on (L029-COMPAT)", () => {
    for (const platform of ["web", "android", "ios"] as const) {
      const off = callRoomOptions("video", platform);
      expect(off.dynacast).toBe(false);
      expect("videoCodec" in off.publishDefaults).toBe(false);
    }
    const on = { dynacast: true, codecPreference: true };
    expect(callRoomOptions("video", "web", undefined, on).dynacast).toBe(true);
    expect(callRoomOptions("video", "ios", undefined, on).publishDefaults.videoCodec).toBe("h264");
    expect(callRoomOptions("video", "android", ["video/H264", "video/VP8"], on).publishDefaults.videoCodec).toBe("vp8");
    expect(callRoomOptions("video", "ios", undefined, { dynacast: true, codecPreference: false }).publishDefaults).not.toHaveProperty("videoCodec");
    // The grant carries the flags; anything but true is off.
    expect(parseCallRtc({ media: { dynacast: true, codecPreference: "true" } }).media).toEqual({ dynacast: true, codecPreference: false });
    const setup = callRoomSetup("video", { iceServers: [], media: { dynacast: true, codecPreference: true } }, "ios");
    expect(setup.options.dynacast).toBe(true);
    expect(setup.options.publishDefaults.videoCodec).toBe("h264");
    expect(setup.connectOptions.rtcConfig).toBeUndefined();
    const older = callRoomSetup("video", undefined, "ios");
    expect(older.options.dynacast).toBe(false);
    expect(older.options.publishDefaults).not.toHaveProperty("videoCodec");
  });

  it("publishes the camera only after the microphone (audio first)", () => {
    const base = { kind: "video", audioOnly: false, microphonePublished: false, elapsedMs: 0, alreadyRequested: false };
    expect(shouldPublishCamera(base)).toBe(false);
    expect(shouldPublishCamera({ ...base, microphonePublished: true })).toBe(true);
    expect(shouldPublishCamera({ ...base, elapsedMs: 4000 })).toBe(true);
    expect(shouldPublishCamera({ ...base, microphonePublished: true, alreadyRequested: true })).toBe(false);
    expect(shouldPublishCamera({ ...base, microphonePublished: true, audioOnly: true })).toBe(false);
    expect(shouldPublishCamera({ ...base, kind: "audio", microphonePublished: true })).toBe(false);
  });

  it("drops remote video at once on a weak link and recovers one step at a time", () => {
    let cap = "high" as ReturnType<typeof nextRemoteVideoCap>;
    const seen: string[] = [];
    for (const q of ["good", "poor", "lost", "excellent", "excellent", "excellent", "poor", "unknown"] as const) {
      cap = nextRemoteVideoCap(cap, q);
      seen.push(cap);
    }
    expect(seen).toEqual(["medium", "low", "off", "low", "medium", "high", "low", "medium"]);
    expect(remoteVideoNotice("off")).toMatch(/keep the audio/);
    expect(remoteVideoNotice("high")).toBe("");
    expect(connectionQuality("poor")).toBe("poor");
    expect(connectionQuality(3)).toBe("unknown");
  });

  // QA-029-02: no false connected label
  it("only says connected when remote media arrived", () => {
    const base = { failed: false, reconnecting: false, ringing: false, remoteMedia: false };
    expect(callStatusLabel(base)).toBe("Connecting…");
    expect(callStatusLabel({ ...base, activeRoom: true })).toBe("In call");
    expect(callStatusLabel({ ...base, remoteMedia: true })).toBe("Connected");
    expect(callStatusLabel({ ...base, ringing: true })).toBe("Ringing…");
    expect(callStatusLabel({ ...base, remoteMedia: true, reconnecting: true })).toBe("Reconnecting…");
    expect(callStatusLabel({ ...base, remoteMedia: true, failed: true })).toBe("Could not connect");
  });

  it("explains a media path that never connected", () => {
    const err = Object.assign(new Error("could not establish pc connection"), { name: "ConnectionError" });
    expect(isConnectivityError(err)).toBe(true);
    expect(isConnectivityError(new Error("could not establish signal connection"))).toBe(true);
    expect(isConnectivityError(Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }))).toBe(false);
    expect(isConnectivityError(undefined)).toBe(false);
    expect(isLocalMediaError(Object.assign(new Error("Could not start audio source"), { name: "NotReadableError" }))).toBe(true);
    expect(isLocalMediaError(Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }))).toBe(true);
    expect(isLocalMediaError(err)).toBe(false);
    expect(isLocalMediaError(new Error("join failed"))).toBe(false);
    expect(isLocalMediaError(undefined)).toBe(false);
    const base = { connectError: false, connected: false, elapsedMs: 1000, relayOffered: true };
    expect(connectivityFailureMessage(base)).toBe("");
    expect(connectivityFailureMessage({ ...base, connected: true, connectError: true })).toBe("");
    expect(connectivityFailureMessage({ ...base, elapsedMs: 30_000 })).toMatch(/Check your connection/);
    expect(connectivityFailureMessage({ ...base, connectError: true, relayOffered: false })).toMatch(/TURN relay on port 443/);
    expect(connectivityFailureMessage({ ...base, connectError: true, probe: "none" })).toMatch(/another network/);
    expect(connectivityFailureMessage({ ...base, connectError: true, probe: "relay" })).toMatch(/relay route is reachable/);
  });

  function fakePeer(candidates: string[], fail = false) {
    const closed = { value: false };
    const factory = () => {
      const pc: any = {
        onicecandidate: null,
        createDataChannel: () => ({}),
        createOffer: async () => {
          if (fail) throw new Error("no webrtc");
          return { type: "offer" };
        },
        setLocalDescription: async () => {
          setTimeout(() => {
            for (const c of candidates) pc.onicecandidate?.({ candidate: { candidate: c } });
            pc.onicecandidate?.({ candidate: null });
          }, 0);
        },
        close: () => {
          closed.value = true;
        },
      };
      return pc;
    };
    return { factory, closed };
  }
  const relayGrant = parseCallRtc({ iceServers: [{ urls: ["turns:t.test:443"], username: "u", credential: "p" }] });
  it("probes which ICE routes this network allows", async () => {
    const relay = fakePeer(["candidate:1 1 udp 2 192.0.2.1 5000 typ host", "candidate:2 1 udp 1 203.0.113.9 60000 typ relay raddr 0.0.0.0 rport 0"]);
    expect(await probeIceRoutes(relayGrant, relay.factory)).toBe("relay");
    expect(relay.closed.value).toBe(true);
    expect(await probeIceRoutes(relayGrant, fakePeer(["candidate:1 1 udp 2 198.51.100.4 5000 typ srflx"]).factory)).toBe("direct");
    expect(await probeIceRoutes(relayGrant, fakePeer(["candidate:1 1 udp 2 192.0.2.1 5000 typ host"]).factory)).toBe("none");
    expect(await probeIceRoutes(relayGrant, fakePeer([], true).factory)).toBe("skipped");
    expect(await probeIceRoutes(relayGrant, undefined)).toBe("skipped");
    expect(await probeIceRoutes(parseCallRtc(undefined), relay.factory)).toBe("skipped");
  });

  // T029.04
  it("measures join durations from the join request, first value wins", () => {
    let now = 1000;
    const timer = createJoinTimer(() => now);
    now = 1420;
    timer.mark("signaling");
    now = 1900;
    timer.mark("mediaActive");
    timer.mark("signaling");
    now = 2100;
    timer.mark("firstAudio");
    expect(timer.durations()).toEqual({ signalingMs: 420, mediaActiveMs: 900, firstAudioMs: 1100 });
    expect(timer.has("firstVideo")).toBe(false);
    now = 10_000_000;
    timer.mark("firstVideo");
    expect(timer.durations().firstVideoMs).toBe(600_000);
  });

  const report = (entries: object[]) => new Map(entries.map((e: any) => [e.id, e]));
  const statsAt = (bytesIn: number, bytesOut: number, extra: object[] = []) =>
    report([
      { id: "T1", type: "transport", selectedCandidatePairId: "CP1" },
      { id: "CP1", type: "candidate-pair", localCandidateId: "L1", remoteCandidateId: "R1", currentRoundTripTime: 0.084, nominated: true, state: "succeeded" },
      { id: "CP2", type: "candidate-pair", localCandidateId: "L2", remoteCandidateId: "R1", currentRoundTripTime: 0.01 },
      { id: "L1", type: "local-candidate", candidateType: "relay", protocol: "udp", relayProtocol: "tls", address: "203.0.113.9", ip: "203.0.113.9", port: 60000 },
      { id: "L2", type: "local-candidate", candidateType: "host", protocol: "udp", address: "192.168.1.20", port: 5000 },
      { id: "R1", type: "remote-candidate", candidateType: "host", address: "198.51.100.7", port: 7882 },
      { id: "IA", type: "inbound-rtp", kind: "audio", ssrc: 1234, trackIdentifier: "track-a", bytesReceived: bytesIn / 2, packetsReceived: 985, packetsLost: 15, jitter: 0.012, totalSamplesReceived: 48000, concealedSamples: 144 },
      { id: "IV", type: "inbound-rtp", kind: "video", ssrc: 5678, bytesReceived: bytesIn / 2, framesDecoded: 120, framesPerSecond: 24.4, frameHeight: 540 },
      { id: "OA", type: "outbound-rtp", kind: "audio", bytesSent: bytesOut },
      ...extra,
    ]);
  it("reduces getStats output to the bounded, address-free sample", () => {
    const first = summarizeStats([statsAt(100_000, 50_000)], undefined, 10_000);
    expect(first.audioDecoded).toBe(true);
    expect(first.videoDecoded).toBe(true);
    expect(first.sample).toEqual({
      candidateType: "relay",
      protocol: "udp",
      relayProtocol: "tls",
      rttMs: 84,
      jitterMs: 12,
      lossPermille: 15,
      concealedPermille: 3,
      frameRate: 24,
      frameHeight: 540,
    });
    const second = summarizeStats([statsAt(180_000, 90_000)], first.counters, 20_000);
    expect(second.sample.inKbps).toBe(64);
    expect(second.sample.outKbps).toBe(32);
    const json = JSON.stringify(second.sample);
    for (const secret of ["203.0.113", "192.168", "198.51.100", "60000", "7882", "1234", "track-a", "CP1", "L1"])
      expect(json).not.toContain(secret);
  });

  it("finds the selected pair without a transport entry and before anything decoded", () => {
    const firefox = report([
      { id: "CP", type: "candidate-pair", localCandidateId: "L", selected: true, currentRoundTripTime: 120 },
      { id: "L", type: "local-candidate", candidateType: "host", protocol: "tcp", relayProtocol: "tls" },
      { id: "IA", type: "inbound-rtp", kind: "audio", totalSamplesReceived: 0, packetsReceived: 0 },
      { id: "IV", type: "inbound-rtp", mediaType: "video", framesDecoded: 0, frameHeight: 99999 },
    ]);
    const summary = summarizeStats([firefox, [null, 3]], undefined, 1);
    expect(summary.audioDecoded).toBe(false);
    expect(summary.videoDecoded).toBe(false);
    // Out-of-range values are clamped to the server's bounds; relayProtocol only on relay.
    expect(summary.sample).toEqual({ candidateType: "host", protocol: "tcp", rttMs: 60_000, frameHeight: 4320 });
  });

  it("reports decoded frames once and stats with their sample, sequenced with the lifecycle", async () => {
    const sent: any[] = [];
    const reporter = lifecycle.createCallReporter({ deviceId: "dev", reservationId: "rsv" }, async (body) => {
      sent.push(body);
    });
    void reporter.report("media_active");
    void reporter.report("first_audio_decoded");
    void reporter.report("first_audio_decoded");
    void reporter.report("stats", "", { stats: { kind: "join", rttMs: 40, signalingMs: 300 } });
    void reporter.report("stats");
    void reporter.report("stats", "", { stats: { kind: "interval", rttMs: 41 } });
    void reporter.report("media_active");
    void reporter.report("first_video_decoded");
    void reporter.report("left", "connectivity_failed");
    await reporter.report("stats", "", { stats: { kind: "final" } });
    expect(sent.map((b) => `${b.seq}:${b.event}:${b.reason}`)).toEqual([
      "1:media_active:",
      "2:first_audio_decoded:",
      "3:stats:",
      "4:stats:",
      "5:first_video_decoded:",
      "6:left:connectivity_failed",
    ]);
    expect(sent[2].stats).toEqual({ kind: "join", rttMs: 40, signalingMs: 300 });
    expect(sent[0].stats).toBeUndefined();
  });
}
