// T039: host roles and moderation, shared by web and mobile.
//
// The server is the authority: every action is checked, audited and enforced
// there (new call grants carry only the permitted sources and the change is
// pushed to the call provider). This module only decides what to offer.
//
// Roles are per meeting occurrence: the host (the organizer by default), the
// co-hosts the host promoted, and participants. Guests are never promoted.
// Nobody can unmute someone else: a moderator mutes, or asks a muted person
// to unmute, and only that person turns their microphone back on.

export type MeetingRole = "host" | "cohost" | "participant" | "none";
export type ModerationTargetKind = "member" | "guest";

export type ModerationAction =
  | "promote_cohost"
  | "demote_cohost"
  | "transfer_host"
  | "claim_host"
  | "mute"
  | "mute_all"
  | "set_allow_unmute"
  | "request_unmute"
  | "stop_video"
  | "stop_share"
  | "allow_share"
  | "request_share"
  | "remove"
  | "readmit"
  | "lock"
  | "end_for_all"
  | "admit_guest"
  | "deny_guest"
  | "unmute_self"
  | "start_video_self";

export interface ModerationParticipant {
  kind: ModerationTargetKind;
  id: string;
  name: string;
  role: MeetingRole;
  guest: boolean;
  audioMuted: boolean;
  unmuteAllowed: boolean;
  videoStopped: boolean;
  shareStopped: boolean;
  removed: boolean;
  inCall: boolean;
  /** Live provider identities (opaque), to match a call tile to the person. */
  identities: string[];
  /** What a guest typed as its company (guests only). */
  company?: string;
}

export interface ModerationMe {
  role: MeetingRole;
  canModerate: boolean;
  canManageRoles: boolean;
  canEndForAll: boolean;
  canRecord: boolean;
  canClaimHost: boolean;
  canUnmute: boolean;
  audioMuted: boolean;
  videoStopped: boolean;
  shareStopped: boolean;
  /** In a large meeting: hears and sees only, until the host lets them speak. */
  listener?: boolean;
  removed: boolean;
  unmuteRequested: boolean;
}

export interface ModerationState {
  meetingId: string;
  occurrenceId: string;
  callId: string;
  hostId: string;
  hostAvailable: boolean;
  locked: boolean;
  audioLocked: boolean;
  allowUnmute: boolean;
  ended: boolean;
  version: number;
  me: ModerationMe;
  participants: ModerationParticipant[];
}

/** A meeting guest's own moderation state (in its session view). */
export interface GuestModeration {
  audioMuted: boolean;
  canUnmute: boolean;
  videoStopped: boolean;
  shareStopped: boolean;
  listener?: boolean;
  unmuteRequested: boolean;
  locked: boolean;
  ended: boolean;
}

const enc = encodeURIComponent;
export const moderationPaths = {
  state: (company: string, meeting: string, occurrence: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/occurrences/${enc(occurrence)}/moderation`,
  organizer: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/organizer`,
  guestMedia: "/meeting-guest/media",
};

/** The request body of one moderation action. */
export function moderationRequest(
  action: ModerationAction,
  options: { target?: Pick<ModerationParticipant, "kind" | "id">; allowUnmute?: boolean; locked?: boolean; expectedVersion?: number } = {},
): Record<string, unknown> {
  const body: Record<string, unknown> = { action };
  if (options.target) {
    body.targetKind = options.target.kind;
    body.targetId = options.target.id;
  }
  if (options.allowUnmute !== undefined) body.allowUnmute = options.allowUnmute;
  if (options.locked !== undefined) body.locked = options.locked;
  if (options.expectedVersion !== undefined) body.expectedVersion = options.expectedVersion;
  return body;
}

const ROLES: readonly MeetingRole[] = ["host", "cohost", "participant", "none"];
const bool = (v: unknown) => v === true;
const str = (v: unknown) => (typeof v === "string" ? v : "");

function parseParticipant(raw: unknown): ModerationParticipant | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const kind = p.kind === "guest" ? "guest" : p.kind === "member" ? "member" : null;
  if (!kind || !str(p.id)) return null;
  // A guest is never shown with a role above participant, whatever arrives.
  const role = kind === "guest" ? "participant" : ROLES.includes(p.role as MeetingRole) ? (p.role as MeetingRole) : "participant";
  return {
    kind,
    id: str(p.id),
    name: str(p.name) || (kind === "guest" ? "Guest" : "Member"),
    role,
    guest: kind === "guest",
    audioMuted: bool(p.audioMuted),
    unmuteAllowed: bool(p.unmuteAllowed),
    videoStopped: bool(p.videoStopped),
    shareStopped: bool(p.shareStopped),
    removed: bool(p.removed),
    inCall: bool(p.inCall),
    identities: Array.isArray(p.identities) ? p.identities.filter((i): i is string => typeof i === "string") : [],
    ...(kind === "guest" && str(p.company) ? { company: str(p.company) } : {}),
  };
}

