// T038: prejoin and lobby, shared by web and mobile.
//
// The server decides admission (backend/platform/meeting_lobby.go): one state
// machine per meeting occurrence for members and guests (waiting ->
// admitted | rejected, admitted -> removed | left), the lock, the lobby mode,
// the seats (one held for the host) and the request rate. Clients only show
// the server's view and send the person's own request or the host's decision.
// No call token is ever asked for before the server says "admitted" (or
// "host"); the server refuses one anyway.

import type { PrejoinResult } from "./callPrejoin";

export type LobbyMode = "guests" | "everyone";
export type LobbyEntryState = "waiting" | "admitted" | "rejected" | "removed" | "left" | "ended";
export type LobbyYouState = "host" | "none" | "waiting" | "admitted" | "rejected" | "removed" | "left";
export type MeetingCallKind = "audio" | "video";

export const MEETING_CAPACITY_MIN = 2;
export const MEETING_CAPACITY_MAX = 500;
export const MEETING_CAPACITY_DEFAULT = 500;
export const MEETING_LOBBY_POLL_MS = 3000;

export interface LobbySettings {
  occurrenceId: string;
  locked: boolean;
  lobbyMode: LobbyMode;
  capacity: number;
  maxCapacity?: number;
  seatsTaken: number;
  version: number;
  canManage: boolean;
  canShareGuestLinks?: boolean;
}

export interface LobbyEntry {
  id: string;
  kind: "member" | "guest";
  userId?: string;
  displayName?: string;
  guest: boolean;
  state: LobbyEntryState;
  endReason?: string;
  version: number;
  requestedAt?: string;
  /** Guests only: the company the guest typed, and how often it asked to enter. */
  company?: string;
  requests?: number;
}

export interface LobbyYou {
  state: LobbyYouState;
  entryId?: string;
  version?: number;
  retryAt?: string;
  canRequest: boolean;
  endReason?: string;
}

export interface MeetingLobby {
  lobby: LobbySettings;
  you: LobbyYou;
  entries: LobbyEntry[];
  pollAfterMs: number;
}

