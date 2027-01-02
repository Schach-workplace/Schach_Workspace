// Shared by the web and native suites (T045): both clients read, follow and
// show captions the same way.
export function registerCallCaptionsCases(it: any, expect: any, implementation: typeof import("./callCaptions")) {
  const {
    CaptionFeed, CAPTION_COLORS, CAPTION_CONTRASTS, CAPTION_IDLE_POLL_MS, CAPTION_LINES_KEPT, CAPTION_POLL_MS, captionApi, captionBanner, captionErrorText,
    captionsNeedConsent, captionsToTell, captionTerms, captionTime, cleanCaptionDisplay, createCaptionDisplay, DEFAULT_CAPTION_DISPLAY, readCaptionSession,
    readCaptionStatus, readTranscriptLine,
  } = implementation;
  const line = (sequence: number, text = `words ${sequence}`) => ({ id: `seg_${sequence}`, sequence, revision: 1, speakerId: "u1", speakerName: "Asha", language: "en", startMs: 0, endMs: 1, text });
  const session = (over: Record<string, unknown> = {}) => ({ id: "cap_1", callId: "call", conversationId: "room", state: "active", myConsent: "granted", version: 1, consentGranted: 1, ...over });
  const status = (captions: unknown[], over: Record<string, unknown> = {}) => readCaptionStatus({ session: session(), available: true, live: true, languages: ["en"], captions, ...over });
  const timers = () => {
    const tasks: { fn: () => void; ms: number }[] = [];
    return { tasks, setTimeout: (fn: () => void, ms: number) => tasks.push({ fn, ms }), clearTimeout: () => undefined };
  };
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  it("reads an older or partial captions answer as no captions", () => {
    for (const value of [null, undefined, "x", {}, { session: { id: 3 } }])
      expect(readCaptionStatus(value)).toEqual({ session: null, available: false, canStart: false, live: false, languages: [], captions: [] });
  });

  it("asks for consent only while captions run and the person has not answered", () => {
    expect(captionsNeedConsent(readCaptionSession(session({ myConsent: "pending" })))).toBe(true);
    for (const over of [{ myConsent: "granted" }, { myConsent: "declined" }, { myConsent: "pending", state: "ended" }])
      expect(captionsNeedConsent(readCaptionSession(session(over)))).toBe(false);
    expect(captionBanner(readCaptionSession(session({ myConsent: "declined" })))).toMatch(/not captioned/);
    expect(captionBanner(readCaptionSession(session({ state: "ended" })))).toBe("");
    expect(captionTerms(90).join(" ")).toMatch(/company's own servers.*company admins.*90 days.*said before stays/);
  });

  it("tells people that everybody is captioned, and asks nobody", () => {
    const read = (over: Record<string, unknown> = {}) => status([], { everyone: true, session: session({ requestedBy: "host", ...over }) }).session;
    expect(captionsNeedConsent(read())).toBe(false);
    expect(captionsToTell(read(), "me")).toBe(true);
    expect(captionsToTell(read(), "host")).toBe(false);
    expect(captionsToTell(read({ state: "ended" }), "me")).toBe(false);
    expect(captionsToTell(status([]).session, "me")).toBe(false);
    expect(captionBanner(read())).toBe("Captions are on. What everyone says is written down.");
    expect(captionTerms(90, true).join(" ")).toMatch(/everyone in the call.*join later.*company's own servers.*company admins.*90 days/);
    expect(captionErrorText({ code: "captions_for_everyone" })).toMatch(/Only the host/);
  });

  it("follows live captions: reads after the last one, merges and stays bounded", async () => {
    const clock = timers();
    const reads: number[] = [];
    let answer = status([line(1), line(2)]);
    const feed = new CaptionFeed(async (after) => (reads.push(after), answer), clock);
    await feed.refresh();
    expect(feed.status.captions.map((l) => l.text)).toEqual(["words 1", "words 2"]);
    // A hint already covered by a read causes none.
    feed.hint(2);
    expect(reads).toEqual([0]);
    answer = status([line(3)]);
    feed.hint(3);
    await settle();
    expect(reads).toEqual([0, 2]);
    expect(feed.status.captions.map((l) => l.sequence)).toEqual([1, 2, 3]);
    // Captions are also polled, in case a hint was lost.
    expect(clock.tasks.at(-1)!.ms).toBe(CAPTION_POLL_MS);
    answer = status(Array.from({ length: CAPTION_LINES_KEPT }, (_, i) => line(i + 4)));
    clock.tasks.at(-1)!.fn();
    await settle();
    expect(feed.status.captions).toHaveLength(CAPTION_LINES_KEPT);
    expect(feed.status.captions[0].sequence).toBe(4);
  });

  it("notices captions that started or stopped although every hint was lost", async () => {
    const clock = timers();
    let answer = readCaptionStatus({ session: null, available: true });
    const feed = new CaptionFeed(async () => answer, clock);
    await feed.refresh();
    expect([feed.status.session, clock.tasks.at(-1)!.ms]).toEqual([null, CAPTION_IDLE_POLL_MS]);
    answer = status([line(1)]);
    clock.tasks.at(-1)!.fn();
    await settle();
    expect([feed.status.session?.id, clock.tasks.at(-1)!.ms]).toEqual(["cap_1", CAPTION_POLL_MS]);
    answer = readCaptionStatus({ session: null, available: true });
    clock.tasks.at(-1)!.fn();
    await settle();
    expect([feed.status.session, feed.status.captions]).toEqual([null, []]);
  });

  it("keeps asking after a failure, but not a server without captions", async () => {
    const clock = timers();
    let failure: unknown = new Error("offline");
    const feed = new CaptionFeed(async () => Promise.reject(failure), clock);
    await feed.refresh();
    expect(clock.tasks).toHaveLength(1);
    failure = Object.assign(new Error("Not found."), { status: 404 });
    clock.tasks[0].fn();
    await settle();
    expect(clock.tasks).toHaveLength(1);
  });

  it("never overlaps reads and reads once more after a hint during one", async () => {
    let release: (value: ReturnType<typeof status>) => void = () => undefined;
    let running = 0;
    let most = 0;
    let reads = 0;
    const feed = new CaptionFeed(() => {
      reads++;
      most = Math.max(most, ++running);
      return new Promise((resolve) => (release = (value) => (running--, resolve(value))));
    }, timers());
    void feed.refresh();
    feed.hint(5);
    feed.hint(6);
    release(status([line(1)]));
    await settle();
    release(status([line(6)]));
    await settle();
    expect([most, reads]).toEqual([1, 2]);
  });

  it("drops words once they are withdrawn, captions end, or the person is not in the call", async () => {
    let answer = status([line(1), line(2)]);
    const feed = new CaptionFeed(async () => answer, timers());
    await feed.refresh();
    answer = status([line(2)]);
    await feed.refresh();
    expect(feed.status.captions.map((l) => l.sequence)).toEqual([2]);
    answer = status([], { live: false });
    feed.hint(9);
    await settle();
    expect(feed.status.captions).toEqual([]);
    answer = status([line(1)]);
    await feed.refresh();
    answer = status([], { session: null });
    await feed.refresh();
    expect([feed.status.captions, feed.status.session]).toEqual([[], null]);
    answer = status([line(1)]);
    await feed.refresh();
    feed.close();
    expect(feed.status.captions).toEqual([]);
  });

  it("keeps the last state when a read fails and still owes the full read", async () => {
    const clock = timers();
    const reads: number[] = [];
    let fail = false;
    const feed = new CaptionFeed(async (after) => {
      reads.push(after);
      if (fail) throw new Error("offline");
      return status([line(1)]);
    }, clock);
    await feed.refresh();
    fail = true;
    await feed.refresh();
    expect(feed.status.captions).toHaveLength(1);
    fail = false;
    clock.tasks.at(-1)!.fn();
    await settle();
    expect(reads).toEqual([0, 0, 0]);
  });

  it("never shows the text of a line without consent", () => {
    const raw = { segmentId: "s", text: "secret", originalText: "secret", canCorrect: true };
    for (const consentState of ["withdrawn", undefined, "other"])
      expect(readTranscriptLine({ ...raw, consentState })).toMatchObject({ text: "", originalText: "", canCorrect: false, consentState: "withdrawn" });
    expect(readTranscriptLine({ ...raw, consentState: "granted" })).toMatchObject({ text: "secret", canCorrect: true });
  });

  it("sends the documented requests", async () => {
    const sent: unknown[][] = [];
    const api = captionApi("c/1", async (...args) => (sent.push(args), {}));
    await api.status("call", 7);
    await api.start("call", "key", "hi");
    await api.decide("call", "cap_1", "declined");
    await api.stop("call", "cap_1");
    await api.correct("cap_1", { segmentId: "seg_1", revision: 2 }, "fixed");
    await api.remove("cap_1");
    await api.saveSettings(false);
    await api.saveMinutes(true);
    expect(sent).toEqual([
      ["/companies/c%2F1/calls/call/captions?after=7"],
      ["/companies/c%2F1/calls/call/captions", "POST", { retryKey: "key", language: "hi" }],
      ["/companies/c%2F1/calls/call/captions/consent", "POST", { sessionId: "cap_1", decision: "declined" }],
      ["/companies/c%2F1/calls/call/captions/stop", "POST", { sessionId: "cap_1" }],
      ["/companies/c%2F1/transcripts/cap_1/segments/seg_1/corrections", "POST", { revision: 2, text: "fixed" }],
      ["/companies/c%2F1/transcripts/cap_1", "DELETE"],
      ["/companies/c%2F1/caption-settings", "PUT", { enabled: false }],
      ["/companies/c%2F1/caption-settings", "PUT", { minutesEnabled: true }],
    ]);
    expect(captionErrorText({ code: "captions_unavailable", message: "x" })).toBe("Live captions are not available.");
    expect(captionErrorText(new Error("offline"))).toBe("offline");
    expect([captionTime(65_000), captionTime(3_723_000)]).toEqual(["1:05", "1:02:03"]);
  });

  it("says whether the company has minutes only when the server says it", async () => {
    const settings = (answer: object) => captionApi("c", async () => answer).settings();
    expect(await settings({ configured: true, enabled: true })).not.toHaveProperty("minutesEnabled");
    expect(await settings({ configured: true, enabled: true, minutesEnabled: "yes" })).not.toHaveProperty("minutesEnabled");
    expect(await settings({ configured: true, enabled: true, minutesEnabled: false })).toMatchObject({ minutesEnabled: false });
  });

  it("offers caption colors with at least 7:1 contrast", () => {
    const luminance = (hex: string) =>
      [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    for (const name of CAPTION_CONTRASTS) {
      const colors = CAPTION_COLORS[name];
      for (const front of [colors.text, colors.speaker]) {
        const [light, dark] = [luminance(front), luminance(colors.background)].sort((a, b) => b - a);
        expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it("remembers the display choice and ignores an unreadable one", async () => {
    let stored: string | null = JSON.stringify({ size: "large", contrast: "nonsense", announce: true });
    const storage = { read: () => stored, write: (value: string) => void (stored = value), clear: () => void (stored = null) };
    const display = createCaptionDisplay();
    await display.configure(storage);
    expect(display.get()).toEqual({ size: "large", contrast: "standard", announce: true, shown: true });
    display.set({ contrast: "high" });
    await settle();
    expect(JSON.parse(stored!)).toMatchObject({ size: "large", contrast: "high" });
    display.reset();
    await settle();
    expect([stored, display.get()]).toEqual([null, DEFAULT_CAPTION_DISPLAY]);
    expect(cleanCaptionDisplay("x")).toEqual(DEFAULT_CAPTION_DISPLAY);
  });
}
