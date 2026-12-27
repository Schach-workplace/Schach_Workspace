// T039: what the person may publish in a meeting call, and joining again when
// their permissions changed, shared by web and mobile.
//
// The server refuses a call token that allows more than its holder may now
// publish (a host muted them after it was issued): 403 call_token_outdated
// at the call transport. The client then asks for a fresh token and joins
// again by itself, so a muted person is back in the call, muted.

export type PublishSource = "microphone" | "camera" | "screen_share" | "screen_share_audio";

/** The `meeting` of a call token answer (absent: not a meeting call). */
export interface CallMeeting {
  meetingId: string;
  occurrenceId: string;
  publishSources: string[];
}

export function parseCallMeeting(raw: unknown): CallMeeting | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof v.meetingId !== "string" || typeof v.occurrenceId !== "string" || !v.meetingId || !v.occurrenceId) return null;
  return {
    meetingId: v.meetingId,
    occurrenceId: v.occurrenceId,
    publishSources: Array.isArray(v.publishSources) ? v.publishSources.filter((s): s is string => typeof s === "string") : [],
  };
}

/**
 * Whether the token just issued may publish source: what to switch on when
 * joining. Without a list (older servers, calls outside a meeting) everything.
 */
export function tokenMayPublish(publishSources: unknown, source: PublishSource): boolean {
  return !Array.isArray(publishSources) || publishSources.includes(source);
}

// LiveKit protocol values (TrackSource, DisconnectReason).
const SOURCE_NUMBER: Record<PublishSource, number> = { camera: 1, microphone: 2, screen_share: 3, screen_share_audio: 4 };
const USER_REJECTED = 12;

/**
 * Whether the live participant may publish source now (LiveKit's
 * participant permissions; an empty list means every source).
 */
export function mayPublishNow(permissions: { canPublish?: boolean; canPublishSources?: readonly number[] } | undefined, source: PublishSource): boolean {
  if (!permissions?.canPublish) return false;
  const list = permissions.canPublishSources ?? [];
  return list.length === 0 || list.includes(SOURCE_NUMBER[source]);
}

/**
 * Whether a disconnect may mean "this token is no longer good": the join was
 * refused, or a reconnect was (LiveKit then gives no reason). Leaving,
 * removal, the end of the call and a join elsewhere carry their own reason.
 */
export function disconnectMayRejoin(reason: number | undefined): boolean {
  return reason === undefined || reason === USER_REJECTED;
}

/** At most `limit` automatic joins per `windowMs`, so a refusal never loops. */
export function createRejoinBudget(limit = 3, windowMs = 60_000, now: () => number = Date.now) {
  let used: number[] = [];
  return {
    take(): boolean {
      const at = now();
      used = used.filter((t) => at - t < windowMs);
      if (used.length >= limit) return false;
      used.push(at);
      return true;
    },
  };
}

export interface OwnRestrictions {
  audioMuted: boolean;
  canUnmute: boolean;
  unmuteRequested: boolean;
  videoStopped: boolean;
  shareStopped?: boolean;
  /** The server limits the speakers (MEETING_FREE_SPEAKERS) and this person came in after them: hears and sees, and speaks when the host allows it. */
  listener?: boolean;
}

export const LISTENER_TEXT = "Many people are here, so you listen. Raise your hand to speak.";

export type RestoreAction = "unmute_self" | "start_video_self";

/** What to tell a restricted person during the call, and the way out, if any. */
export function ownRestrictions(me: OwnRestrictions | null | undefined): { key: string; text: string; action?: RestoreAction; label?: string }[] {
  if (!me) return [];
  if (me.listener) return [{ key: "listener", text: LISTENER_TEXT }];
  const out: { key: string; text: string; action?: RestoreAction; label?: string }[] = [];
  if (me.audioMuted) {
    const text = me.unmuteRequested ? "The host asks you to unmute." : "The host muted you.";
    if (me.canUnmute) out.push({ key: "audio", text, action: "unmute_self", label: "Unmute me" });
    else out.push({ key: "audio", text: `${text} The host has not allowed participants to unmute.` });
  }
  if (me.videoStopped) out.push({ key: "video", text: "The host stopped your video.", action: "start_video_self", label: "Start my video" });
  if (me.shareStopped) out.push({ key: "share", text: "The host stopped your screen share." });
  return out;
}
