// U-SHELL-04: rules for the connection strip.
import { describe, expect, it } from "vitest";
import {
  connectionStep,
  connectionView,
  isAnswer,
  newConnection,
  nextChange,
  phoneOffline,
  readLimit,
  savedAtText,
  stripText,
  type ConnectionEvent,
  type ConnectionState,
  type PhoneNetwork,
  type PhonePlatform,
} from "./connection";

const wifi: PhoneNetwork = { type: "WIFI", isConnected: true, isInternetReachable: true };
const deadWifi: PhoneNetwork = { ...wifi, isInternetReachable: false };
const mobile: PhoneNetwork = { type: "CELLULAR", isConnected: true, isInternetReachable: true };
const nothing: PhoneNetwork = { type: "NONE", isConnected: false, isInternetReachable: false };

const run = (platform: PhonePlatform, ...events: ConnectionEvent[]) =>
  events.reduce<ConnectionState>(connectionStep, newConnection(platform));
const title = (s: ConnectionState, now: number) =>
  stripText(connectionView(s, now), { platform: s.platform, now })?.title ?? "";
const phone = (at: number, state: PhoneNetwork): ConnectionEvent => ({ type: "phone", at, phone: state });
const answer = (at: number, ms = 200): ConnectionEvent => ({ type: "answer", at, ms, read: true });
const noAnswer = (at: number): ConnectionEvent => ({ type: "noAnswer", at });

describe("cause", () => {
  it("gives one text for each mix", () => {
    const cases: [PhonePlatform, PhoneNetwork, boolean, string][] = [
      ["android", nothing, false, "No internet"],
      ["android", nothing, true, "No internet"],
      ["ios", nothing, true, "No internet"],
      ["android", { ...nothing, signal: "none" }, true, "No signal here"],
      ["android", deadWifi, true, "Wi-Fi has no internet"],
      // The phone doubts the Wi-Fi, but the server answers: no strip.
      ["android", deadWifi, false, ""],
      ["android", wifi, true, "We cannot reach Workplace"],
      ["android", mobile, true, "We cannot reach Workplace"],
      ["android", { ...mobile, isInternetReachable: false }, true, "No internet"],
      ["ios", wifi, true, "We cannot reach Workplace"],
      ["ios", mobile, true, "We cannot reach Workplace"],
      ["ios", {}, true, "We cannot reach Workplace"],
      ["ios", wifi, false, ""],
    ];
    for (const [platform, state, failed, text] of cases) {
      const s = run(platform, phone(0, state), ...(failed ? [noAnswer(0)] : []));
      expect([platform, state, failed, title(s, 5000)]).toEqual([platform, state, failed, text]);
    }
  });

  it("counts a refusal as an answer, a gateway without a server not", () => {
    expect([200, 403, 404, 500].every(isAnswer)).toBe(true);
    expect([0, 502, 503, 504].some(isAnswer)).toBe(false);
  });
});

describe("short breaks", () => {
  it("do not show the strip", () => {
    const s = run("android", phone(0, wifi), phone(1000, nothing));
    expect(title(s, 3999)).toBe("");
    expect(nextChange(s, 1000)).toBe(3000);
    expect(title(s, 4000)).toBe("No internet");
    const back = connectionStep(s, phone(2000, wifi));
    expect(title(back, 9000)).toBe("");
    expect(nextChange(back, 2000)).toBeNull();
  });

  it("one failed request between good ones stays silent", () => {
    const s = run("ios", phone(0, wifi), noAnswer(1000), answer(2500));
    expect(title(s, 2500)).toBe("");
    expect(title(s, 9000)).toBe("");
  });
});

