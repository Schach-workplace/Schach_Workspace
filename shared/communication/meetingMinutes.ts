// Meeting minutes: what the server says about the minutes of one meeting, shared by web and mobile.
//
// off | unavailable -> listening -> writing -> ready | failed | none
//
// Nobody is asked: the switch of the company and the switch of the meeting
// decide (docs/meeting-minutes/DECISIONS.md). This module parses the read model
// and holds the words that people see for every state. The text itself comes
// from the existing recap and transcript routes.

export const MINUTES_STATES = ["off", "unavailable", "listening", "writing", "ready", "failed", "none"] as const;
export type MinutesState = (typeof MINUTES_STATES)[number];

export const MINUTES_REASONS = ["meeting_switch", "company_switch", "nobody_spoke", "speech", "summary", "too_long"] as const;
export type MinutesReason = (typeof MINUTES_REASONS)[number] | "";

export interface MeetingMinutes {
  state: MinutesState;
  reason: MinutesReason;
  /** The written record; read it with the transcript routes. */
  transcriptId: string;
  /** "What was agreed" and "Next steps"; read them with the recap routes. */
  recapId: string;
  /** false with ready: only the written record. */
  summary: boolean;
  /** The host corrected the minutes. */
  checked: boolean;
  /** Sentences that still wait to be written down. */
  pending: number;
  /** Sentences that were lost. */
  gaps: number;
  startedAt: string;
  endedAt: string;
  /** After how many days the text is deleted; 0 when the server did not say. */
  retentionDays: number;
  /** The viewer is the host: may stop, start again and try again. */
  canControl: boolean;
}

const enc = encodeURIComponent;
const ofMeeting = (occurrenceId?: string) => (occurrenceId ? `?occurrence=${enc(occurrenceId)}` : "");
/**
 * Under the company: both clients put "/companies/{id}" in front. `get` is read, the others are posted by the host.
 * A call can go on for the next meeting, and each of them has its own minutes: who shows a meeting that is over names
 * it. Without a name the server takes the meeting that the call runs for now.
 */
export const minutesPaths = {
  get: (callId: string, occurrenceId?: string) => `/calls/${enc(callId)}/minutes${ofMeeting(occurrenceId)}`,
  stop: (callId: string, occurrenceId?: string) => `/calls/${enc(callId)}/minutes/stop${ofMeeting(occurrenceId)}`,
  start: (callId: string, occurrenceId?: string) => `/calls/${enc(callId)}/minutes/start${ofMeeting(occurrenceId)}`,
  retry: (callId: string, occurrenceId?: string) => `/calls/${enc(callId)}/minutes/retry${ofMeeting(occurrenceId)}`,
};

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (v: unknown) => (typeof v === "string" ? v : "");
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/**
 * Normalizes the answer of the server. A state this client does not know is
 * shown as "not available", an unknown reason as none. Only an explicit true
 * counts as true, so a broken answer never says "checked" or lets anybody
 * control the minutes.
 */
export function parseMinutes(value: unknown): MeetingMinutes {
  const r = record(value);
  return {
    state: MINUTES_STATES.find((state) => state === r.state) ?? "unavailable",
    reason: MINUTES_REASONS.find((reason) => reason === r.reason) ?? "",
    transcriptId: text(r.transcriptId),
    recapId: text(r.recapId),
    summary: r.summary === true,
    checked: r.checked === true,
    pending: count(r.pending),
    gaps: count(r.gaps),
    startedAt: text(r.startedAt),
    endedAt: text(r.endedAt),
    retentionDays: count(r.retentionDays),
    canControl: r.canControl === true,
  };
}

/** The client's authenticated JSON request; paths have no /api prefix. */
export type MinutesRequest = (path: string, method?: string, body?: unknown) => Promise<unknown>;

