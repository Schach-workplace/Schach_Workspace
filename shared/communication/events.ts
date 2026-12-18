// Canonical Connect event-kind registry (Connect 2.0 T010.01).
//
// The backend mirror lives in backend/platform/communication_event_kinds.go and
// TestCommunicationEventKindsMatchSharedRegistry fails when the two drift or
// when the backend emits a kind that is not registered here. Bump the schema
// version whenever a kind is added, renamed or removed.
// 5: call_recording_changed (T044).
// 6: call_captions_changed (T045).
// 7: meeting_invitation.
export const COMMUNICATION_EVENT_SCHEMA_VERSION = 7;

export const COMMUNICATION_EVENT_KINDS = [
  "message_created",
  "message_edited",
  "message_removed",
  "content_expired",
  "reaction_changed",
  "pins_changed",
  "record_created",
  "record_revised",
  "record_response",
  "request_published",
  "membership_changed",
  "policy_changed",
  "call_started",
  "call_ended",
  "call_missed",
  "work_linked",
  "work_actions_declared",
  "expense_linked",
  "selected_content_exported",
  // T028: call control kinds (hints and replay only; never inbox or push).
  "call_state_changed",
  "call_invitation_changed",
  // T036: meeting series/occurrence changes and occurrence reminders.
  "meeting_updated",
  "meeting_reminder",
  "meeting_invitation",
  // T038: someone waits in a meeting's lobby (addressed to the host only).
  "meeting_lobby",
  // T034: huddle / voice room roster, session or definition changed (room
  // audience; hints and replay only, sessions ring nobody).
  "call_session_changed",
  // T043: a stage request, invitation or webinar question changed (only the
  // moderators and the person concerned; hints and replay only).
  "call_stage_changed",
  // T044: a call recording changed state or consent (hints and replay only).
  "call_recording_changed",
  // T045: captions started, ended, or consent or transcript changed.
  "call_captions_changed",
] as const;

export type CommunicationEventKind = (typeof COMMUNICATION_EVENT_KINDS)[number];

/** Stream-level instruction: the client must discard cached state and reload. */
export const REFETCH_REQUIRED = "refetch_required";

/** Transport hints on the stream that are not domain events. */
export const STREAM_HINT_KINDS: readonly string[] = ["ready", "changed"];

/**
 * Realtime v2 (T015): the company/device socket at
 * /api/companies/{cid}/connect/v2/stream. Frames carry "v": 2 and a "type";
 * the Go mirror is realtimeV2FrameTypes (TestRealtimeFrameTypesMatchSharedRegistry).
 * These are transport frames, not event kinds: the event schema version is unchanged.
 */
export const REALTIME_PROTOCOL_VERSION = 2;
export const REALTIME_V2_FRAME_TYPES = [
  "hello",
  "subscribe",
  "unsubscribe",
  "subscribed",
  "ready",
  "hint",
  "refetch_required",
  "revoked",
  "ping",
  "pong",
  "error",
  // T017.04: per-user read and receipt revisions (IDs never included).
  "sync",
  // T025: ephemeral presence and typing (never in the event log or replay).
  "presence",
  "presence_subscribe",
  "typing",
  // T040: meeting live changes and reactions (ephemeral, never stored).
  "meeting_live",
  // T033: the user's call moved to another of their devices (own sockets only).
  "call_moved",
  // T039: a meeting moderation action that affects this user (ids and an
  // action only; the state is re-read over HTTP).
  "moderation",
  // T045: a live caption was stored (IDs and a sequence, never words).
  "captions",
] as const;

/** Inbox projections derived from a registered event (message_created + mention). */
export const DERIVED_INBOX_KINDS: readonly string[] = ["message_mention"];

const known = new Set<string>(COMMUNICATION_EVENT_KINDS);

export function isKnownCommunicationEventKind(kind: string): kind is CommunicationEventKind {
  return known.has(kind);
}

/** Every call lifecycle transition, terminal ones included, invalidates call state. */
export const CALL_EVENT_KINDS: readonly CommunicationEventKind[] = [
  "call_started",
  "call_ended",
  "call_missed",
  "call_state_changed",
  "call_invitation_changed",
  "call_session_changed",
  "call_stage_changed",
  "call_recording_changed",
  "call_captions_changed",
];

export function isCallEventKind(kind: string | undefined): boolean {
  return !!kind && (CALL_EVENT_KINDS as readonly string[]).includes(kind);
}

/** Structured records and message changes that alter attention/work views. */
export const ATTENTION_EVENT_KINDS: readonly CommunicationEventKind[] = [
  "record_created",
  "record_revised",
  "record_response",
  "message_edited",
  "message_removed",
];

export const WORK_EVENT_KINDS: readonly CommunicationEventKind[] = [
  "work_linked",
  "work_actions_declared",
  "request_published",
];

export const FINANCE_EVENT_KINDS: readonly CommunicationEventKind[] = ["expense_linked"];

/** Access or policy changes: every derived view must be reloaded. */
export const FULL_RESYNC_EVENT_KINDS: readonly string[] = ["membership_changed", "policy_changed", REFETCH_REQUIRED];

/**
 * An event kind this client does not recognise (newer server, renamed kind).
 * Clients must resynchronise conservatively instead of ignoring it (T010.04).
 */
export function requiresSafeResync(kind: string | undefined): boolean {
  if (!kind || STREAM_HINT_KINDS.includes(kind) || DERIVED_INBOX_KINDS.includes(kind)) return false;
  return kind === REFETCH_REQUIRED || !known.has(kind);
}
