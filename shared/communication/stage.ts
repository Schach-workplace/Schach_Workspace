// Stage channels and webinar mode on the client (Connect 2.0 T043).
//
// The backend (backend/platform/call_stage.go, call_webinar.go) is
// authoritative: it decides who may publish, in the join token and at the
// media server. This module holds what both clients share: the shapes, read
// defensively, which controls a person gets, and the rule that nobody's
// microphone is ever opened by someone else. A person who becomes a speaker
// stays muted until they turn the microphone on themselves.

export type StageRole = "speaker" | "listener";
export type StageRequest = "" | "requested" | "invited";

export interface StagePerson {
  userId: string;
  revision: number;
  requestedAt?: string;
}

export interface StageMe {
  joined: boolean;
  role: StageRole;
  request: StageRequest;
  revision: number;
  moderator: boolean;
  /** What this person may publish now (token vocabulary). */
  sources: string[];
  /** The media server confirmed the current role of this device. */
  applied: boolean;
}

/** GET /api/companies/{cid}/calls/{call}/stage */
export interface StageView {
  callId: string;
  me: StageMe;
  speakers: StagePerson[];
  audience: number;
  audienceCap: number;
  /** Moderators only. */
  requests: StagePerson[];
  invited: StagePerson[];
  listeners: string[];
  /** Moderators only: listeners past the limit (they stay; new ones wait). */
  overLimit: number;
}

/** GET /api/companies/{cid}/calls/{call}/stage/listeners?q=&after= */
export interface StageListeners {
  listeners: { userId: string; name: string }[];
  next: string;
}

/**
 * The largest audience a moderator can choose. The server enforces it
 * (maxStageAudienceCap); it is the largest audience the load scenario has passed.
 */
export const STAGE_MAX_AUDIENCE = 39;

export type StageAction =
  | "request"
  | "cancel_request"
  | "accept_invite"
  | "decline_invite"
  | "step_down"
  | "take_stage"
  | "approve"
  | "decline"
  | "invite"
  | "withdraw_invite"
  | "demote";

/** While a stage is open on screen it is re-read this often (hints are faster). */
export const STAGE_REFRESH_MS = 10_000;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const count = (value: unknown) => (typeof value === "number" && value > 0 ? Math.floor(value) : 0);

function people(value: unknown): StagePerson[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item?.userId === "string" && item.userId)
    .map((item) => ({
      userId: item.userId,
      revision: count(item.revision),
      ...(typeof item.requestedAt === "string" ? { requestedAt: item.requestedAt } : {}),
    }));
}

/**
 * The server's stage, read fail closed: anything missing or unknown makes the
 * person a listener without moderation.
 */
export function normalizeStage(raw: unknown): StageView | null {
  const view = raw as { callId?: unknown; me?: Record<string, unknown> } & Record<string, unknown>;
  if (!view || typeof view !== "object" || typeof view.callId !== "string" || !view.callId) return null;
  const me = view.me ?? {};
  const speaker = me.role === "speaker";
  return {
    callId: view.callId,
    me: {
      joined: me.joined === true,
      role: speaker ? "speaker" : "listener",
      request: !speaker && (me.request === "requested" || me.request === "invited") ? me.request : "",
      revision: count(me.revision),
      moderator: me.moderator === true,
      sources: speaker ? strings(me.sources) : [],
      applied: me.applied === true,
    },
    speakers: people(view.speakers),
    audience: count(view.audience),
    audienceCap: count(view.audienceCap),
    requests: people(view.requests),
    invited: people(view.invited),
    listeners: strings(view.listeners),
    overLimit: me.moderator === true ? count(view.overLimit) : 0,
  };
}

/** The controls the person gets for their own place on the stage. */
export function stageOwnActions(me: StageMe): { action: StageAction; label: string; primary?: boolean }[] {
  if (me.role === "speaker") return [{ action: "step_down", label: "Leave the stage" }];
  if (me.request === "invited")
    return [
      { action: "accept_invite", label: "Accept and join the stage", primary: true },
      { action: "decline_invite", label: "Decline" },
    ];
  if (me.moderator) return [{ action: "take_stage", label: "Join the stage", primary: true }];
  if (me.request === "requested") return [{ action: "cancel_request", label: "Withdraw request" }];
  return [{ action: "request", label: "Ask to speak", primary: true }];
}

/** What the person's place on the stage means, for the status line. */
export function stageStatus(me: StageMe, microphoneOn: boolean): string {
  if (me.role === "speaker") {
    if (!me.applied) return "You are joining the stage…";
    return microphoneOn ? "You are on stage and your microphone is on." : "You are on stage. Your microphone is off until you turn it on.";
  }
  if (me.request === "invited") return "A moderator invited you to speak. Nobody hears you until you accept and turn your microphone on.";
  if (me.request === "requested") return "You asked to speak. A moderator will decide.";
  return "You are listening. Nobody can hear you.";
}

/**
 * Whether the microphone control may be offered: the server says speaker and
 * the media server has not withdrawn the right (`canPublish` of the local
 * participant; undefined while unknown).
 */
export function stageMaySpeak(view: StageView | null, canPublish: boolean | undefined): boolean {
  return !!view && view.me.role === "speaker" && view.me.sources.includes("microphone") && canPublish === true;
}

