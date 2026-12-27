// Call recording, shared by web and mobile. Notice-only recordings start on
// host request. The stage and legacy consent workflows remain supported.
//
// The server is the authority for every recording decision. Clients only
// render its view (CallRecordingView) and send the host's start/stop and each
// person's consent decision:
//   - the host, or a company admin who is in the call, may start or stop;
//   - for recordings that require consent, nothing is captured until every subject has consented
//     (consent_pending). A decline by a person in the call fails the request,
//     and a later decline (withdrawal) stops the recording at once: only the
//     part that provably ends before it is kept, otherwise nothing;
//   - a person joining a consent-based recording must consent
//     before the server issues a join token (409 recording_consent_required);
//   - finished recordings are private: the host, the people who consented
//     and were in the call, and company admins may play them, the bytes are
//     served only through the authorized play route, and they are deleted
//     after 10 days, three days after the people were told.
//
// Older clients do not know this module. The server still tells them through
// a plain notice message in the room, and refuses them a join token while a
// recording they have not consented to is pending or running.

export type CallRecordingState =
  | "requested"
  | "consent_pending"
  | "recording"
  | "stopping"
  | "processing"
  | "ready"
  | "failed"
  | "expired"
  | "deleted";

export type CallRecordingConsent = "granted" | "declined" | "pending" | "not_required";

export interface CallRecordingView {
  id: string;
  callId: string;
  conversationId: string;
  state: CallRecordingState;
  /** Fixed reason class for a stop or a failure (never free text). */
  reason: string;
  requestedBy: string;
  requestedAt: string;
  startedAt?: string | null;
  stoppedAt?: string | null;
  readyAt?: string | null;
  expiresAt?: string | null;
  size?: number;
  mimeType?: string;
  version: number;
  /** The viewer's own decision for this recording. */
  myConsent: CallRecordingConsent;
  /** People in the call whose decision is still missing. */
  pendingUserIds: string[];
  consentRequired: number;
  consentGranted: number;
  /** Host-controlled recordings require a visible notice, without consent. */
  noticeOnly?: boolean;
  /** Media may be captured right now (requested, recording, stopping). */
  capturing: boolean;
  canStop: boolean;
  canPlay: boolean;
  canDelete?: boolean;
  /** The viewer agreed and may take that back now. */
  canWithdraw?: boolean;
  /** Length of a stored recording. */
  durationMs?: number;
  /** Someone withdrew: the recording ends here, the rest was deleted. */
  keptUntil?: string | null;
  /** Why the viewer may see it. */
  access?: "host" | "participant" | "admin";
  /** Location metadata on authorized list rows. */
  roomTitle?: string;
  meetingTitle?: string;
  occurrenceId?: string;
}

export interface CallRecordingPage {
  recordings: CallRecordingView[];
  nextCursor: string;
}

export function readRecordingPage(value: unknown): CallRecordingPage {
  const page = (value ?? {}) as Partial<Record<keyof CallRecordingPage, unknown>>;
  return {
    recordings: Array.isArray(page.recordings) ? page.recordings.map(readRecording).filter((row): row is CallRecordingView => !!row) : [],
    nextCursor: typeof page.nextCursor === "string" ? page.nextCursor : "",
  };
}

export interface CallRecordingStatus {
  /** The call's pending or running recording, or null. */
  recording: CallRecordingView | null;
  /** The viewer (host, or company admin in the call) may start one now. */
  canRecord: boolean;
  /** Recording is configured on this server (false: start is refused). */
  available: boolean;
}

/** Realtime hint kind: re-read the call's recording status. */
export const CALL_RECORDING_EVENT_KIND = "call_recording_changed";
/** Join-token refusal while a recording waits for this person's consent. */
export const RECORDING_CONSENT_REQUIRED = "recording_consent_required";
/** The time of the deployment, unless an administrator chose a shorter one. */
export const RECORDING_RETENTION_DAYS = 10;
/** The kind of the update that says that a recording will be deleted. */
export const RECORDING_EXPIRING_KIND = "recording_expiring";
export const RECORDING_KEPT_TEXT = `They are deleted after ${RECORDING_RETENTION_DAYS} days. You get a notice before that.`;

