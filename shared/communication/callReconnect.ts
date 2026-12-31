// Reconnect and device handoff (Connect 2.0 T033), shared by web and native.
//
// The provider SDK first tries to resume its own session. When it gives up
// (the room reports Disconnected for a reason other than a local leave or a
// closed room), the device asks the server for a new join grant on the SAME
// answer reservation (POST /calls/{call}/renew): nothing is reserved again
// and nobody rings. Attempts back off exponentially with jitter and stop at
// the server's reconnect grace. The server's answer decides the end:
// handed_off (the call moved to another of the person's devices: a quiet
// terminal reason, not a failure), call_ended, an expired reservation, or
// revoked access. A network change while waiting retries at once.
//
// Platform call integrations (Android ConnectionService, iOS CallKit) are
// reached only through NativeCallBridge; the no-op bridge is used until they
// are wired.

/** livekit.DisconnectReason values (plain numbers: no SDK import here). */
export const CALL_DISCONNECT_REASON = {
  UNKNOWN_REASON: 0,
  CLIENT_INITIATED: 1,
  DUPLICATE_IDENTITY: 2,
  SERVER_SHUTDOWN: 3,
  PARTICIPANT_REMOVED: 4,
  ROOM_DELETED: 5,
  STATE_MISMATCH: 6,
  JOIN_FAILURE: 7,
  MIGRATION: 8,
  SIGNAL_CLOSE: 9,
  ROOM_CLOSED: 10,
  CONNECTION_TIMEOUT: 14,
  MEDIA_FAILURE: 15,
} as const;

/** Renewal causes the server accepts (a closed list, never free text). */
export type CallRenewalCause =
  | "network_change"
  | "signal_lost"
  | "media_lost"
  | "relay_expired"
  | "removed"
  | "unknown";

export type CallDisconnectAction =
  | { action: "local" }
  | { action: "end" }
  | { action: "renew"; cause: CallRenewalCause };

/**
 * The reason of a drop. To build a lost connection again, LiveKit first says
 * goodbye to the server itself. On a slow phone the answer to that ends the
 * repair with "client initiated", although nobody left. That is a lost
 * connection without a reason, not the person's own leave.
 */
export function callDropReason(reason: number | undefined, reconnecting: boolean): number | undefined {
  return reconnecting && reason === CALL_DISCONNECT_REASON.CLIENT_INITIATED ? undefined : reason;
}

/** What a provider disconnect means for this device. */
export function callDisconnectAction(reason?: number): CallDisconnectAction {
  const r = CALL_DISCONNECT_REASON;
  switch (reason) {
    case r.CLIENT_INITIATED:
      return { action: "local" };
    case r.ROOM_DELETED:
    case r.ROOM_CLOSED:
      return { action: "end" };
    case r.PARTICIPANT_REMOVED:
    case r.DUPLICATE_IDENTITY:
      // Removed by the server: a handoff, a renewal elsewhere or revoked
      // access. The renewal answer tells which.
      return { action: "renew", cause: "removed" };
    case r.MEDIA_FAILURE:
      return { action: "renew", cause: "media_lost" };
    case r.SIGNAL_CLOSE:
    case r.CONNECTION_TIMEOUT:
    case r.JOIN_FAILURE:
      return { action: "renew", cause: "signal_lost" };
  }
  return { action: "renew", cause: "unknown" };
}

export interface CallReconnectPolicy {
  /** Delay of the second attempt. */
  baseMs: number;
  factor: number;
  /** Upper bound of one delay. */
  maxMs: number;
  /** Share of each delay that is random (0..1). */
  jitter: number;
  /** The server's reconnect grace: no attempt starts after it. */
  graceMs: number;
  /**
   * The first attempt waits a random 0..firstJitterMs (default 500): when a
   * provider or network outage drops many devices at once, their renewals
   * (each locking its call row) spread out instead of arriving together.
   */
  firstJitterMs?: number;
}

/** Bounded backoff: 0–0.5, ~0.5, ~1, ~2, ~4, ~8, ~8 … s, inside the 30 s grace. */
export const CALL_RECONNECT_POLICY: CallReconnectPolicy = {
  baseMs: 500,
  factor: 2,
  maxMs: 8000,
  jitter: 0.5,
  graceMs: 30000,
  firstJitterMs: 500,
};

