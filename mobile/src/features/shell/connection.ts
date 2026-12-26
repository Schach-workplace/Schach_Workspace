// M2-T04.1: the one list of rules for the strip under the top bar. Events of
// the phone, of our own requests and of the live connection go in with their
// time; one of seven kinds comes out. Pure: the hook gives the time and sets
// one timer with nextChange.
//
// What the phone can tell (expo-network): connected or not, and Wi-Fi or
// mobile data. Only Android checks whether a network really reaches the
// internet; on an iPhone isInternetReachable is a copy of isConnected. Nobody
// tells "data is off" from "no signal" today, so `signal` stays empty until an
// own phone module exists, and "No signal here" does not show.

/** How long a break lasts before the strip shows. Shorter breaks stay silent. */
export const SHOW_AFTER_MS = 3000;
/** "Connecting again…" stays at least this long, so it can be read. */
export const TRYING_AT_LEAST_MS = 1000;
/** The green line. */
export const BACK_FOR_MS = 3000;
/** An answer that takes longer is slow; two in a row show or remove the strip. */
export const SLOW_ANSWER_MS = 5000;
export const SLOW_RUN = 2;
/** Reading ends after this time. Uploads and other changes have no limit. */
export const READ_LIMIT_MS = 20_000;
export const readLimit = (method: string): number | null => (method === "GET" ? READ_LIMIT_MS : null);

export type StripKind = "off" | "noSignal" | "wifiNoInternet" | "slow" | "trying" | "back" | "none";
export type PhonePlatform = "android" | "ios";

/** The state of expo-network, plus the signal for a later phone module. */
export interface PhoneNetwork {
  /** NetworkStateType: WIFI, CELLULAR, NONE, ... */
  type?: string;
  isConnected?: boolean;
  isInternetReachable?: boolean;
  signal?: "ok" | "none";
}

export type ConnectionEvent =
  | { type: "phone"; at: number; phone: PhoneNetwork }
  /** The server answered, also with a refusal. `read`: count it as fast or slow. */
  | { type: "answer"; at: number; ms: number; read?: boolean }
  /** No answer: status 0, a timeout, or a gateway without a server. Not: cancelled. */
  | { type: "noAnswer"; at: number }
  | { type: "tryAgain"; at: number }
  | { type: "liveLost"; at: number }
  | { type: "liveBack"; at: number }
  /** The person is back in the app after this many milliseconds. */
  | { type: "awake"; at: number; away: number };

export interface ConnectionState {
  platform: PhonePlatform;
  phone: PhoneNetwork;
  /** Start of the present trouble; null: everything works. */
  troubleSince: number | null;
  /** The phone says that it is not connected, since then. */
  offSince: number | null;
  /** The last request got no answer. */
  noAnswer: boolean;
  liveDown: boolean;
  /** A new try is running. */
  trying: boolean;
  tryingAt: number | null;
  backAt: number | null;
  slow: boolean;
  slowRun: number;
  fastRun: number;
}

export const newConnection = (platform: PhonePlatform): ConnectionState => ({
  platform,
  phone: {},
  troubleSince: null,
  offSince: null,
  noAnswer: false,
  liveDown: false,
  trying: false,
  tryingAt: null,
  backAt: null,
  slow: false,
  slowRun: 0,
  fastRun: 0,
});

/** 0: no connection or a timeout. 502, 503, 504: a gateway, but no server. */
export const isAnswer = (status: number) => ![0, 502, 503, 504].includes(status);

const isShown = (s: ConnectionState, at: number) =>
  s.troubleSince !== null && at - s.troubleSince >= SHOW_AFTER_MS;

/** It works again. Only trouble that was shown gets the green line. */
const solved = (s: ConnectionState, at: number): ConnectionState => ({
  ...s,
  troubleSince: null,
  offSince: null,
  noAnswer: false,
  trying: false,
  tryingAt: null,
  backAt: isShown(s, at) ? at : s.backAt,
});

function measured(s: ConnectionState, ms: number): ConnectionState {
  const isSlow = ms > SLOW_ANSWER_MS;
  const slowRun = isSlow ? s.slowRun + 1 : 0;
  const fastRun = isSlow ? 0 : s.fastRun + 1;
  return { ...s, slowRun, fastRun, slow: s.slow ? fastRun < SLOW_RUN : slowRun >= SLOW_RUN };
}