/** The minutes routes of one company. Every answer is the new state of the minutes. */
export function minutesApi(company: string, request: MinutesRequest) {
  const base = `/companies/${enc(company)}`;
  const post = async (path: string) => parseMinutes(await request(base + path, "POST"));
  return {
    get: async (callId: string, occurrenceId?: string) => parseMinutes(await request(base + minutesPaths.get(callId, occurrenceId))),
    /** Host only (403). */
    stop: (callId: string, occurrenceId?: string) => post(minutesPaths.stop(callId, occurrenceId)),
    /** Host only (403). */
    start: (callId: string, occurrenceId?: string) => post(minutesPaths.start(callId, occurrenceId)),
    /** Host only (403). */
    retry: (callId: string, occurrenceId?: string) => post(minutesPaths.retry(callId, occurrenceId)),
  };
}
export type MinutesApi = ReturnType<typeof minutesApi>;

const TITLES: Record<MinutesState, string> = {
  off: "Minutes off",
  unavailable: "Minutes not available",
  listening: "Minutes on",
  writing: "Writing the minutes",
  ready: "Minutes",
  failed: "Minutes not written",
  none: "No minutes",
};

/** The short words for a row or a sign. */
export const minutesTitle = (m: Pick<MeetingMinutes, "state">): string => TITLES[m.state];

const LINES: Record<MinutesState, string> = {
  off: "Minutes are off for this meeting.",
  unavailable: "Minutes are not available.",
  listening: "This meeting is being written down.",
  writing: "The minutes are being written.",
  ready: "The minutes are ready.",
  failed: "The minutes could not be written.",
  none: "Nobody spoke. There are no minutes.",
};
const TOO_LONG = "Only the first 4 hours of a meeting are written down.";

/** The full sentence for the state, and for the reason where it changes what is true. */
export function minutesLine(m: Pick<MeetingMinutes, "state" | "reason">): string {
  if (m.state === "off" && m.reason === "company_switch") return "Minutes are off for this company.";
  if (m.state === "failed" && m.reason === "summary") return "The summary could not be written. What was said is in the written record.";
  const written = m.state === "listening" || m.state === "writing" || m.state === "ready";
  return written && m.reason === "too_long" ? `${LINES[m.state]} ${TOO_LONG}` : LINES[m.state];
}

/** The button of the host under failed minutes. */
export const MINUTES_RETRY_LABEL = "Try again";

/** What the reader must know about the text: who wrote it and what is missing. "" when there is nothing to say. */
export function minutesNote(m: Pick<MeetingMinutes, "state" | "summary" | "checked" | "gaps">): string {
  const ready = m.state === "ready";
  return [
    ready && !m.checked && "Written by the computer. Not checked by a person.",
    ready && !m.summary && "Only the written record. The summary could not be made.",
    m.gaps > 0 && `${m.gaps} ${m.gaps === 1 ? "part" : "parts"} could not be written down.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** The heading of the notice that everybody sees once in a meeting that is written down. */
/** The update "Minutes are ready" in the Inbox. It names the meeting and its date, and opens the minutes. */
export const MINUTES_READY_KIND = "minutes_ready";

export const MINUTES_NOTICE_TITLE = "This meeting is being written down";
/**
 * The lines of that notice. Nobody is asked (owner, 1 January 2027), so the
 * notice tells: what is written, who gets it and how long it is kept. A guest
 * reads that their own words are not written down.
 */
export const minutesNotice = (m: Pick<MeetingMinutes, "retentionDays">, guest = false): string[] => [
  "What people of the company say is turned into text on the company's own servers. No sound is kept.",
  guest ? "What you say as a guest is not written down." : "Everybody who takes part gets the minutes after the meeting.",
  ...(m.retentionDays > 0
    ? [`The text is deleted after ${m.retentionDays} ${m.retentionDays === 1 ? "day" : "days"}.`]
    : guest ? [] : ["The text is kept until the host deletes it."]),
];
export const minutesCanRetry = (m: Pick<MeetingMinutes, "state" | "canControl">): boolean => m.state === "failed" && m.canControl;

export const minutesIsBusy = (m: Pick<MeetingMinutes, "state">): boolean => m.state === "listening" || m.state === "writing";

/** How long to wait before asking again; 0 when nothing changes by itself. */
export const minutesPollMs = (m: Pick<MeetingMinutes, "state">): number =>
  m.state === "writing" ? 3000 : m.state === "listening" ? 10000 : 0;