export const ACTIVE_RECORDING_STATES: readonly CallRecordingState[] = ["requested", "consent_pending", "recording", "stopping"];
export const CAPTURE_RECORDING_STATES: readonly CallRecordingState[] = ["requested", "recording", "stopping"];
export const TERMINAL_RECORDING_STATES: readonly CallRecordingState[] = ["failed", "expired", "deleted"];

export function recordingActive(view: CallRecordingView | null | undefined): view is CallRecordingView {
  return !!view && ACTIVE_RECORDING_STATES.includes(view.state);
}

/**
 * How often an open call re-reads its recording status whatever the socket
 * says: a missed hint may delay the banner by this much, never longer.
 */
export function recordingPollMs(view: CallRecordingView | null | undefined): number {
  return view && view.state === "consent_pending" ? 5_000 : 15_000;
}

/** The viewer may take back their consent now (older servers: derived). */
export function recordingCanWithdraw(view: CallRecordingView | null | undefined): view is CallRecordingView {
  if (!recordingActive(view) || view.noticeOnly) return false;
  return view.canWithdraw ?? (view.state !== "stopping" && view.myConsent === "granted" && !view.canStop);
}

/** Who may play recordings; shown before consenting and in every list. */
export const RECORDING_AUDIENCE_TEXT = "The host, the people who were in the call and company admins can play recordings.";
/** What a withdrawal does to a running recording. */
export const RECORDING_WITHDRAW_TEXT =
  "If someone withdraws consent, the recording stops. Only the part before that is kept, or nothing if that part cannot be separated safely.";

/** The viewer must answer before taking part (or before joining). */
export function recordingNeedsConsent(view: CallRecordingView | null | undefined): view is CallRecordingView {
  return recordingActive(view) && !view.noticeOnly && view.state !== "stopping" && view.myConsent === "pending";
}

/**
 * The server refuses this person a join token until they consent. Unlike
 * recordingNeedsConsent this includes a person who declined before: asking
 * again at the next join lets them change their mind.
 */
export function recordingBlocksJoin(view: CallRecordingView | null | undefined): view is CallRecordingView {
  return recordingActive(view) && !view.noticeOnly && (view.myConsent === "pending" || view.myConsent === "declined");
}

export function isRecordingConsentRequired(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; body?: { code?: unknown } };
  return record.code === RECORDING_CONSENT_REQUIRED || record.body?.code === RECORDING_CONSENT_REQUIRED;
}

export type RecordingBannerTone = "live" | "pending" | "info" | "error";

export interface RecordingBanner {
  tone: RecordingBannerTone;
  title: string;
  detail: string;
}

const failureText: Record<string, string> = {
  consent_declined: "Someone in the call declined, so nothing was recorded.",
  consent_timeout: "Not everyone consented in time, so nothing was recorded.",
  consent_withdrawn: "Someone withdrew consent. The recording was not kept.",
  consent_missing: "Someone in the call had not consented. The recording was not kept.",
  host_cancelled: "The host cancelled the request. Nothing was recorded.",
  host_stopped: "The host stopped it before recording started.",
  processing_failed: "The recording could not be stored and was discarded.",
  unavailable: "Recording is not available on this server.",
  egress_failed: "The recorder failed. No recording was kept.",
  host_lost_permission: "The host can no longer record here.",
  call_ended: "The call ended before recording started.",
  artifact_rejected: "The recording did not pass the file checks and was discarded.",
  artifact_invalid: "The recording file was incomplete and was discarded.",
  quota_exceeded: "The company storage quota is full. The recording was discarded.",
};

export function recordingFailureText(reason: string): string {
  return failureText[reason] ?? "Recording failed. No recording was kept.";
}

/**
 * The prominent banner every client shows in the call. Null when nothing is
 * pending or running. Capturing states always read "Recording".
 */