const enc = encodeURIComponent;
const base = (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/lobby`;
export const lobbyPaths = {
  view: (company: string, meeting: string, occurrence: string) =>
    `${base(company, meeting)}?occurrenceId=${enc(occurrence)}`,
  join: (company: string, meeting: string) => `${base(company, meeting)}/join`,
  leave: (company: string, meeting: string) => `${base(company, meeting)}/leave`,
  lock: (company: string, meeting: string) => `${base(company, meeting)}/lock`,
  settings: (company: string, meeting: string) => `${base(company, meeting)}/settings`,
  decide: (company: string, meeting: string, entry: string, action: "admit" | "reject" | "remove") =>
    `${base(company, meeting)}/${enc(entry)}/${action}`,
};

/** The lobby's answers (409) to someone who answers a meeting's ringing call without being admitted. */
export const LOBBY_ANSWER_CODES: readonly string[] = ["meeting_lobby_waiting", "meeting_locked", "meeting_full"];

export function lobbyErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "meeting_full":
      return "This meeting is full. You can join when the host makes room.";
    case "meeting_locked":
      return "The host locked this meeting. Nobody new can join.";
    case "meeting_lobby_waiting":
      return "You are in the lobby. The host will let you in.";
    case "lobby_request_limited":
      return "Wait a moment before asking to join again.";
    case "meeting_not_open":
      return "This meeting can be joined from 15 minutes before it starts until it ends.";
    case "meeting_cancelled":
      return "This meeting was cancelled.";
    case "meeting_ended":
      return "This meeting has ended.";
    case "lobby_not_waiting":
    case "guest_not_waiting":
      return "This person is no longer waiting.";
    case "lobby_not_active":
    case "guest_not_active":
      return "This person already left or was removed.";
    case "lobby_entry_ended":
    case "guest_session_ended":
      return "This person can no longer join.";
    case "guest_undo_expired":
      return "This can no longer be undone. The guest can ask again.";
    case "version_conflict":
    case "conflict":
      return "The lobby changed. It has been refreshed.";
    default:
      return fallback;
  }
}

/** What the person sees about their own place, before and while waiting. */
export function lobbyYouText(you: LobbyYou, locked: boolean): string {
  if (!you.canRequest) {
    if (you.endReason === "cancelled") return "This meeting was cancelled.";
    if (you.endReason === "ended") return "This meeting has ended.";
    return "Joining is no longer available for this meeting.";
  }
  switch (you.state) {
    case "host":
      return "You are the host. You join directly.";
    case "admitted":
      return "You are in. Join when you are ready.";
    case "waiting":
      return "You are in the lobby. The host will let you in.";
    case "rejected":
      return "The host did not let you in. You can ask again in a moment.";
    case "removed":
      return "The host removed you from this meeting. You can ask to join again.";
    default:
      return locked ? "The host locked this meeting. Nobody new can join." : "Check your microphone and camera, then join.";
  }
}

/** Members can be admitted directly; everyone else asks the host first. */
export function canEnterNow(you: LobbyYou): boolean {
  return you.canRequest && (you.state === "host" || you.state === "admitted");
}

/** Host list: people waiting first, then those in the meeting. */
export function lobbyQueue(entries: LobbyEntry[]): { waiting: LobbyEntry[]; inMeeting: LobbyEntry[] } {
  return {
    waiting: entries.filter((e) => e.state === "waiting"),
    inMeeting: entries.filter((e) => e.state === "admitted"),
  };
}

export function lobbyEntryName(e: LobbyEntry, names: (userId: string) => string): string {
  if (e.kind === "guest") return `${e.displayName ?? "Guest"} (guest)`;
  return e.displayName || (e.userId ? names(e.userId) : "Member");
}

export function seatsText(l: LobbySettings): string {
  return `${l.seatsTaken} of ${Math.max(0, l.capacity - 1)} seats taken (one is held for the host)`;
}

export function capacityProblem(value: number, maxCapacity = MEETING_CAPACITY_MAX): string {
  return Number.isInteger(value) && value >= MEETING_CAPACITY_MIN && value <= maxCapacity
    ? ""
    : `Choose a capacity from ${MEETING_CAPACITY_MIN} to ${maxCapacity}.`;
}

// --- Parsing (defensive: unknown or malformed rows are dropped) -------------

const str = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0);
const ENTRY_STATES: readonly string[] = ["waiting", "admitted", "rejected", "removed", "left", "ended"];
const YOU_STATES: readonly string[] = ["host", "none", "waiting", "admitted", "rejected", "removed", "left"];

export function parseLobbyEntry(raw: unknown): LobbyEntry | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!str(v.id, 80) || (v.kind !== "member" && v.kind !== "guest") || !ENTRY_STATES.includes(v.state as string)) return null;
  // A guest row must say it is a guest; a member row never does.
  if ((v.kind === "guest") !== (v.guest === true)) return null;
  const e: LobbyEntry = { id: v.id, kind: v.kind, guest: v.guest === true, state: v.state as LobbyEntryState, version: int(v.version) };
  if (str(v.userId, 80)) e.userId = v.userId;
  if (str(v.displayName, 60)) e.displayName = v.displayName;
  if (str(v.endReason, 32)) e.endReason = v.endReason;
  if (str(v.requestedAt, 64)) e.requestedAt = v.requestedAt;
  if (e.guest && str(v.company, 400)) e.company = v.company;
  if (e.guest && int(v.requests) > 0) e.requests = int(v.requests);
  return e;
}

export function parseMeetingLobby(raw: unknown): MeetingLobby | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const l = (v.lobby && typeof v.lobby === "object" ? v.lobby : null) as Record<string, unknown> | null;
  const y = (v.you && typeof v.you === "object" ? v.you : null) as Record<string, unknown> | null;
  if (!l || !y || !str(l.occurrenceId, 80) || !YOU_STATES.includes(y.state as string)) return null;
  const you: LobbyYou = { state: y.state as LobbyYouState, canRequest: y.canRequest === true };
  if (str(y.entryId, 80)) you.entryId = y.entryId;
  if (typeof y.version === "number") you.version = int(y.version);
  if (str(y.retryAt, 64)) you.retryAt = y.retryAt;
  if (str(y.endReason, 32)) you.endReason = y.endReason;
  return {
    lobby: {
      occurrenceId: l.occurrenceId,
      locked: l.locked === true,
      lobbyMode: l.lobbyMode === "everyone" ? "everyone" : "guests",
      capacity: int(l.capacity) || MEETING_CAPACITY_DEFAULT,
      ...(typeof l.maxCapacity === "number" && l.maxCapacity >= MEETING_CAPACITY_MIN && l.maxCapacity <= MEETING_CAPACITY_MAX
        ? { maxCapacity: int(l.maxCapacity) } : {}),
      seatsTaken: int(l.seatsTaken),
      version: int(l.version),
      canManage: l.canManage === true,
      canShareGuestLinks: typeof l.canShareGuestLinks === 'boolean' ? l.canShareGuestLinks : undefined,
    },
    you,
    entries: (Array.isArray(v.entries) ? v.entries : []).map(parseLobbyEntry).filter((e): e is LobbyEntry => e !== null),
    pollAfterMs: v.pollAfterMs === 0 ? 0 : Math.max(1000, int(v.pollAfterMs) || MEETING_LOBBY_POLL_MS),
  };
}

// --- Prejoin device seam (T038.01) -----------------------------------------
//
// The prejoin screen talks to this thin seam only: the web implementation
// previews with getUserMedia, mobile asks T029's native prejoin check
// (prejoinNativeCall). PrejoinResult is the one of the call runtime.

export type { PrejoinResult } from "./callPrejoin";

export interface PrejoinDevices {
  /** Asks for permission and tests the devices a call of this kind needs. Never throws. */
  check(kind: MeetingCallKind): Promise<PrejoinResult>;
  /** Web: the live preview (camera tile and microphone meter); null elsewhere. */
  previewStream?(): unknown;
  /** 0..1 input level of the microphone under test; undefined where not measured. */
  micLevel?(): number | undefined;
  /** Stops the preview and releases the devices (before the call takes them). */
  release(): void;
}

export const PREJOIN_OK: PrejoinResult = { ok: true, blocking: "", audioOnly: false, warning: "" };

/**
 * Maps what a permission or capture attempt threw to a PrejoinResult: a
 * microphone problem blocks the join; a camera problem in a video call joins
 * with audio only and says why.
 */
export function prejoinFromFailure(kind: MeetingCallKind, device: "microphone" | "camera", message: string): PrejoinResult {
  if (device === "microphone" || kind !== "video") return { ok: false, blocking: message, audioOnly: false, warning: "" };
  return { ok: true, blocking: "", audioOnly: true, warning: message };
}

/** The web capture errors (DOMException names) in the person's words. */
export function webCaptureMessage(name: string, device: "microphone" | "camera"): string {
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return device === "microphone"
        ? "Microphone access is off for Workspace. Allow it in your browser's site settings to join."
        : "Camera access is off for Workspace, so you will join with audio only.";
    case "NotFoundError":
    case "OverconstrainedError":
      return device === "microphone"
        ? "No microphone was found. Connect a microphone or headset to join."
        : "No camera was found, so you will join with audio only.";
    case "NotReadableError":
      return device === "microphone"
        ? "Your microphone is in use by another app. Close it and try again."
        : "Your camera is in use by another app, so you will join with audio only.";
    default:
      return device === "microphone"
        ? "Your microphone could not be started. Check it and try again."
        : "Your camera could not be started, so you will join with audio only.";
  }
}
