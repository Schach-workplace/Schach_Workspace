// Shared test cases for T041, registered by both clients' suites: the 25
// person layout (order, pages, pin and share precedence), the steady active
// speaker, video subscriptions and the weak-link mode.
import { syntheticMeeting } from "./callCapacity.fixture";

export function registerMeetingStageCases(
  it: any,
  expect: any,
  modules: {
    layout: typeof import("./callLayout");
    speakers: typeof import("./callSpeakers");
    video: typeof import("./callVideo");
    stage: typeof import("./callStage");
  },
) {
  const { layout, speakers, video, stage } = modules;
  const key = (n: number, source = "camera") => `p${String(n).padStart(2, "0")}:${source}`;
  function timers() {
    let at = 0;
    const jobs = new Set<{ due: number; fn: () => void }>();
    return {
      now: () => at,
      after: (fn: () => void, ms: number) => {
        const job = { due: at + ms, fn };
        jobs.add(job);
        return () => void jobs.delete(job);
      },
      advance(ms: number) {
        at += ms;
        for (const job of [...jobs].filter((j) => j.due <= at)) {
          jobs.delete(job);
          job.fn();
        }
      },
      pending: () => jobs.size,
    };
  }

  // T041.01: pages and order
  // The plan's gate is 25 people; the product limit is 50.
  for (const size of [25, 50]) {
    const all = size + 1;
    const pages = Math.ceil(all / 12);
    it(`pages a ${size}-person gallery without losing or repeating anyone`, () => {
      const meeting = syntheticMeeting(size);
      meeting.share("p03");
      const { tiles } = layout.stageTiles(meeting.refs());
      expect(tiles.length).toBe(all);
      const seen: string[] = [];
      let order: string[] | undefined;
      for (let page = 0; page < pages; page++) {
        const view = layout.callLayout({ tiles, mode: "gallery", maxGallery: 12, page, previousOrder: order });
        order = view.order;
        expect(view).toMatchObject({ page, pages, overflow: all - view.gallery.length });
        expect(view.visible).toEqual(view.gallery);
        seen.push(...view.gallery);
      }
      expect(seen[0]).toBe("p03:screen_share");
      expect(new Set(seen).size).toBe(all);
      expect(seen.length).toBe(all);
      // A page that no longer exists falls back to the last one.
      expect(layout.callLayout({ tiles: tiles.slice(0, 13), mode: "gallery", maxGallery: 12, page: 2 })).toMatchObject({ page: 1, pages: 2 });
      expect(layout.pageLabel({ page: 1, pages: 3 })).toBe("Page 2 of 3");
    });

    it(`receives one page of video and all the audio at ${size} people, through every page, speaker and share`, () => {
      const meeting = syntheticMeeting(size);
      const clock = timers();
      let signals = stage.noStageSignals;
      const session = stage.startStageSession(meeting.room, (next) => (signals = next), clock);
      expect(signals.quality.size).toBe(size);
      let previous: any;
      const draw = (mode: "gallery" | "speaker", page = 0) => {
        const model = stage.stageModel({
          refs: meeting.refs(), view: { ...layout.initialStageView, mode, page }, sizes: { gallery: 12, strip: 6 }, signals, previous,
        });
        previous = model.layout;
        expect(model.count).toBe(size);
        expect(new Set(model.layout.order).size).toBe(model.layout.order.length);
        session.want(model.video.subscribe!);
        clock.advance(video.UNSUBSCRIBE_DELAY_MS);
        expect(meeting.receiving()).toEqual([...model.video.subscribe!].sort());
        expect(meeting.receiving().length).toBeLessThanOrEqual(mode === "gallery" ? 12 : 7);
        expect(meeting.hearing()).toBe(size - 1);
        return model.layout;
      };
      const first = draw("gallery");
      for (let page = 1; page < first.pages; page++) draw("gallery", page);
      expect(draw("gallery").order).toEqual(first.order);
      // The last person to join talks: on page 1 and then on the stage.
      const lastKey = key(size - 1);
      meeting.speak(lastKey.slice(0, 3));
      expect(signals.active).toBe(lastKey.slice(0, 3));
      expect(draw("gallery").gallery).toContain(lastKey);
      expect(draw("speaker").stage).toBe(lastKey);
      meeting.share(`p${size - 2}`);
      expect(draw("speaker").stage).toBe(key(size - 2, "screen_share"));
      meeting.unshare(`p${size - 2}`);
      expect(draw("speaker").stage).toBe(lastKey);
      session.stop();
      expect(clock.pending()).toBe(0);
      expect(meeting.room.listenerCount()).toBe(0);
    });
  }

  it("keeps the gallery in place and swaps in only a speaker from another page", () => {
    const { tiles } = layout.stageTiles(syntheticMeeting(25).refs());
    const base = { tiles, mode: "gallery" as const, maxGallery: 12 };
    const first = layout.callLayout(base);
    expect(layout.callLayout({ ...base, previousOrder: first.order, speakers: ["p05"] }).gallery).toEqual(first.gallery);
    const swapped = layout.callLayout({ ...base, previousOrder: first.order, speakers: ["p20"] });
    expect(swapped.gallery.slice(0, 11)).toEqual(first.gallery.slice(0, 11));
    expect(swapped.gallery[11]).toBe(key(20));
    expect(swapped.order[first.order.indexOf(key(20))]).toBe(first.gallery[11]);
    // Still talking: nothing moves again. Nobody moves under a reader of page 2.
    expect(layout.callLayout({ ...base, previousOrder: swapped.order, speakers: ["p20"] }).order).toEqual(swapped.order);
    expect(layout.callLayout({ ...base, previousOrder: first.order, speakers: ["p20"], page: 1 }).order).toEqual(first.order);
    // Someone who leaves closes the gap; someone who joins goes last.
    const without = tiles.filter((tile) => tile.participant !== "p02");
    const left = layout.callLayout({ ...base, tiles: without, previousOrder: first.order });
    expect(left.order).toEqual(first.order.filter((k) => k !== key(2)));
    expect(layout.callLayout({ ...base, previousOrder: left.order }).order.at(-1)).toBe(key(2));
  });

  it("leads with shares, then the pin, then raised hands", () => {
    const meeting = syntheticMeeting(25);
    const first = layout.callLayout({ tiles: layout.stageTiles(meeting.refs()).tiles, mode: "gallery", maxGallery: 6 });
    meeting.share("p09");
    const { tiles } = layout.stageTiles(meeting.refs());
    const view = layout.callLayout({
      tiles, mode: "gallery", maxGallery: 6, previousOrder: first.order,
      pinned: key(24), priority: ["p18", "p12", "gone"], speakers: ["p22"],
    });
    expect(view.gallery.slice(0, 4)).toEqual([key(9, "screen_share"), key(24), key(18), key(12)]);
    expect(view.gallery[5]).toBe(key(22));
    // With only leading tiles on the page a speaker pushes nobody out.
    const full = layout.callLayout({ tiles, mode: "gallery", maxGallery: 2, previousOrder: first.order, pinned: key(24), speakers: ["p22"] });
    expect(full.gallery).toEqual([key(9, "screen_share"), key(24)]);
  });

  it("pages the strip beside the stage and keeps it steady when the stage changes", () => {
    const { tiles } = layout.stageTiles(syntheticMeeting(25).refs());
    const base = { tiles, mode: "speaker" as const, maxStrip: 6 };
    const first = layout.callLayout({ ...base, speakers: ["p01"] });
    expect(first).toMatchObject({ stage: key(1), pages: 4, page: 0, overflow: 18 });
    expect(first.visible).toEqual([key(1), ...first.strip]);
    expect(first.strip).toEqual([key(0), key(2), key(3), key(4), key(5), key(6)]);
    const next = layout.callLayout({ ...base, speakers: ["p04"], previousStage: first.stage, previousOrder: first.order });
    expect(next.stage).toBe(key(4));
    expect(next.strip).toEqual([key(0), key(1), key(2), key(3), key(5), key(6)]);
    const last = layout.callLayout({ ...base, page: 9, previousOrder: first.order, speakers: ["p01"] });
    expect(last.page).toBe(3);
    expect(last.strip.length).toBe(6);
    // Pinned person on the stage during a share: the share leads the strip.
    const meeting = syntheticMeeting(25);
    meeting.share("p07");
    const pinned = layout.callLayout({ ...base, tiles: layout.stageTiles(meeting.refs()).tiles, pinned: key(2), previousOrder: first.order });
    expect(pinned.stage).toBe(key(2));
    expect(pinned.strip[0]).toBe(key(7, "screen_share"));
  });

  it("describes tiles for people, guests, shares and cameras that are off", () => {
    const meeting = syntheticMeeting(6);
    meeting.share("p00");
    meeting.share("p01");
    const { people, refs } = layout.stageTiles(meeting.refs());
    expect(people.get(key(0))).toMatchObject({ name: "You", label: "You", local: true, hasVideo: true });
    expect(people.get(key(0, "screen_share"))!.label).toBe("Your screen");
    expect(people.get(key(1, "screen_share"))).toMatchObject({ identity: "p01", name: "Person 1", label: "Person 1's screen" });
    expect(people.get(key(5))).toMatchObject({ hasVideo: false, label: "Person 5", micOff: true });
    expect(people.get(key(1))!.micOff).toBe(false);
    expect(refs.get(key(5))!.publication).toBeUndefined();
    // Not subscribed is not "camera off".
    meeting.people[2].trackPublications.get("p02-camera")!.setSubscribed!(false);
    expect(layout.stageTiles(meeting.refs()).people.get(key(2))!.hasVideo).toBe(true);
    expect(layout.initials("Person 5")).toBe("P5");
    expect(layout.initials("  ann ")).toBe("A");
    expect(layout.initials("")).toBe("?");
  });

  it("sizes pages to the window and keeps the person's view through changes", () => {
    expect(layout.stageSizes(390, 844)).toEqual({ gallery: 4, strip: 3 });
    expect(layout.stageSizes(844, 390)).toEqual({ gallery: 6, strip: 2 });
    expect(layout.stageSizes(800, 900)).toEqual({ gallery: 6, strip: 4 });
    expect(layout.stageSizes(1440, 900)).toEqual({ gallery: 12, strip: 6 });
    let view = layout.stageViewReducer(layout.initialStageView, { type: "mode", mode: "gallery" });
    view = layout.stageViewReducer(view, { type: "page", page: 2 });
    expect(view).toMatchObject({ mode: "gallery", page: 2 });
    view = layout.stageViewReducer(view, { type: "pin", key: "a" });
    expect(view).toMatchObject({ pinned: "a", page: 0 });
    expect(layout.stageViewReducer(view, { type: "pin", key: "a" }).pinned).toBeUndefined();
    const lost = layout.stageViewReducer(view, { type: "pin_lost" });
    expect(lost.pinned).toBeUndefined();
    expect(lost.notice).toContain("pinned video ended");
    expect(layout.stageViewReducer(lost, { type: "pin_lost" })).toBe(lost);
    expect(layout.stageViewReducer(lost, { type: "mode", mode: "speaker" }).notice).toBe("");
  });

  // T041.01: active speaker hysteresis
  it("moves the stage only to someone who keeps talking after the speaker stopped", () => {
    const wait = speakers.SPEAKER_SWITCH_MS;
    let state = speakers.nextSpeakers(speakers.initialSpeakers, ["a"], 0);
    expect(state.active).toBe("a");
    // Talking over the speaker, a pause and a cough change nothing.
    state = speakers.nextSpeakers(state, ["b", "a"], 10_000 - wait);
    state = speakers.nextSpeakers(state, ["b", "a"], 10_000);
    expect(state.active).toBe("a");
    state = speakers.nextSpeakers(state, [], 10_100);
    state = speakers.nextSpeakers(state, ["b"], 10_200);
    state = speakers.nextSpeakers(state, [], 10_600);
    state = speakers.nextSpeakers(state, ["b"], 20_000);
    expect(speakers.nextSpeakers(state, ["c", "b"], 20_000 + wait - 1).active).toBe("a");
    expect(speakers.nextSpeakers(state, ["c", "b"], 20_000 + wait).active).toBe("b");
    // The speaker left: the next one talking takes over at once.
    const gone = (identity: string) => identity !== "a";
    expect(speakers.nextSpeakers(state, [], 20_100, gone).active).toBeUndefined();
    expect(speakers.nextSpeakers(state, ["c"], 20_100, gone).active).toBe("c");
  });

  it("follows a room's speakers with one timer and no leftovers", () => {
    const meeting = syntheticMeeting(5);
    const clock = timers();
    const seen: (string | undefined)[] = [];
    const stop = speakers.watchActiveSpeaker(meeting.room, (identity) => seen.push(identity), clock);
    meeting.speak("p00");
    expect(seen).toEqual([]);
    meeting.speak("p01");
    meeting.speak("p02");
    clock.advance(speakers.SPEAKER_SWITCH_MS - 1);
    expect(seen).toEqual(["p01"]);
    // LiveKit sends no further event while p02 keeps talking.
    clock.advance(1);
    expect(seen).toEqual(["p01", "p02"]);
    meeting.leave("p02");
    expect(seen.at(-1)).toBeUndefined();
    meeting.speak("p03");
    meeting.speak("p04");
    stop();
    expect(clock.pending()).toBe(0);
    expect(meeting.room.listenerCount()).toBe(0);
  });

  it("starts from the people already talking when the stage opens or the call is minimized", () => {
    const meeting = syntheticMeeting(5);
    Object.assign(meeting.room, { activeSpeakers: [meeting.people[0], meeting.people[3]] });
    const seen: (string | undefined)[] = [];
    const stop = speakers.watchActiveSpeaker(meeting.room, (identity) => seen.push(identity), timers());
    expect(seen).toEqual(["p03"]);
    stop();
  });

  // T041.03: subscriptions at capacity
  it("receives one page of video and everyone's audio at 25 people", () => {
    const meeting = syntheticMeeting(25);
    const clock = timers();
    const subscriptions = video.startVideoSubscriptions(meeting.room, clock.after);
    const show = (page: number, order?: string[]) => {
      const { tiles } = layout.stageTiles(meeting.refs());
      const view = layout.callLayout({ tiles, mode: "gallery", maxGallery: 12, page, previousOrder: order });
      subscriptions.want(video.visibleVideo(view, tiles).subscribe!);
      return view;
    };
    expect(meeting.receiving().length).toBe(20);
    const first = show(0);
    clock.advance(video.UNSUBSCRIBE_DELAY_MS);
    const onPage = (view: { gallery: string[] }) =>
      view.gallery.filter((k) => k !== key(0) && Number(k.slice(1, 3)) % 5 !== 0).sort();
    expect(meeting.receiving()).toEqual(onPage(first));
    expect(meeting.receiving().length).toBeLessThanOrEqual(12);
    // The next page is subscribed at once; the old one goes a moment later.
    const second = show(1, first.order);
    expect(meeting.receiving().length).toBeGreaterThan(12);
    clock.advance(video.UNSUBSCRIBE_DELAY_MS);
    expect(meeting.receiving()).toEqual(onPage(second));
    // Published off screen: not received. A share then leads page 1.
    meeting.share("p23");
    expect(meeting.receiving()).not.toContain("p23:screen_share");
    show(0, second.order);
    clock.advance(video.UNSUBSCRIBE_DELAY_MS);
    expect(meeting.receiving()).toContain("p23:screen_share");
    expect(meeting.receiving().length).toBeLessThanOrEqual(12);
    expect(meeting.hearing()).toBe(24);
    subscriptions.stop();
    expect(clock.pending()).toBe(0);
    expect(meeting.room.listenerCount()).toBe(0);
  });

  it("freezes the subscriptions while the link is audio only", () => {
    const meeting = syntheticMeeting(25);
    const clock = timers();
    const subscriptions = video.startVideoSubscriptions(meeting.room, clock.after);
    subscriptions.want(new Set([1, 2, 3, 4].map((n) => key(n))));
    clock.advance(video.UNSUBSCRIBE_DELAY_MS);
    // One more is on its way out when the link fails.
    subscriptions.want(new Set([1, 2, 3].map((n) => key(n))));
    const before = meeting.receiving();
    expect(before.length).toBe(4);
    subscriptions.hold();
    subscriptions.hold();
    clock.advance(60_000);
    expect(meeting.receiving()).toEqual(before);
    meeting.share("p09");
    expect(meeting.receiving()).toEqual(before);
    // Recovery: the page on screen is received again.
    subscriptions.want(new Set([key(1), key(9, "screen_share")]));
    clock.advance(video.UNSUBSCRIBE_DELAY_MS);
    expect(meeting.receiving()).toEqual([key(1), key(9, "screen_share")]);
    subscriptions.stop();
  });

  it("keeps a video that comes back on screen before the delay", () => {
    const meeting = syntheticMeeting(5);
    const clock = timers();
    const subscriptions = video.startVideoSubscriptions(meeting.room, clock.after);
    subscriptions.want(new Set([key(1)]));
    clock.advance(1_000);
    subscriptions.want(new Set([key(2)]));
    clock.advance(1_000);
    expect(meeting.receiving()).toEqual([key(2)]);
    subscriptions.want(new Set([key(1), key(2)]));
    clock.advance(10_000);
    expect(meeting.receiving()).toEqual([key(1), key(2)]);
    // A full reconnect publishes everything again, subscribed.
    meeting.people[3].trackPublications.get("p03-camera")!.setSubscribed!(true);
    meeting.room.emit("reconnected");
    clock.advance(video.UNSUBSCRIBE_DELAY_MS);
    expect(meeting.receiving()).toEqual([key(1), key(2)]);
  });

  // T041.02: weak link
  it("shows fewer videos on a weak link, the shared screen first, and none when it is lost", () => {
    const meeting = syntheticMeeting(25);
    meeting.share("p24");
    const { tiles } = layout.stageTiles(meeting.refs());
    const view = layout.callLayout({ tiles, mode: "speaker", maxStrip: 6, pinned: key(1), previousOrder: ["p00:camera"] });
    const split = (cap?: any) => video.visibleVideo(view, tiles, video.videoBudget(cap));
    expect(split().paused.size).toBe(0);
    expect(split("medium").paused.size).toBe(0);
    const low = split("low");
    expect([...low.subscribe!].slice(0, 2)).toEqual(["p24:screen_share", key(1)]);
    expect(low.subscribe!.size).toBe(video.WEAK_LINK_VIDEOS);
    expect(low.show.has(key(0))).toBe(view.visible.includes(key(0)));
    const off = split("off");
    expect([...off.show].filter((k) => k !== key(0))).toEqual([]);
    // T029 already stopped the streams: nothing is added or dropped now.
    expect(off.subscribe).toBeUndefined();
    expect(video.degradedMode({ videoCap: "off" })).toBe("audio_only");
    expect(video.degradedMode({ videoCap: "low" })).toBe("reduced");
    expect(video.degradedMode({ videoCap: "low", reconnecting: true })).toBe("reconnecting");
    expect(video.degradedMode({ videoCap: "medium" })).toBe("none");
    expect(video.degradedLabel("none")).toBe("");
    expect(video.degradedLabel("audio_only")).toContain("audio only");
  });

  it("runs a whole stage from one view: signals, subscriptions, degraded link", () => {
    const meeting = syntheticMeeting(25);
    const clock = timers();
    let signals = stage.noStageSignals;
    const session = stage.startStageSession(meeting.room, (next) => (signals = next), clock);
    const model = (view = layout.initialStageView, media = {}, previous?: any) =>
      stage.stageModel({ refs: meeting.refs(), view, sizes: { gallery: 12, strip: 6 }, signals, media, previous });
    expect(signals.quality.size).toBe(25);
    const before = model();
    meeting.speak("p21");
    expect(signals.active).toBe("p21");
    const after = model(undefined, {}, before.layout);
    expect(after.layout.stage).toBe(key(21));
    expect(after.count).toBe(25);
    session.want(after.video.subscribe!);
    clock.advance(video.UNSUBSCRIBE_DELAY_MS);
    expect(meeting.receiving()).toEqual([...after.video.subscribe!].sort());
    expect(meeting.receiving().length).toBeLessThanOrEqual(7);
    expect(model(undefined, { videoCap: "low" }, after.layout).video.subscribe!.size).toBe(video.WEAK_LINK_VIDEOS);
    const mini = stage.stageModel({
      refs: meeting.refs(), view: layout.initialStageView, sizes: { gallery: 1, strip: 1 }, signals, stageOnly: true,
    });
    expect([...mini.video.subscribe!]).toEqual([key(21)]);
    expect(model(undefined, { reconnecting: true }).degraded).toBe("reconnecting");
    session.stop();
    expect(clock.pending()).toBe(0);
    expect(meeting.room.listenerCount()).toBe(0);
  });

  it("reads everyone's connection quality from LiveKit's events", () => {
    const meeting = syntheticMeeting(4);
    meeting.people[2].connectionQuality = "unknown";
    let quality: ReadonlyMap<string, string> = new Map();
    const stop = video.watchCallQuality(meeting.room, (next) => (quality = next));
    expect([...quality.keys()]).toEqual(["p00", "p01", "p03"]);
    meeting.room.emit("connectionQualityChanged", "poor", meeting.people[1]);
    expect(video.qualityIndicator(quality.get("p01") as never)).toEqual({ bars: 1, label: "Weak connection", weak: true });
    expect(video.qualityIndicator("lost")).toMatchObject({ bars: 0, weak: true });
    expect(video.qualityIndicator("excellent")).toMatchObject({ bars: 3, weak: false });
    expect(video.qualityIndicator(undefined)).toBeUndefined();
    meeting.leave("p01");
    expect(quality.has("p01")).toBe(false);
    stop();
    expect(meeting.room.listenerCount()).toBe(0);
  });
}
