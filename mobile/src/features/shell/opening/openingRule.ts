// M2-T08.1: which opening plays and what it shows at each moment. The rules are
// those of references/opening.md. Loading never waits for the opening: the
// screen asks openingStep on every change and leaves when it says so.
import { BUILDING_HOLD_MS, FULL_TIMES, SHORT_TIMES } from "./timeline";

export type Opening = "full" | "short" | "none";
/** What opened the app. A link opens its own page, like a notification. */
export type OpenedBy = "icon" | "notification" | "call" | "link";

/** Where the day of the last full opening is kept on the phone. */
export const OPENING_DAY_KEY = "schach.opening.day";
/** After this time without internet or without the server: a clear message and Try again. */
export const OFFLINE_AFTER_MS = 10_000;

/**
 * The owner wants the whole animation at every start (25 December 2026). With true it plays once a day, and later
 * starts of that day show only the mark for less than a second, as drawn.
 */
export const FULL_ONCE_A_DAY = false;

/** The day on the clock of this phone, "2026-12-23". */
export function openingDay(now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * Full at every start, or once a day and short after that; none after a notification or a call.
 * Save openingDay(now) under OPENING_DAY_KEY only when the answer is "full".
 */
export function openingFor({ now, lastFullDay, openedBy, onceADay }: {
  now: Date;
  lastFullDay: string | null;
  openedBy: OpenedBy;
  onceADay: boolean;
}): Opening {
  if (openedBy !== "icon") return "none";
  return onceADay && lastFullDay === openingDay(now) ? "short" : "full";
}

/**
 * play: the timeline runs (with reduce motion: the finished picture stands).
 * slow: finished picture, "Getting your work ready", the panel swings.
 * offline: finished picture, "No internet. Check your connection.", Try again.
 * noServer: the same picture and button, "We cannot reach Workplace. Try again."
 * toHome, toSignIn: the last part of the timeline starts now. After "slow" the
 * building stands on the screen, so a short opening then ends like a full one.
 * done: show the app at once, without the last part.
 */
export type OpeningStep = "play" | "slow" | "offline" | "noServer" | "toHome" | "toSignIn" | "done";

export interface OpeningFacts {
  opening: Opening;
  /** Since the first picture. */
  elapsed: number;
  /**
   * "goingUp", or for how many milliseconds it stands; null: it is not drawn. A busy phone draws it later and
   * slower, so elapsed says nothing about it. What has begun to go up is finished before the app shows (owner, 25 December).
   */
  building?: "goingUp" | number | null;
  /** Since loading started, or since the last tap on Try again. */
  loadingFor: number;
  /** null: the phone is still looking for the session. */
  signedIn: boolean | null;
  /** Home can show something: fresh data or saved data. */
  ready: boolean;
  /** The phone has no internet. */
  offline: boolean;
  /** There is internet, but the server does not answer or answers with a failure. */
  noServer?: boolean;
  /** The person tapped to end the animation. */
  tapped?: boolean;
  reduceMotion?: boolean;
  /** A call rings or a notification was tapped meanwhile. */
  interrupted?: boolean;
}

const goingUp = (f: OpeningFacts) => f.building === "goingUp";
/** So long until the standing building was seen for a moment. */
const holdLeft = (f: OpeningFacts) => (typeof f.building === "number" ? BUILDING_HOLD_MS - f.building : 0);

export function openingStep(f: OpeningFacts): OpeningStep {
  if (f.opening === "none" || f.interrupted) return "done";
  const canLeave = f.signedIn === false || (f.signedIn === true && f.ready);
  if (canLeave) {
    if (f.tapped || f.reduceMotion) return "done";
    const leaveAt = f.opening === "full" ? FULL_TIMES.leave : SHORT_TIMES.leave;
    if (f.elapsed < leaveAt) return "play";
    if (goingUp(f) || holdLeft(f) > 0) return f.opening === "full" ? "play" : "slow";
    return f.signedIn ? "toHome" : "toSignIn";
  }
  // A tap ends the movement, so the words may come at once.
  if (!f.tapped && (f.elapsed < FULL_TIMES.ready || (f.opening === "full" && goingUp(f)))) return "play";
  if (f.loadingFor < OFFLINE_AFTER_MS) return "slow";
  return f.offline ? "offline" : f.noServer ? "noServer" : "slow";
}

/** When openingStep can change by itself, in milliseconds from now; null: never. The end of "goingUp" is told. */
export function nextOpeningChange(f: OpeningFacts): number | null {
  const leaveAt = f.opening === "full" ? FULL_TIMES.leave : SHORT_TIMES.leave;
  const waits = [leaveAt - f.elapsed, FULL_TIMES.ready - f.elapsed, holdLeft(f), OFFLINE_AFTER_MS - f.loadingFor].filter((ms) => ms > 0);
  return f.opening === "none" || !waits.length ? null : Math.min(...waits);
}

/** The words in place of the safety line; null: the safety line stays. */
export function openingWords(step: OpeningStep): string | null {
  if (step === "slow") return "Getting your work ready";
  if (step === "noServer") return "We cannot reach Workplace. Try again.";
  return step === "offline" ? "No internet. Check your connection." : null;
}

/** With these steps the button Try again stands under the words. */
export const canTryAgain = (step: OpeningStep) => step === "offline" || step === "noServer";