/** The wait before attempt `attempt` (0-based): [0, firstJitterMs], then [cap/2, cap]. */
export function callRenewalDelay(
  attempt: number,
  random: () => number = Math.random,
  policy: CallReconnectPolicy = CALL_RECONNECT_POLICY,
): number {
  const r = Math.min(1, Math.max(0, random()));
  if (attempt <= 0) return Math.round((policy.firstJitterMs ?? 500) * r);
  const cap = Math.min(policy.maxMs, policy.baseMs * policy.factor ** (attempt - 1));
  return Math.round(cap * (1 - policy.jitter) + cap * policy.jitter * r);
}

/** Terminal outcomes of a reconnect or handoff for this device. */
export type CallReconnectEnd = "handed_off" | "ended" | "expired" | "denied";
export type CallRenewalOutcome = CallReconnectEnd | "retry";

/** Classifies a failed renewal from its HTTP status and error code. */
export function classifyCallRenewal(status?: number, code?: string): CallRenewalOutcome {
  switch (code) {
    case "handed_off":
      return "handed_off";
    case "call_ended":
    case "call_expired":
      return "ended";
    case "reconnect_expired":
    case "stale_reservation":
    case "renewal_limit":
    case "answered_elsewhere":
    case "validation":
      return "expired";
  }
  if (status === 404 || status === 403 || status === 401) return "denied";
  if (status === 410) return "ended";
  if (status === 400 || status === 409 || status === 422) return "expired";
  // Offline, timeouts, 5xx, unconfigured or busy: try again.
  return "retry";
}

/** Copy for the end of a reconnect (null: nothing to explain). */
export function callReconnectMessage(end: CallReconnectEnd): string {
  switch (end) {
    case "handed_off":
      return "This call moved to your other device.";
    case "ended":
      return "The call has ended.";
    case "expired":
      return "The connection was lost and could not be restored.";
    case "denied":
      return "You no longer have access to this call.";
  }
}

export type CallAudioRoute = "earpiece" | "speaker" | "bluetooth" | "wired" | "unknown";

/**
 * The seam to the platform call integration (T030 Android ConnectionService,
 * T031 iOS CallKit). Reports keep the system call UI in step with the
 * reconnect; listeners feed platform events into the shared state machine.
 */
export interface NativeCallBridge {
  reportReconnecting(callId: string): void;
  reportReconnected(callId: string): void;
  /** The call moved to another device of the person: end it locally, quietly. */
  reportHandedOff(callId: string): void;
  reportEnded(callId: string, reason: CallReconnectEnd): void;
  onAudioRouteChange(listener: (route: CallAudioRoute) => void): () => void;
  onNetworkChange(listener: () => void): () => void;
}

const noop = () => {};
export const NOOP_NATIVE_CALL_BRIDGE: NativeCallBridge = {
  reportReconnecting: noop,
  reportReconnected: noop,
  reportHandedOff: noop,
  reportEnded: noop,
  onAudioRouteChange: () => noop,
  onNetworkChange: () => noop,
};

export type CallReconnectState =
  | "connected"
  | "waiting"
  | "renewing"
  | "rejoining"
  | CallReconnectEnd
  | "closed";