const NO_ME: ModerationMe = {
  role: "none",
  canModerate: false,
  canManageRoles: false,
  canEndForAll: false,
  canRecord: false,
  canClaimHost: false,
  canUnmute: false,
  audioMuted: false,
  videoStopped: false,
  shareStopped: false,
  removed: false,
  unmuteRequested: false,
};

/** Reads GET …/moderation, or the `moderation` of an action's answer. */
export function parseModerationState(raw: unknown): ModerationState | null {
  if (!raw || typeof raw !== "object") return null;
  let v = raw as Record<string, unknown>;
  if (v.moderation && typeof v.moderation === "object") v = v.moderation as Record<string, unknown>;
  if (!str(v.meetingId) || !str(v.occurrenceId)) return null;
  const me = (v.me && typeof v.me === "object" ? v.me : {}) as Record<string, unknown>;
  const role = ROLES.includes(me.role as MeetingRole) ? (me.role as MeetingRole) : "none";
  return {
    meetingId: str(v.meetingId),
    occurrenceId: str(v.occurrenceId),
    callId: str(v.callId),
    hostId: str(v.hostId),
    hostAvailable: v.hostAvailable !== false,
    locked: bool(v.locked),
    audioLocked: bool(v.audioLocked),
    allowUnmute: !bool(v.audioLocked),
    ended: bool(v.ended),
    version: Number.isSafeInteger(v.version) ? (v.version as number) : 0,
    me: {
      ...NO_ME,
      role,
      canModerate: bool(me.canModerate),
      canManageRoles: bool(me.canManageRoles),
      canEndForAll: bool(me.canEndForAll),
      canRecord: bool(me.canRecord),
      canClaimHost: bool(me.canClaimHost),
      canUnmute: bool(me.canUnmute),
      audioMuted: bool(me.audioMuted),
      videoStopped: bool(me.videoStopped),
      shareStopped: bool(me.shareStopped),
      ...(me.listener === true && { listener: true }),
      removed: bool(me.removed),
      unmuteRequested: bool(me.unmuteRequested),
    },
    participants: (Array.isArray(v.participants) ? v.participants : []).map(parseParticipant).filter((p): p is ModerationParticipant => !!p),
  };
}

export function parseGuestModeration(raw: unknown): GuestModeration {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    audioMuted: bool(v.audioMuted),
    canUnmute: v.canUnmute !== false,
    videoStopped: bool(v.videoStopped),
    shareStopped: bool(v.shareStopped),
    ...(v.listener === true && { listener: true }),
    unmuteRequested: bool(v.unmuteRequested),
    locked: bool(v.locked),
    ended: bool(v.ended),
  };
}

export interface OfferedAction {
  action: ModerationAction;
  label: string;
  /** Needs a confirmation before it is sent. */
  confirm?: string;
}

/**
 * The actions to offer on one participant. Mirrors the server: moderators act
 * on participants (the host also on co-hosts), nobody acts on the host, only
 * the host changes roles, and there is never an "unmute" for someone else.
 */
export function participantActions(me: ModerationMe, p: ModerationParticipant, selfId: string): OfferedAction[] {
  if (!me.canModerate || p.role === "host") return [];
  const self = p.kind === "member" && p.id === selfId;
  const out: OfferedAction[] = [];
  if (p.removed) {
    if (p.kind === "member") out.push({ action: "readmit", label: "Let back in" });
    return out;
  }
  if (p.role === "cohost" && me.role !== "host") {
    if (self) out.push({ action: "demote_cohost", label: "Step down as co-host" });
    return out;
  }
  if (!p.audioMuted) out.push({ action: "mute", label: "Mute" });
  else if (!p.unmuteAllowed) out.push({ action: "request_unmute", label: "Ask to unmute" });
  if (!p.videoStopped) out.push({ action: "stop_video", label: "Stop video" });
  out.push(p.shareStopped ? { action: "allow_share", label: "Allow screen share" } : { action: "stop_share", label: "Stop screen share" });
  if (me.canManageRoles && p.kind === "member" && !self) {
    out.push(p.role === "cohost" ? { action: "demote_cohost", label: "Remove co-host" } : { action: "promote_cohost", label: "Make co-host" });
    out.push({ action: "transfer_host", label: "Make host", confirm: `Make ${p.name} the host? You become a participant.` });
  }
  if (!self) out.push({ action: "remove", label: "Remove from meeting", confirm: `Remove ${p.name} from this meeting? They cannot rejoin unless let back in.` });
  return out;
}

