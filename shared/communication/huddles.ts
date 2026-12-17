// Huddles and persistent voice rooms on the client (Connect 2.0 T034).
//
// The backend (backend/platform/call_sessions.go) is authoritative: a session
// is a T028 call with a mode ("huddle" or "voice_room") that rings nobody.
// Clients read GET .../conversations/{id}/huddle for the voice room, the
// roster and the occupied badge, join with POST .../huddle then the ordinary
// T028 /token (lifecycle reports included), and leave with the T028 "left"
// report. This module holds what both clients share: the shapes, the badge,
// the join flow and the push-to-talk seam (T034.04).

export type CallMode = "" | "huddle" | "voice_room";

export interface HuddleCall {
  id: string;
  kind: string;
  state: string;
  version: number;
  createdBy?: string;
  phase?: string;
  endReason?: string;
  mode?: CallMode | string;
  voiceRoomId?: string;
  sessionGeneration?: number;
  threadRootId?: string;
  /** T043: a stage session (people join as muted listeners). */
  stage?: boolean;
}

export interface VoiceRoom {
  id: string;
  conversationId: string;
  name: string;
  kind: "audio" | "video" | string;
  state: "open" | "archived" | string;
  threadRootId: string;
  generation: number;
  version: number;
  createdBy: string;
  createdAt?: string;
  updatedAt?: string;
  /** T043: the room is a stage with an audience of at most audienceCap. */
  stage?: boolean;
  audienceCap?: number;
}

export interface HuddleRosterEntry {
  userId: string;
  state: string;
  since?: string | null;
}

export interface HuddleSession {
  call: HuddleCall;
  roster: HuddleRosterEntry[];
  occupied: number;
  joined: boolean;
}

/** GET /api/companies/{cid}/conversations/{id}/huddle */
export interface HuddleState {
  voiceRoom: VoiceRoom | null;
  session: HuddleSession | null;
  canJoin: boolean;
  canManage: boolean;
}

/** POST /api/companies/{cid}/conversations/{id}/huddle */
export interface HuddleStart {
  call: HuddleCall;
  created: boolean;
  voiceRoom: VoiceRoom | null;
}

/** A huddle or voice room session (rings nobody), not a ringing call. */
export function isSessionCall(call: { mode?: string } | null | undefined): boolean {
  return !!call?.mode;
}

/** The room's title for its session: the voice room name, or "Huddle". */
export function huddleTitle(state: Pick<HuddleState, "voiceRoom"> | null | undefined): string {
  return state?.voiceRoom?.name || "Huddle";
}

/**
 * The occupied badge: shown only while somebody is in the active session.
 * The count comes from the server's roster (present people only).
 */
export function huddleBadge(
  state: Pick<HuddleState, "session" | "voiceRoom"> | null | undefined,
): { occupied: number; label: string } | null {
  const occupied = state?.session?.occupied ?? 0;
  if (!state?.session || occupied <= 0) return null;
  const where = state.voiceRoom ? `in ${state.voiceRoom.name}` : "in the huddle";
  return { occupied, label: `${occupied} ${occupied === 1 ? "person" : "people"} ${where}` };
}

/** "Alice, Bob and 2 others": the roster for a badge or a card. */
export function rosterSummary(
  roster: readonly HuddleRosterEntry[] | undefined,
  nameOf: (userId: string) => string,
  limit = 3,
): string {
  const names = (roster ?? []).map((entry) => nameOf(entry.userId) || "Someone");
  if (names.length <= limit) {
    if (names.length <= 1) return names.join("");
    return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }
  const rest = names.length - limit;
  return `${names.slice(0, limit).join(", ")} and ${rest} other${rest === 1 ? "" : "s"}`;
}

export interface HuddleJoinApi<T> {
  start(body: HuddleJoinOptions): Promise<HuddleStart>;
  /** The T028 join token for this device (lifecycle reports declared). */
  token(callId: string, body: { deviceId: string; lifecycleReports: true; stage?: true }): Promise<T>;
}

/**
 * `stage` declares that this client knows stages (T043: it joins muted and
 * publishes only as a speaker). It is sent only for a stage, because older
 * servers refuse unknown fields.
 */
export interface HuddleJoinOptions {
  kind?: "audio" | "video";
  startThread?: boolean;
  stage?: true;
}

const errorCodeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;

/** Answers meaning the room is busy right now: try again in a moment. */
const BUSY_CODES: readonly unknown[] = ["stage_busy", "call_busy"];
const BUSY_TRIES = 8;

/**
 * Repeats a join request while the server says the room is busy (T043). The
 * wait grows and is spread at random, so the people who were turned away
 * together do not come back together.
 */
export async function retryWhileBusy<T>(
  request: () => Promise<T>,
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: () => number = Math.random,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      if (attempt >= BUSY_TRIES || !BUSY_CODES.includes(errorCodeOf(error))) throw error;
      await wait(250 + random() * Math.min(8_000, 500 * 2 ** attempt));
    }
  }
}

/**
 * Joins the room's session, creating it for the first joiner: POST .../huddle
 * then the T028 /token. When the session ended between the two (the last
 * person left meanwhile), a new one is started once. When the room became a
 * stage since the caller last read it, the join is repeated as a stage join.
 */