export interface CallReconnectorOptions<G> {
  callId: string;
  /** POST /calls/{call}/renew for the current reservation. */
  renew: (cause: CallRenewalCause) => Promise<G>;
  /** A new grant: connect the room with it. */
  onGrant: (grant: G) => void;
  /** The device lost the call (once). */
  onEnd: (end: CallReconnectEnd) => void;
  /** Reads HTTP status and API error code from a failed renewal. */
  errorInfo: (error: unknown) => { status?: number; code?: string };
  /** Called before the first renewal of a drop (e.g. report "reconnecting"). */
  onDrop?: (cause: CallRenewalCause) => void;
  bridge?: NativeCallBridge;
  policy?: CallReconnectPolicy;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface CallReconnector {
  readonly state: CallReconnectState;
  /** Attempts of the current drop (0 when connected). */
  readonly attempts: number;
  /** The room connected (first join or after a renewal). */
  connected(): void;
  /**
   * The room disconnected with a provider reason. Returns what the caller
   * should do: "local" (a leave this device asked for), "end" (closed),
   * "renew" (the reconnector took over). `lostAt`: when the link was lost, if
   * that was earlier; the grace counts from then, but half of it always stays.
   */
  dropped(reason?: number, lostAt?: number): CallDisconnectAction["action"];
  /** The platform saw a network change: retry at once if waiting. */
  networkChanged(): void;
  /**
   * The server said the call moved to another of the person's devices
   * (realtime call_moved): end quietly as handed_off, whatever the state.
   */
  movedAway(): void;
  /** Stops timers; nothing is reported. */
  dispose(): void;
}

/**
 * One reconnect state machine per reservation. A drop starts renewing at
 * once; failures back off with jitter until the grace measured from the
 * first drop runs out. A drop while rejoining with a fresh grant continues
 * the same window, so a flapping network cannot extend the grace.
 */
export function createCallReconnector<G>(options: CallReconnectorOptions<G>): CallReconnector {
  const policy = options.policy ?? CALL_RECONNECT_POLICY;
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const bridge = options.bridge ?? NOOP_NATIVE_CALL_BRIDGE;
  let state: CallReconnectState = "connected";
  let attempts = 0;
  let startedAt = 0;
  let cause: CallRenewalCause = "unknown";
  let timer: unknown;
  let generation = 0;
  const terminal = () => !["connected", "waiting", "renewing", "rejoining"].includes(state);

  const finish = (end: CallReconnectEnd) => {
    if (terminal()) return;
    state = end;
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    if (end === "handed_off") bridge.reportHandedOff(options.callId);
    else bridge.reportEnded(options.callId, end);
    options.onEnd(end);
  };

  const schedule = () => {
    const delay = callRenewalDelay(attempts, random, policy);
    if (now() - startedAt + delay >= policy.graceMs) {
      finish("expired");
      return;
    }
    if (delay === 0) {
      void run();
      return;
    }
    state = "waiting";
    timer = setTimer(() => {
      timer = undefined;
      void run();
    }, delay);
  };

  const run = async () => {
    if (terminal() || state === "renewing") return;
    state = "renewing";
    const mine = ++generation;
    try {
      const grant = await options.renew(cause);
      if (mine !== generation || terminal()) return;
      state = "rejoining";
      options.onGrant(grant);
    } catch (error) {
      if (mine !== generation || terminal()) return;
      const { status, code } = options.errorInfo(error);
      const outcome = classifyCallRenewal(status, code);
      if (outcome !== "retry") {
        finish(outcome);
        return;
      }
      attempts++;
      schedule();
    }
  };

  return {
    get state() {
      return state;
    },
    get attempts() {
      return attempts;
    },
    connected() {
      if (terminal()) return;
      const wasAway = state !== "connected";
      state = "connected";
      attempts = 0;
      if (wasAway) bridge.reportReconnected(options.callId);
    },
    dropped(reason, lostAt) {
      const next = callDisconnectAction(reason);
      if (terminal()) return next.action;
      if (next.action === "local") return "local";
      if (next.action === "end") {
        finish("ended");
        return "end";
      }
      if (state === "waiting" || state === "renewing") return "renew";
      if (state === "rejoining") {
        // The fresh grant did not connect: same drop, next attempt.
        attempts++;
        schedule();
        return "renew";
      }
      cause = next.cause;
      startedAt = Math.min(now(), Math.max(lostAt ?? now(), now() - policy.graceMs / 2));
      attempts = 0;
      bridge.reportReconnecting(options.callId);
      options.onDrop?.(cause);
      schedule();
      return "renew";
    },
    movedAway() {
      generation++;
      finish("handed_off");
    },
    networkChanged() {
      if (state !== "waiting") return;
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
      cause = "network_change";
      void run();
    },
    dispose() {
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
      generation++;
      if (!terminal()) state = "closed";
    },
  };
}

/**
 * Feeds platform events into a reconnector. Returns the unsubscribe.
 * Audio route changes are passed on (e.g. to show the route); they never
 * start a reconnect.
 */
export function bindNativeCallBridge(
  bridge: NativeCallBridge,
  reconnector: Pick<CallReconnector, "networkChanged">,
  onAudioRoute?: (route: CallAudioRoute) => void,
): () => void {
  const offNetwork = bridge.onNetworkChange(() => reconnector.networkChanged());
  const offRoute = bridge.onAudioRouteChange((route) => onAudioRoute?.(route));
  return () => {
    offNetwork();
    offRoute();
  };
}

/** The renewal request body (POST /calls/{call}/renew). */
export interface CallRenewalBody {
  deviceId: string;
  reservationId: string;
  cause: CallRenewalCause;
  /** The last packet loss (‰) this device measured before the drop. */
  lossPermille?: number;
}

/** A realtime call_moved frame (T033), as RealtimeConnection.onCallMoved gives it. */
export interface CallMoved {
  callId: string;
  deviceId: string;
  deviceEpoch: number;
}

/** Subscribes to this user's call_moved frames; returns the unsubscribe. */
export type CallMovedSource = (listener: (moved: CallMoved) => void) => () => void;

/**
 * True when a realtime call_moved frame takes this device's part of the call
 * away: it names this call and another device under a newer device epoch.
 * A frame about this device, or an older one, changes nothing.
 */
export function callMovedAway(
  moved: CallMoved,
  own: { callId: string; deviceId?: string; deviceEpoch?: number },
): boolean {
  if (moved.callId !== own.callId || !own.deviceId || moved.deviceId === own.deviceId) return false;
  return own.deviceEpoch === undefined || moved.deviceEpoch > own.deviceEpoch;
}

/** True when a join refusal means the person is in the call elsewhere. */
export function canOfferHandoff(code?: string): boolean {
  return code === "answered_elsewhere";
}

// ---------------------------------------------------------------------------
// Local media across a renewal. A renewed grant is a fresh provider
// connection, and LiveKitRoom applies its `audio` and `video` props to every
// fresh connection. So the room needs to know what the person was sending:
// otherwise a renewal would open a muted microphone and drop the camera.

/** What this device was sending when the connection dropped. */
export interface CallMediaIntent {
  microphone: boolean;
  camera: boolean;
}

/** A call starts with the microphone on; the camera follows (T029.03). */
export const initialCallMediaIntent = (): CallMediaIntent => ({ microphone: true, camera: false });

/** The part of a LiveKit Room the tracker needs (web and React Native). */
export interface CallMediaIntentRoom {
  on(event: string, listener: (...args: any[]) => void): unknown;
  off(event: string, listener: (...args: any[]) => void): unknown;
  localParticipant?: unknown;
}

/**
 * Keeps `intent` equal to what the local microphone and camera are doing.
 * The room unpublishes every track when the connection drops, so an unpublish
 * is never read as a choice; muting, unmuting and publishing are.
 */
export function trackCallMediaIntent(room: CallMediaIntentRoom, intent: CallMediaIntent): () => void {
  const note = (publication: { source?: string } | undefined, on: boolean) => {
    if (publication?.source === "microphone") intent.microphone = on;
    else if (publication?.source === "camera") intent.camera = on;
  };
  const own = (participant: { isLocal?: boolean } | undefined) =>
    !!participant && (participant.isLocal === true || participant === room.localParticipant);
  const published = (publication?: { source?: string; isMuted?: boolean }) => note(publication, publication?.isMuted !== true);
  const muted = (publication: { source?: string } | undefined, participant?: { isLocal?: boolean }) => {
    if (own(participant)) note(publication, false);
  };
  const unmuted = (publication: { source?: string } | undefined, participant?: { isLocal?: boolean }) => {
    if (own(participant)) note(publication, true);
  };
  // livekit-client RoomEvent names (plain strings: no SDK import here).
  const listeners: [string, (...args: any[]) => void][] = [
    ["localTrackPublished", published],
    ["trackMuted", muted],
    ["trackUnmuted", unmuted],
  ];
  for (const [event, listener] of listeners) room.on(event, listener);
  return () => {
    for (const [event, listener] of listeners) room.off(event, listener);
  };
}