/** Meeting-wide actions for the current person. */
export function meetingActions(state: ModerationState): OfferedAction[] {
  const out: OfferedAction[] = [];
  if (state.ended) return out;
  if (state.me.canClaimHost) out.push({ action: "claim_host", label: "Take over as host" });
  if (state.me.canModerate) {
    out.push({ action: "mute_all", label: "Mute everyone" });
    out.push({ action: "set_allow_unmute", label: state.allowUnmute ? "Don't let people unmute" : "Let people unmute" });
    out.push({ action: "lock", label: state.locked ? "Unlock meeting" : "Lock meeting" });
  }
  if (state.me.canEndForAll) out.push({ action: "end_for_all", label: "End meeting for all", confirm: "End this meeting for everyone?" });
  return out;
}

/** What to tell the person a realtime moderation frame is about. */
export function moderationNoticeText(action: string): string {
  switch (action) {
    case "muted":
    case "muted_all":
      return "A host muted you. Unmute when you are ready.";
    case "unmute_requested":
      return "A host asks you to unmute.";
    case "unmute_policy_changed":
      return "The host changed who may unmute.";
    case "video_stopped":
      return "A host stopped your video.";
    case "share_stopped":
      return "A host stopped your screen share.";
    case "share_allowed":
      return "You may share your screen again.";
    case "share_requested":
      return "A host asks you to present.";
    case "removed":
      return "A host removed you from this meeting.";
    case "readmitted":
      return "A host let you back into this meeting.";
    case "cohost_promoted":
      return "You are now a co-host.";
    case "cohost_demoted":
      return "You are no longer a co-host.";
    case "host_transferred":
      return "The host role changed.";
    case "host_claimed":
      return "Someone took over as host while you were away.";
    case "ended_for_all":
      return "The host ended this meeting for everyone.";
    default:
      return "The meeting's controls changed.";
  }
}

/**
 * How often a device reads the controls again. A notice for this person comes at once in any case, so this is only for
 * the list of the others. With hundreds of people everybody would read hundreds of names: there only the hosts read often.
 */
export function moderationRefreshMs(state: Pick<ModerationState, "participants" | "me"> | null | undefined): number {
  if (!state || state.participants.length <= 50) return 5_000;
  return state.me.canModerate ? 10_000 : 30_000;
}

/** The meeting-wide microphone rule, as people see it. */
export function audioLockText(state: Pick<ModerationState, "audioLocked">): string {
  return state.audioLocked ? "Participants cannot unmute themselves" : "";
}

export function roleLabel(role: MeetingRole): string {
  if (role === "host") return "Host";
  if (role === "cohost") return "Co-host";
  return "";
}

export function moderationErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "host_only":
      return "Only the host can do this.";
    case "participant_not_present":
      return "This person is not in the meeting. Give them a role once they have joined.";
    case "participant_removed":
      return "This person was removed from the meeting. Let them back in first.";
    case "moderator_only":
      return "Only the host or a co-host can do this.";
    case "target_is_host":
      return "Nobody can do this to the host.";
    case "guest_not_promotable":
      return "Guests cannot be made a host or co-host.";
    case "unmute_locked":
      return "The host has not allowed participants to unmute.";
    case "meeting_removed":
      return "A host removed you from this meeting.";
    case "meeting_locked":
      return "The host locked this meeting.";
    case "meeting_ended":
      return "The host ended this meeting for everyone.";
    case "host_present":
      return "The host is still here. Ask them to hand over.";
    case "cohost_present":
      return "A co-host is in the call and can take over as host.";
    case "claimer_not_present":
      return "Join the call first, then take over as host.";
    case "guest_already_admitted":
      return "Someone already let this guest in. Remove them from the meeting instead.";
    case "claim_not_allowed":
    case "takeover_not_allowed":
      return "Only a co-host or a room admin can take over.";
    case "participant_ineligible":
      return "This person cannot host calls in this room.";
    case "share_not_in_call":
      return "This person is not in the call.";
    case "share_not_allowed":
      return "This person may not present in this call. Allow screen share first.";
    case "share_request_limited":
      return "You just asked this person. Wait a moment before you ask again.";
    default:
      return fallback;
  }
}
