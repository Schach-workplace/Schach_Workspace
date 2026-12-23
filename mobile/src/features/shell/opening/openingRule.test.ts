// U-SHELL-09: which opening plays.
import { describe, expect, it } from "vitest";
import {
  canTryAgain,
  nextOpeningChange,
  openingDay,
  openingFor,
  openingStep,
  openingWords,
  type OpeningFacts,
} from "./openingRule";

const morning = new Date(2026, 11, 23, 8, 0);
const step = (facts: Partial<OpeningFacts>) => {
  const elapsed = facts.elapsed ?? 0;
  return openingStep({
    opening: "full", elapsed, loadingFor: elapsed, signedIn: true, ready: false, offline: false, ...facts,
  });
};

describe("full, short or none", () => {
  it("is full once a day and short after that", () => {
    expect(openingFor({ now: morning, lastFullDay: null, openedBy: "icon" })).toBe("full");
    const lastFullDay = openingDay(morning);
    expect(lastFullDay).toBe("2026-12-23");
    expect(openingFor({ now: new Date(2026, 11, 23, 23, 59), lastFullDay, openedBy: "icon" })).toBe("short");
    expect(openingFor({ now: new Date(2026, 11, 24, 0, 0), lastFullDay, openedBy: "icon" })).toBe("full");
  });

  it("is none after a notification, a call or a link", () => {
    for (const openedBy of ["notification", "call", "link"] as const)
      expect(openingFor({ now: morning, lastFullDay: null, openedBy })).toBe("none");
    expect(step({ opening: "none" })).toBe("done");
  });
});

describe("leaving", () => {
  it("runs to its end and then goes to Home", () => {
    expect(step({ ready: true, elapsed: 2449 })).toBe("play");
    expect(step({ ready: true, elapsed: 2450 })).toBe("toHome");
  });

  it("goes to Sign in when nobody is signed in", () => {
    expect(step({ signedIn: false, elapsed: 2449 })).toBe("play");
    expect(step({ signedIn: false, elapsed: 2450 })).toBe("toSignIn");
  });

  it("the short one starts to move at once", () => {
    expect(step({ opening: "short", ready: true, elapsed: 249 })).toBe("play");
    expect(step({ opening: "short", ready: true, elapsed: 250 })).toBe("toHome");
  });

  it("a tap ends it at once when the data is there", () => {
    expect(step({ ready: true, elapsed: 300, tapped: true })).toBe("done");
    expect(step({ signedIn: false, elapsed: 300, tapped: true })).toBe("done");
    expect(step({ elapsed: 300, tapped: true })).toBe("slow");
  });

  it("never covers a call", () => {
    expect(step({ elapsed: 300, interrupted: true })).toBe("done");
  });

  it("does not move with reduce motion", () => {
    expect(step({ reduceMotion: true, elapsed: 100 })).toBe("play");
    expect(step({ reduceMotion: true, ready: true, elapsed: 100 })).toBe("done");
  });
});

describe("loading takes long", () => {
  it("says so only when the animation is over", () => {
    expect(step({ elapsed: 2099 })).toBe("play");
    expect(step({ elapsed: 2100 })).toBe("slow");
    expect(step({ elapsed: 2100, signedIn: null })).toBe("slow");
    expect(step({ opening: "short", elapsed: 2099 })).toBe("play");
    expect(step({ elapsed: 5000, ready: true })).toBe("toHome");
    expect(openingWords("slow")).toBe("Getting your work ready");
    expect(openingWords("play")).toBeNull();
  });

  it("says No internet after 10 seconds, only without internet", () => {
    expect(step({ elapsed: 9999, offline: true })).toBe("slow");
    expect(step({ elapsed: 10_000, offline: true })).toBe("offline");
    expect(step({ elapsed: 10_000 })).toBe("slow");
    expect(openingWords("offline")).toBe("No internet. Check your connection.");
  });

  it("does not call a server that fails No internet", () => {
    expect(step({ elapsed: 9999, noServer: true })).toBe("slow");
    expect(step({ elapsed: 10_000, noServer: true })).toBe("noServer");
    expect(openingWords("noServer")).toBe("We cannot reach Workplace. Try again.");
    // Without internet the server cannot answer either.
    expect(step({ elapsed: 10_000, offline: true, noServer: true })).toBe("offline");
    expect((["play", "slow", "offline", "noServer", "toHome"] as const).filter(canTryAgain)).toEqual(["offline", "noServer"]);
  });

  it("Try again starts the 10 seconds again", () => {
    expect(step({ elapsed: 15_000, loadingFor: 0, offline: true })).toBe("slow");
    expect(step({ elapsed: 25_000, loadingFor: 10_000, offline: true })).toBe("offline");
  });

  it("knows when to look again", () => {
    const facts: OpeningFacts = {
      opening: "full", elapsed: 0, loadingFor: 0, signedIn: true, ready: false, offline: false,
    };
    expect(nextOpeningChange(facts)).toBe(2100);
    expect(nextOpeningChange({ ...facts, elapsed: 2100, loadingFor: 2100 })).toBe(350);
    expect(nextOpeningChange({ ...facts, elapsed: 3000, loadingFor: 3000 })).toBe(7000);
    expect(nextOpeningChange({ ...facts, elapsed: 20_000, loadingFor: 20_000 })).toBeNull();
    expect(nextOpeningChange({ ...facts, opening: "none" })).toBeNull();
  });
});