export interface StageRoomLike {
  localParticipant?: {
    setMicrophoneEnabled?: (enabled: boolean) => Promise<unknown>;
    setCameraEnabled?: (enabled: boolean) => Promise<unknown>;
    setScreenShareEnabled?: (enabled: boolean) => Promise<unknown>;
  };
}

/**
 * Stops capture on this device when the person leaves the stage. The server
 * has already withdrawn the right; this turns the microphone and camera off
 * here too. It never turns anything on.
 */
export async function silenceStageDevice(room: StageRoomLike | undefined): Promise<void> {
  const local = room?.localParticipant;
  if (!local) return;
  await Promise.all(
    [local.setMicrophoneEnabled, local.setCameraEnabled, local.setScreenShareEnabled].map((set) =>
      Promise.resolve()
        .then(() => set?.call(local, false))
        .catch(() => undefined),
    ),
  );
}

/** The moderators' notice while the audience is over its limit, or "". */
export function stageOverLimitNotice(view: Pick<StageView, "overLimit">): string {
  if (view.overLimit <= 0) return "";
  return `The audience is ${view.overLimit} over its limit. Nobody is removed, but new listeners cannot join until there is room.`;
}

/** The rejoin was refused because another tab of this browser is on the stage. */
export function joinedInAnotherTab(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "joined_in_another_tab";
}

/** At most this many automatic rejoins in this time, then the call is left. */
export const STAGE_REJOIN_LIMIT = 3;
export const STAGE_REJOIN_WINDOW_MS = 60_000;

/**
 * A stage connection can end because the person's role changed: the server
 * refuses a token with more publish rights than they have now, and it ends a
 * connection whose demotion the media server did not confirm. The client then
 * takes a fresh token, which carries the current rights, and connects again.
 * The token request itself says whether the person may still be there (ended,
 * removed and answered elsewhere are refused), and this bounds the retries.
 */
export function createStageRejoins(now: () => number = () => Date.now()) {
  let attempts: number[] = [];
  return {
    allow(): boolean {
      const at = now();
      attempts = attempts.filter((time) => at - time < STAGE_REJOIN_WINDOW_MS);
      if (attempts.length >= STAGE_REJOIN_LIMIT) return false;
      attempts.push(at);
      return true;
    },
  };
}

/** "12 of 100 listening" */
export function stageAudienceLabel(view: Pick<StageView, "audience" | "audienceCap">): string {
  return view.audienceCap > 0 ? `${view.audience} of ${view.audienceCap} listening` : `${view.audience} listening`;
}

// ---------------------------------------------------------------------------
// Webinar

export interface Webinar {
  id: string;
  title: string;
  description: string;
  startsAt: string;
  registrationRequired: boolean;
  questionsOpen: boolean;
  state: "open" | "closed" | "cancelled" | string;
  version: number;
}

/** GET /api/companies/{cid}/conversations/{id}/webinar */
export interface WebinarState {
  webinar: Webinar | null;
  canManage: boolean;
  canRegister: boolean;
  registered: boolean;
  full: boolean;
  /** Hosts only. */
  registrations?: number;
  audienceCap?: number;
}

export interface WebinarQuestion {
  id: string;
  authorId: string;
  body: string;
  state: "pending" | "approved" | "answered" | "dismissed";
  createdAt?: string;
}

export interface WebinarRegistration {
  userId: string;
  note: string;
  createdAt?: string;
}

export function webinarPath(conversation: string): string {
  return `/conversations/${conversation}/webinar`;
}

export function normalizeWebinar(raw: unknown): WebinarState | null {
  const state = raw as Partial<WebinarState> | null;
  if (!state || typeof state !== "object") return null;
  const webinar = state.webinar && typeof state.webinar.id === "string" ? state.webinar : null;
  const canManage = state.canManage === true;
  return {
    webinar,
    canManage,
    canRegister: !!webinar && state.canRegister === true,
    registered: !!webinar && state.registered === true,
    full: state.full === true,
    ...(canManage ? { registrations: count(state.registrations), audienceCap: count(state.audienceCap) } : {}),
  };
}

/** What the registration button does now, or why there is none. */
export function webinarRegistration(state: WebinarState): { action: "register" | "withdraw" | null; text: string } {
  if (!state.webinar || state.webinar.state !== "open") return { action: null, text: "This webinar is closed." };
  if (state.registered) return { action: "withdraw", text: "You are registered." };
  if (!state.canRegister) return { action: null, text: "You cannot register in this room." };
  if (state.full) return { action: null, text: "All places are taken." };
  return {
    action: "register",
    text: state.webinar.registrationRequired ? "Register to join. Only the hosts see your registration." : "Registration is optional. Only the hosts see it.",
  };
}

export const questionStateLabel: Record<string, string> = {
  pending: "Waiting for a host",
  approved: "Open",
  answered: "Answered",
  dismissed: "Not selected",
};

/** The host's choices for a question in its current state. */
export function questionActions(state: string): { state: "approved" | "answered" | "dismissed"; label: string }[] {
  const all = [
    { state: "approved", label: "Show to everyone" },
    { state: "answered", label: "Mark answered" },
    { state: "dismissed", label: "Dismiss" },
  ] as const;
  return all.filter((choice) => choice.state !== state);
}