export function connectionStep(state: ConnectionState, event: ConnectionEvent): ConnectionState {
  const { at } = event;
  switch (event.type) {
    case "phone": {
      const s = { ...state, phone: event.phone };
      // Another network: the old measurements say nothing about it.
      if (event.phone.type !== state.phone.type) Object.assign(s, { slow: false, slowRun: 0, fastRun: 0 });
      if (event.phone.isConnected === false)
        return { ...s, offSince: s.offSince ?? at, troubleSince: s.troubleSince ?? at };
      if (state.offSince === null) return s;
      // Connected again. A short break in which nothing failed stays silent;
      // otherwise "Connecting again…" until the server answers.
      if (!isShown(state, at) && !state.noAnswer && !state.liveDown) return { ...s, offSince: null, troubleSince: null };
      return { ...s, offSince: null, noAnswer: false };
    }
    case "answer": {
      const s = event.read ? measured(state, event.ms) : state;
      // Asked before the connection went away: it proves nothing about now.
      if (state.offSince !== null && at - event.ms < state.offSince) return s;
      return state.troubleSince === null ? s : solved(s, at);
    }
    case "noAnswer":
      return { ...state, noAnswer: true, trying: false, troubleSince: state.troubleSince ?? at };
    case "tryAgain":
      return state.troubleSince === null ? state : { ...state, trying: true, tryingAt: at };
    case "liveLost":
      // Repeated tries of the live connection are one and the same trouble.
      return state.liveDown ? state : { ...state, liveDown: true, troubleSince: state.troubleSince ?? at };
    case "liveBack": {
      const s = { ...state, liveDown: false };
      return state.troubleSince !== null && state.offSince === null && !state.noAnswer ? solved(s, at) : s;
    }
    case "awake": {
      // The phone closes connections while the app sleeps. That time is no trouble that the person has seen, so it does
      // not count: the strip shows only when it still does not work some seconds after the return.
      const left = at - event.away;
      const later = (time: number | null) => (time === null ? null : time > left ? at : time + event.away);
      return { ...state, troubleSince: later(state.troubleSince), offSince: later(state.offSince), backAt: null };
    }
  }
}

export interface ConnectionView {
  kind: StripKind;
  /** With kind "off": the phone is connected, but Workplace does not answer. */
  server?: true;
}

function cause(s: ConnectionState): ConnectionView {
  if (s.offSince !== null) return { kind: s.phone.signal === "none" ? "noSignal" : "off" };
  if (!s.noAnswer) return { kind: "trying" };
  // Only Android can confirm that the network itself has no internet.
  if (s.platform === "android" && s.phone.isInternetReachable === false)
    return { kind: s.phone.type === "WIFI" ? "wifiNoInternet" : "off" };
  return { kind: "off", server: true };
}

/**
 * May something be sent? Only the phone itself without internet stops it. After one lost answer the strip says
 * "We cannot reach Workplace", but then only a new try can show whether it works again.
 */
export const phoneOffline = (strip: { state: StripKind; server?: true } | null) => {
  if (!strip || strip.server) return false;
  return ["off", "noSignal", "wifiNoInternet"].includes(strip.state);
};

const showsTrying = (s: ConnectionState, now: number) =>
  s.trying || (s.tryingAt !== null && now - s.tryingAt < TRYING_AT_LEAST_MS);

export function connectionView(s: ConnectionState, now: number): ConnectionView {
  if (isShown(s, now)) return showsTrying(s, now) ? { kind: "trying" } : cause(s);
  if (s.backAt !== null && now - s.backAt < BACK_FOR_MS) return { kind: "back" };
  return { kind: s.slow ? "slow" : "none" };
}

/** Milliseconds until the strip can change by itself; null: only by an event. */
export function nextChange(s: ConnectionState, now: number): number | null {
  const times = [
    s.troubleSince === null ? null : s.troubleSince + SHOW_AFTER_MS,
    s.tryingAt === null || s.trying ? null : s.tryingAt + TRYING_AT_LEAST_MS,
    s.backAt === null ? null : s.backAt + BACK_FOR_MS,
  ].filter((time): time is number => time !== null && time > now);
  return times.length ? Math.min(...times) - now : null;
}

export interface StripText {
  title: string;
  detail?: string;
  action?: { kind: "settings" | "tryAgain"; label: string };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Showing 4:05 pm data.", with the day when it is not from today. */
export function savedAtText(savedAt: number, now: number): string {
  const d = new Date(savedAt);
  const hour = d.getHours();
  const time = `${hour % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
  return d.toDateString() === new Date(now).toDateString()
    ? `Showing ${time} data.`
    : `Showing data of ${d.getDate()} ${MONTHS[d.getMonth()]}, ${time}.`;
}

export interface StripFacts {
  platform: PhonePlatform;
  now: number;
  /** Time of the saved data on the page; empty when the page shows none. */
  savedAt?: number | null;
  /** Something really waits on this phone (messages, drafts). */
  workKept?: boolean;
  /** The strip stands in a chat: there the messages count, not the age of the data. */
  chat?: boolean;
}

const TRY_AGAIN = { kind: "tryAgain", label: "Try again" } as const;

/** The exact words of the design screens Net*.html; null: no strip. */
export function stripText(view: ConnectionView, facts: StripFacts): StripText | null {
  const detail = facts.chat
    ? { detail: "Messages will wait." }
    : facts.savedAt
      ? { detail: savedAtText(facts.savedAt, facts.now) }
      : {};
  // An iPhone lets an app open only its own settings page, so no button there.
  const settings = facts.platform === "android" ? { action: { kind: "settings", label: "Settings" } as const } : {};
  switch (view.kind) {
    case "off":
      return view.server
        ? { title: "We cannot reach Workplace", ...detail, action: TRY_AGAIN }
        : { title: "No internet", ...detail, ...settings };
    case "noSignal":
      return {
        title: "No signal here",
        ...(facts.workKept ? { detail: "Your work is kept on this phone." } : detail),
        action: TRY_AGAIN,
      };
    case "wifiNoInternet":
      return { title: "Wi-Fi has no internet", detail: "Try mobile data.", ...settings };
    case "slow":
      return { title: "Slow network", detail: "Photos may take longer." };
    case "trying":
      return { title: "Connecting again…" };
    case "back":
      return { title: "Back online", ...(facts.chat ? {} : { detail: "Everything is up to date." }) };
    case "none":
      return null;
  }
}