export function recordingBanner(view: CallRecordingView | null | undefined): RecordingBanner | null {
  if (!view) return null;
  switch (view.state) {
    case "consent_pending": {
      const waiting = Math.max(view.consentRequired - view.consentGranted, 0);
      // No claim about this moment: the recording starts as soon as the last
      // person consents, and the next update may still be on its way.
      return {
        tone: "pending",
        title: "Recording requested",
        detail:
          view.myConsent === "pending"
            ? "Someone wants to record this call. It starts only after everyone in the call has consented."
            : `Waiting for ${waiting} ${waiting === 1 ? "person" : "people"} to consent. Recording starts when everyone has.`,
      };
    }
    case "requested":
    case "recording":
      return { tone: "live", title: "Recording", detail: view.noticeOnly ? "This call is being recorded." : "This call is being recorded. Everyone in it consented." };
    case "stopping":
      return {
        tone: "live",
        title: "Recording is stopping",
        detail:
          view.reason === "consent_withdrawn"
            ? "Someone withdrew consent. Anything recorded from then on will not be kept."
            : view.reason === "consent_missing"
              ? "Someone in the call had not consented. The recording will not be kept."
              : "The recorder is finishing.",
      };
    case "failed":
      return { tone: "error", title: "Recording failed", detail: recordingFailureText(view.reason) };
  }
  return null;
}

export function recordingStateLabel(state: CallRecordingState): string {
  switch (state) {
    case "requested":
    case "recording":
      return "Recording";
    case "consent_pending":
      return "Waiting for consent";
    case "stopping":
      return "Stopping";
    case "processing":
      return "Processing";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    case "expired":
      return "Expired";
    case "deleted":
      return "Deleted";
  }
}

/** Whole days left before automatic deletion, or null without an expiry. */
export function recordingDaysLeft(view: Pick<CallRecordingView, "expiresAt">, now: number = Date.now()): number | null {
  if (!view.expiresAt) return null;
  const at = Date.parse(view.expiresAt);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.ceil((at - now) / 86_400_000));
}

/** A short length such as "3 min" or "45 s"; empty when unknown. */
export function recordingLengthText(view: Pick<CallRecordingView, "durationMs">): string {
  const seconds = Math.round((view.durationMs ?? 0) / 1000);
  if (!(seconds > 0)) return "";
  return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

/** What a list row says about a recording someone withdrew from. */
export function recordingKeptText(view: Pick<CallRecordingView, "keptUntil">): string {
  return view.keptUntil ? "Ends where someone withdrew consent; the rest was deleted" : "";
}

const segment = (value: string) => encodeURIComponent(value);

function recordingListQuery(cursor?: string, occurrenceId?: string) {
  const params = [];
  if (cursor) params.push(`cursor=${segment(cursor)}`);
  if (occurrenceId) params.push(`occurrenceId=${segment(occurrenceId)}`);
  return params.length ? `?${params.join("&")}` : "";
}

export const recordingPaths = {
  status: (cid: string, callId: string) => `/api/companies/${segment(cid)}/calls/${segment(callId)}/recording`,
  start: (cid: string, callId: string) => `/api/companies/${segment(cid)}/calls/${segment(callId)}/recording`,
  consent: (cid: string, callId: string) => `/api/companies/${segment(cid)}/calls/${segment(callId)}/recording/consent`,
  stop: (cid: string, callId: string) => `/api/companies/${segment(cid)}/calls/${segment(callId)}/recording/stop`,
  list: (cid: string, conversationId: string, cursor?: string, occurrenceId?: string) => `/api/companies/${segment(cid)}/conversations/${segment(conversationId)}/recordings${recordingListQuery(cursor, occurrenceId)}`,
  companyList: (cid: string, cursor?: string, occurrenceId?: string) => `/api/companies/${segment(cid)}/recordings${recordingListQuery(cursor, occurrenceId)}`,
  play: (cid: string, recordingId: string) => `/api/companies/${segment(cid)}/recordings/${segment(recordingId)}/play`,
  download: (cid: string, recordingId: string) => `/api/companies/${segment(cid)}/recordings/${segment(recordingId)}/play?download=1`,
  remove: (cid: string, recordingId: string) => `/api/companies/${segment(cid)}/recordings/${segment(recordingId)}`,
};

/** Reads an optional recording field added to older responses (additive). */
export function readRecording(value: unknown): CallRecordingView | null {
  if (!value || typeof value !== "object") return null;
  const view = value as Partial<CallRecordingView>;
  if (typeof view.id !== "string" || typeof view.state !== "string") return null;
  return {
    pendingUserIds: [],
    consentRequired: 0,
    consentGranted: 0,
    capturing: false,
    canStop: false,
    canPlay: false,
    myConsent: "not_required",
    reason: "",
    version: 0,
    callId: "",
    conversationId: "",
    requestedBy: "",
    requestedAt: "",
    ...view,
  } as CallRecordingView;
}