export async function joinHuddle<T>(
  api: HuddleJoinApi<T>,
  deviceId: string,
  options: HuddleJoinOptions,
  isGone: (error: unknown) => boolean,
): Promise<{ start: HuddleStart; connection: T }> {
  const begin = async () => {
    try {
      return await retryWhileBusy(() => api.start(options));
    } catch (error) {
      if (options.stage || errorCodeOf(error) !== "stage_client_unsupported") throw error;
      options = { ...options, stage: true };
      return retryWhileBusy(() => api.start(options));
    }
  };
  for (let attempt = 0; ; attempt++) {
    const start = await begin();
    try {
      const connection = await retryWhileBusy(() =>
        api.token(start.call.id, {
          deviceId,
          lifecycleReports: true,
          ...(start.call.stage ? { stage: true as const } : {}),
        }),
      );
      return { start, connection };
    } catch (error) {
      if (attempt > 0 || !isGone(error)) throw error;
    }
  }
}

// ---------------------------------------------------------------------------
// Push-to-talk (T034.04): one capability function, one controller, and one
// input handler per platform (web keyboard hook, native hold button). The
// controller drives the microphone through PushToTalkMicrophone; the T032
// device-control layer supplies that at merge (see the T034 report).

/** Platforms as the device registry names them. */
export type CallClientPlatform = "web" | "ios" | "android";

export interface PushToTalkEnvironment {
  /** A web page on a touch-only device (no fine pointer, no keyboard). */
  touchOnly?: boolean;
}

export type PushToTalkInput = "keyboard" | "hold_button";

/**
 * How push-to-talk is operated on this platform, empty where it is not
 * supported:
 *  - web with a keyboard or fine pointer: hold Space, or hold the button;
 *  - web on a touch-only device: unsupported (mobile browsers cancel long
 *    presses for scrolling and selection, and suspend the page);
 *  - iOS and Android apps: hold the on-screen button while in the foreground
 *    (background push-to-talk needs the system push-to-talk services, which
 *    this release does not use);
 *  - anything else: unsupported (fail closed).
 */
export function pushToTalkInputs(platform: string, environment: PushToTalkEnvironment = {}): PushToTalkInput[] {
  switch (platform) {
    case "web":
      return environment.touchOnly ? [] : ["keyboard", "hold_button"];
    case "ios":
    case "android":
      return ["hold_button"];
  }
  return [];
}

/** Show push-to-talk only where the platform supports it. */
export function supportsPushToTalk(platform: string, environment: PushToTalkEnvironment = {}): boolean {
  return pushToTalkInputs(platform, environment).length > 0;
}

/** The web key held to talk (KeyboardEvent.code). */
export const PUSH_TO_TALK_KEY = "Space";

/** A keyboard event that operates push-to-talk (not typed into a field). */
export function isPushToTalkKey(event: {
  code?: string;
  repeat?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  target?: unknown;
}): boolean {
  if (event.code !== PUSH_TO_TALK_KEY || event.altKey || event.ctrlKey || event.metaKey) return false;
  const target = event.target as { tagName?: string; isContentEditable?: boolean } | null | undefined;
  const tag = target?.tagName?.toUpperCase();
  if (target?.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return false;
  return true;
}

/** The microphone switch push-to-talk drives (T032 provides it at merge). */
export interface PushToTalkMicrophone {
  setMicrophoneEnabled(enabled: boolean): Promise<unknown> | unknown;
}

export interface PushToTalkController {
  readonly enabled: boolean;
  readonly talking: boolean;
  /**
   * Turns push-to-talk on (the microphone is muted until a press) or off
   * (the microphone returns to `openMicrophone`).
   */
  setEnabled(enabled: boolean, openMicrophone?: boolean): Promise<void>;
  press(): Promise<void>;
  release(): Promise<void>;
  /** Releases a held press; nothing happens after this. */
  dispose(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

/**
 * One push-to-talk controller per call. Microphone changes are applied in
 * order (a quick press and release never leaves the microphone open), a
 * press while disabled does nothing, and a failed switch never throws into
 * the input handler.
 */
export function createPushToTalkController(microphone: PushToTalkMicrophone): PushToTalkController {
  let enabled = false;
  let talking = false;
  let disposed = false;
  let chain: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const apply = (on: boolean) => {
    chain = chain
      .then(() => microphone.setMicrophoneEnabled(on))
      .then(
        () => undefined,
        () => undefined,
      );
    return chain;
  };
  return {
    get enabled() {
      return enabled;
    },
    get talking() {
      return talking;
    },
    setEnabled(next, openMicrophone = true) {
      if (disposed || next === enabled) return chain;
      enabled = next;
      talking = false;
      notify();
      return apply(next ? false : openMicrophone);
    },
    press() {
      if (disposed || !enabled || talking) return chain;
      talking = true;
      notify();
      return apply(true);
    },
    release() {
      if (disposed || !enabled || !talking) return chain;
      talking = false;
      notify();
      return apply(false);
    },
    dispose() {
      if (disposed) return chain;
      const held = enabled && talking;
      talking = false;
      disposed = true;
      listeners.clear();
      return held ? apply(false) : chain;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