describe("coming back", () => {
  const shown = run("android", phone(0, wifi), phone(1000, nothing));

  it("connects again, then is green for 3 seconds, then goes away", () => {
    const connected = connectionStep(shown, phone(10_000, wifi));
    expect(title(connected, 10_000)).toBe("Connecting again…");
    const back = connectionStep(connected, answer(10_400));
    expect(title(back, 10_400)).toBe("Back online");
    expect(nextChange(back, 10_400)).toBe(3000);
    expect(title(back, 13_399)).toBe("Back online");
    expect(title(back, 13_400)).toBe("");
  });

  it("does not trust an answer that was asked before the break", () => {
    expect(title(connectionStep(shown, answer(1200, 900)), 5000)).toBe("No internet");
    expect(title(connectionStep(shown, answer(6000, 900)), 6000)).toBe("Back online");
  });

  it("Try again shows for at least a second, also when it fails at once", () => {
    const tried = [{ type: "tryAgain", at: 10_000 } as const, noAnswer(10_050)].reduce(connectionStep, shown);
    expect(title(tried, 10_100)).toBe("Connecting again…");
    expect(nextChange(tried, 10_100)).toBe(900);
    expect(title(tried, 11_000)).toBe("No internet");
    const calm = newConnection("ios");
    expect(connectionStep(calm, { type: "tryAgain", at: 0 })).toBe(calm);
  });
});

describe("live connection", () => {
  it("shows Connecting again until it is back or the data is read again", () => {
    const lost = run("ios", phone(0, wifi), { type: "liveLost", at: 1000 });
    expect(title(lost, 3000)).toBe("");
    expect(title(lost, 4000)).toBe("Connecting again…");
    expect(title(connectionStep(lost, { type: "liveBack", at: 5000 }), 5000)).toBe("Back online");
    const read = connectionStep(lost, answer(6000));
    expect(title(read, 6000)).toBe("Back online");
    // The next tries of the same lost connection do not start again.
    expect(title(connectionStep(read, { type: "liveLost", at: 9000 }), 20_000)).toBe("");
  });

  it("does not hide a server that does not answer", () => {
    const s = run("ios", noAnswer(0), { type: "liveLost", at: 10 }, { type: "liveBack", at: 20 });
    expect(title(s, 5000)).toBe("We cannot reach Workplace");
  });
});

describe("slow network", () => {
  it("two slow answers show it, two fast ones remove it", () => {
    const one = run("android", phone(0, mobile), answer(6000, 5001));
    expect(title(one, 6000)).toBe("");
    const two = connectionStep(one, answer(12_000, 5500));
    expect(title(two, 12_000)).toBe("Slow network");
    const fast = connectionStep(two, answer(13_000));
    expect(title(fast, 13_000)).toBe("Slow network");
    expect(title(connectionStep(fast, answer(14_000)), 14_000)).toBe("");
  });

  it("does not count uploads, and starts again on another network", () => {
    const upload: ConnectionEvent = { type: "answer", at: 60_000, ms: 50_000 };
    expect(title(run("ios", upload, upload, upload), 60_000)).toBe("");
    const slow = run("ios", phone(0, mobile), answer(6000, 6000), answer(12_000, 6000));
    expect(title(connectionStep(slow, phone(13_000, wifi)), 13_000)).toBe("");
  });
});

describe("words and limits", () => {
  const now = new Date(2026, 11, 23, 16, 20).getTime();
  const savedAt = new Date(2026, 11, 23, 16, 5).getTime();

  it("tells the time of the saved data", () => {
    expect(savedAtText(savedAt, now)).toBe("Showing 4:05 pm data.");
    expect(savedAtText(new Date(2026, 11, 22, 0, 7).getTime(), now)).toBe("Showing data of 22 Dec, 12:07 am.");
  });

  it("uses the words of the design", () => {
    const android = { platform: "android", now, savedAt } as const;
    expect(stripText({ kind: "off" }, android)).toEqual({
      title: "No internet", detail: "Showing 4:05 pm data.", action: { kind: "settings", label: "Settings" },
    });
    expect(stripText({ kind: "noSignal" }, { ...android, workKept: true })).toEqual({
      title: "No signal here", detail: "Your work is kept on this phone.", action: { kind: "tryAgain", label: "Try again" },
    });
    // Nothing is kept: the strip does not say so.
    expect(stripText({ kind: "noSignal" }, android)?.detail).toBe("Showing 4:05 pm data.");
    expect(stripText({ kind: "wifiNoInternet" }, android)?.detail).toBe("Try mobile data.");
    expect(stripText({ kind: "slow" }, android)).toEqual({ title: "Slow network", detail: "Photos may take longer." });
    expect(stripText({ kind: "back" }, android)?.detail).toBe("Everything is up to date.");
    expect(stripText({ kind: "none" }, android)).toBeNull();
  });

  it("says in a chat that messages wait, and no second line when the internet is back", () => {
    const chat = { platform: "android", now, savedAt, chat: true } as const;
    expect(stripText({ kind: "off" }, chat)).toEqual({
      title: "No internet", detail: "Messages will wait.", action: { kind: "settings", label: "Settings" },
    });
    expect(stripText({ kind: "off", server: true }, chat)?.detail).toBe("Messages will wait.");
    expect(stripText({ kind: "noSignal" }, chat)?.detail).toBe("Messages will wait.");
    expect(stripText({ kind: "noSignal" }, { ...chat, workKept: true })?.detail).toBe("Your work is kept on this phone.");
    expect(stripText({ kind: "back" }, chat)).toEqual({ title: "Back online" });
  });

  it("has no Settings button on an iPhone", () => {
    expect(stripText({ kind: "off" }, { platform: "ios", now })).toEqual({ title: "No internet" });
  });

  it("ends reading after 20 seconds, but never an upload", () => {
    expect(readLimit("GET")).toBe(20_000);
    expect(readLimit("POST")).toBeNull();
    expect(readLimit("PUT")).toBeNull();
  });
});

describe("the person was in another app", () => {
  const awake = (at: number, away: number): ConnectionEvent => ({ type: "awake", at, away });
  it("does not count the time asleep, so nothing flickers when it works again", () => {
    const back = run("android", answer(0), { type: "liveLost", at: 2000 }, noAnswer(3000), awake(60_000, 59_000));
    expect(title(back, 60_000)).toBe("");
    const works = connectionStep(back, answer(60_400));
    expect(connectionView(works, 60_400).kind).toBe("none");
    expect(connectionView(works, 64_000).kind).toBe("none");
  });
  it("tells it some seconds after the return when it still does not work", () => {
    const back = run("android", phone(0, wifi), noAnswer(3000), awake(60_000, 59_000));
    expect(title(back, 62_900)).toBe("");
    expect(title(back, 63_000)).toBe("We cannot reach Workplace");
  });
  it("still shows trouble that the person had seen before", () => {
    const s = run("android", phone(0, nothing), awake(60_000, 50_000));
    expect(title(s, 60_000)).toBe("No internet");
  });
});

describe("may something be sent", () => {
  const off = (s: ConnectionState, now: number) => {
    const { kind, server } = connectionView(s, now);
    return phoneOffline(kind === "none" ? null : { state: kind, server });
  };
  it("stops only when the phone itself has no internet", () => {
    expect(off(run("android", phone(0, nothing)), 5000)).toBe(true);
    expect(off(run("android", phone(0, deadWifi), noAnswer(0)), 5000)).toBe(true);
  });
  it("lets the person try again when only the server gave no answer", () => {
    const lost = run("android", phone(0, wifi), noAnswer(0));
    expect(title(lost, 5000)).toBe("We cannot reach Workplace");
    expect(off(lost, 5000)).toBe(false);
  });
  it("does not stop on a slow network, on a new try or without a strip", () => {
    for (const state of ["slow", "trying", "back", "none"] as const) expect(phoneOffline({ state })).toBe(false);
    expect(phoneOffline(null)).toBe(false);
  });
});
