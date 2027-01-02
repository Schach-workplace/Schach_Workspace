// T031: the JavaScript side of iOS CallKit and PushKit.
//
// The native module reports every VoIP ring to CallKit before JavaScript runs
// (T031.01, iOS 13+ rule). This coordinator then:
// - revalidates each ringing call with the server in parallel and ends it at
//   once with the right CXCallEndedReason when the invitation is gone
//   (T031.02, iosCallKitPolicy);
// - answers through T028's per-person answer reservation, after the prejoin
//   check, so exactly one device wins and a blocked microphone never takes
//   the reservation; then joins with the existing join token (T031.03);
// - keeps CallKit in step with the app's own call (Leave, mute, outgoing
//   calls) and registers, rotates and removes the PushKit VoIP token.
// Everything platform-specific is injected, so it is unit-tested with fakes.
import type { CallConnection } from "../features/shell/workspaceTypes";
import type { IosCallKitEventName, IosCallKitNative } from "./iosCallKitNative";
import {
  CALLKIT_REVALIDATE_MS,
  CX_ENDED,
  SIGN_IN_TO_ANSWER,
  answerFailureMessage,
  answerFailureReason,
  decideFromCallView,
  decideFromError,
  outcomeUnknown,
  parseInvitation,
  reservationHeld,
  type CallKitInvitation,
  type CallView,
  type CxEndedReason,
  type Revalidation,
} from "./iosCallKitPolicy";
import { setIosCallKitMode, setIosCallKitRinging } from "./iosCallKitState";

export interface IosCallKitApi {
  callState(companyId: string, callId: string): Promise<CallView>;
  /** T028 answer reservation; the reply's participant carries the reservation id. */
  answer(companyId: string, callId: string, deviceId: string): Promise<{ participant?: { reservationId?: string } } | unknown>;
  decline(companyId: string, callId: string): Promise<unknown>;
  /** Gives a reservation back (the person hung up while /answer was in flight). */
  release(companyId: string, callId: string, deviceId: string, reservationId: string): Promise<unknown>;
  registerVoip(deviceId: string, token: string, environment: string): Promise<unknown>;
  unregisterVoip(deviceId: string): Promise<unknown>;
}

export interface IosCallKitPrejoin {
  ok: boolean;
  blocking: string;
  audioOnly: boolean;
  warning: string;
}

export interface IosCallKitHooks {
  /** A session token is available to talk to the server. */
  signedIn(): boolean;
  /** Identifies the current server and session; a release is only sent by the session that reserved. */
  sessionKey?(): string;
  /** T029.02 prejoin (microphone, camera, network) before the reservation. */
  prejoin(kind: "audio" | "video"): Promise<IosCallKitPrejoin>;
  /** The join token for the reserved call (T028/T029). */
  connect(invitation: CallKitInvitation, prejoin: IosCallKitPrejoin): Promise<CallConnection>;
  /** Shows the joined call in the app (Workspace setCall). */
  setCall(connection: CallConnection): void;
  /** CallKit's End on the app's active call: leave it in the app. */
  leave(callId: string): void;
  /** An explanation shown in Workspace (no content). */
  notify(message: string): void;
  /** Fallback when the native side could not hand audio to WebRTC itself. */
  rtcAudio?(active: boolean): void;
  /**
   * WebRTC's audio engine availability (@livekit/react-native-webrtc
   * AudioDeviceModule.setEngineAvailability): off from a CallKit answer until
   * CallKit activates the audio session, so the engine never activates it
   * first; back on with the activation, and after the last CallKit call.
   */
  engine?(available: boolean): void;
  now?(): number;
  setTimer?(run: () => void, ms: number): unknown;
  clearTimer?(timer: unknown): void;
}

type Phase = "ringing" | "answering" | "active" | "outgoing";

interface Tracked {
  invitation: CallKitInvitation;
  phase: Phase;
  timer?: unknown;
  muted: boolean;
  connected: boolean;
}

interface VoipScope {
  device: string;
  user: string;
  session: string;
}

const EVENTS: IosCallKitEventName[] = [
  "voipToken",
  "voipTokenInvalidated",
  "incomingPush",
  "cancelPush",
  "answer",
  "end",
  "mute",
  "audioActivated",
  "audioDeactivated",
  "reportFailed",
];

export class IosCallKitCoordinator {
  private calls = new Map<string, Tracked>();
  private ended: string[] = [];
  private reporting = new Set<string>();
  private subscriptions: Array<{ remove(): void }> = [];
  private muteListeners = new Map<string, Set<(muted: boolean) => void>>();
  private voipScope?: VoipScope;
  private voipWrites = Promise.resolve();
  private voipRevision = 0;
  private registered = "";
  /** Tokens the server reported retired this session; PushKit is refreshed once. */
  private retiredTokens = new Set<string>();
  /** Calls whose audio session CallKit owns (answered through CallKit); bounded. */
  private audioOwned: string[] = [];
  private engineHeld = false;
  private activeId: string | undefined;
  private stopped = false;

  constructor(
    private native: IosCallKitNative,
    private api: IosCallKitApi,
    private hooks: IosCallKitHooks,
  ) {}

  private now() {
    return this.hooks.now?.() ?? Date.now();
  }

  private setTimer(run: () => void, ms: number) {
    return this.hooks.setTimer ? this.hooks.setTimer(run, ms) : setTimeout(run, ms);
  }

  private clearTimer(timer: unknown) {
    if (timer === undefined) return;
    if (this.hooks.clearTimer) this.hooks.clearTimer(timer);
    else clearTimeout(timer as ReturnType<typeof setTimeout>);
  }

  /** Subscribes to every native event first, then drains the queued ones. */
  start() {
    this.stopped = false;
    for (const name of EVENTS)
      this.subscriptions.push(this.native.addListener(name, (body) => void this.handle(name, body ?? {})));
    for (const event of this.native.takePendingEvents() ?? []) void this.handle(event.name, event.body ?? {});
  }

  stop() {
    this.stopped = true;
    this.voipScope = undefined;
    setIosCallKitMode(false);
    for (const subscription of this.subscriptions.splice(0)) subscription.remove();
    for (const tracked of this.calls.values()) this.clearTimer(tracked.timer);
  }

  /** The phase of a call CallKit shows (tests and the host). */
  phase(callId: string): Phase | undefined {
    return this.calls.get(callId)?.phase;
  }

  async handle(name: IosCallKitEventName, body: Record<string, unknown>) {
    if (this.stopped) return;
    const callId = typeof body.callId === "string" ? body.callId : "";
    switch (name) {
      case "incomingPush":
        return this.incoming(body);
      case "cancelPush":
      case "reportFailed":
        // The native side already ended (or could not show) the call.
        if (callId) this.untrack(callId);
        return;
      case "answer":
        return this.answer(callId);
      case "end":
        return this.systemEnd(callId, body);
      case "mute":
        return this.systemMute(callId, body.muted === true);
      case "voipToken":
        return this.registerToken();
      case "voipTokenInvalidated":
        return this.tokenInvalidated();
      case "audioActivated":
        if (body.handledNatively === false) this.hooks.rtcAudio?.(true);
        this.setEngine(true);
        return;
      case "audioDeactivated":
        if (body.handledNatively === false) this.hooks.rtcAudio?.(false);
        // An interruption (another call) while a CallKit call is live holds
        // the engine until CallKit activates the session again.
        this.setEngine(!this.answeredCallLive());
        return;
    }
  }

  private track(callId: string, tracked: Tracked) {
    this.calls.set(callId, tracked);
    this.publishRinging();
  }

  private untrack(callId: string) {
    const tracked = this.calls.get(callId);
    if (tracked) this.clearTimer(tracked.timer);
    this.calls.delete(callId);
    this.muteListeners.delete(callId);
    this.ended.push(callId);
    if (this.ended.length > 64) this.ended.splice(0, this.ended.length - 64);
    this.publishRinging();
    if (!this.answeredCallLive()) this.setEngine(true);
  }

  /** A call answered through CallKit is being set up or running. */
  private answeredCallLive() {
    for (const tracked of this.calls.values()) if (tracked.phase === "answering" || tracked.phase === "active") return true;
    return false;
  }

  private setEngine(available: boolean) {
    if (available === !this.engineHeld) return;
    this.engineHeld = !available;
    this.hooks.engine?.(available);
  }

  /** CallKit owns this call's audio session (LiveKit must not stop it). */
  ownsAudio(callId: string) {
    return this.audioOwned.includes(callId);
  }

  private publishRinging() {
    let ringing = 0;
    for (const tracked of this.calls.values()) if (tracked.phase === "ringing") ringing++;
    setIosCallKitRinging(ringing);
  }

  // T031.02: the call is on screen; check it with the server right away.
  private async incoming(body: Record<string, unknown>) {
    const invitation = parseInvitation(body);
    const callId = typeof body.callId === "string" ? body.callId : "";
    if (callId) this.reporting.delete(callId);
    if (!invitation) {
      if (callId) this.native.reportEnded(callId, CX_ENDED.failed);
      return;
    }
    if (this.calls.has(invitation.callId)) return;
    this.track(invitation.callId, { invitation, phase: "ringing", muted: false, connected: false });
    await this.revalidate(invitation.callId);
  }

  /** Revalidates a ringing call, then again every few seconds while it rings. */
  async revalidate(callId: string) {
    const tracked = this.calls.get(callId);
    if (!tracked || tracked.phase !== "ringing" || this.stopped) return;
    tracked.timer = undefined;
    let decision: Revalidation;
    if (!this.hooks.signedIn()) decision = { action: "end", reason: CX_ENDED.failed, why: "signed_out" };
    else {
      try {
        const view = await this.api.callState(tracked.invitation.companyId, callId);
        decision = decideFromCallView(view, tracked.invitation.deviceId, this.now(), tracked.invitation.expiresAt);
      } catch (error) {
        decision = decideFromError(error);
      }
    }
    // Answered, declined or ended while the request was in flight.
    if (this.calls.get(callId) !== tracked || tracked.phase !== "ringing" || this.stopped) return;
    if (decision.action === "end") {
      this.native.reportEnded(callId, decision.reason);
      this.untrack(callId);
      return;
    }
    // The native expiry timer ends a call nobody answered.
    if (this.now() >= tracked.invitation.expiresAt) return;
    tracked.timer = this.setTimer(() => void this.revalidate(callId), CALLKIT_REVALIDATE_MS);
  }

  // T031.03: answer = prejoin, T028 reservation, then the join token.
  private async answer(callId: string) {
    const tracked = this.calls.get(callId);
    if (!tracked || tracked.phase !== "ringing") {
      this.native.failAnswer(callId, CX_ENDED.failed);
      if (tracked) this.untrack(callId);
      return;
    }
    const { invitation } = tracked;
    const session = this.hooks.sessionKey?.() ?? "";
    this.clearTimer(tracked.timer);
    tracked.timer = undefined;
    tracked.phase = "answering";
    this.publishRinging();
    this.audioOwned.push(callId);
    if (this.audioOwned.length > 16) this.audioOwned.splice(0, this.audioOwned.length - 16);
    // CallKit activates the audio session; WebRTC's engine waits for it.
    this.setEngine(false);
    const fail = (reason: CxEndedReason, message: string) => {
      if (this.calls.get(callId) === tracked) {
        this.native.failAnswer(callId, reason);
        this.untrack(callId);
      }
      if (message) this.hooks.notify(message);
    };
    if (!this.hooks.signedIn()) return fail(CX_ENDED.failed, SIGN_IN_TO_ANSWER);
    let prejoin: IosCallKitPrejoin;
    try {
      prejoin = await this.hooks.prejoin(invitation.kind);
    } catch (error) {
      prejoin = { ok: false, blocking: error instanceof Error ? error.message : "This device cannot join calls right now.", audioOnly: false, warning: "" };
    }
    if (this.calls.get(callId) !== tracked) return;
    // A blocked device never takes the reservation: the person's other
    // devices keep ringing.
    if (!prejoin.ok) return fail(CX_ENDED.failed, prejoin.blocking);
    let reservation = "";
    try {
      const reply = (await this.api.answer(invitation.companyId, callId, invitation.deviceId)) as {
        participant?: { reservationId?: unknown };
      } | null;
      reservation = typeof reply?.participant?.reservationId === "string" ? reply.participant.reservationId : "";
    } catch (error) {
      if (!outcomeUnknown(error)) return fail(answerFailureReason(error), answerFailureMessage(error, invitation.callerName));
      // The answer may have reached the server (cancelled, timed out, network
      // lost): continue only if this device holds the reservation now.
      let held = "";
      try {
        held = reservationHeld(await this.api.callState(invitation.companyId, callId), invitation.deviceId);
      } catch {
        held = "";
      }
      if (!held) return fail(CX_ENDED.failed, answerFailureMessage(error, invitation.callerName));
      reservation = held;
    }
    // Hung up, or the native answer timeout ended the call, while /answer was
    // in flight: give the reservation back so the person's other devices and
    // the caller do not wait for T028's takeover window.
    if (this.calls.get(callId) !== tracked) return this.release(invitation, reservation, session);
    // CallKit now activates the audio session (handed to WebRTC natively).
    this.native.fulfillAnswer(callId);
    tracked.phase = "active";
    try {
      const connection = await this.hooks.connect(invitation, prejoin);
      if (this.calls.get(callId) !== tracked) return this.release(invitation, reservation, session);
      this.activeId = callId;
      this.hooks.setCall(connection);
    } catch (error) {
      if (this.calls.get(callId) === tracked) {
        this.native.reportEnded(callId, CX_ENDED.failed);
        this.untrack(callId);
      }
      void this.release(invitation, reservation, session);
      this.hooks.notify(answerFailureMessage(error, invitation.callerName));
    }
  }

  /** Leaves a reserved call this device will not join (T028 "left" report). */
  private async release(invitation: CallKitInvitation, reservation: string, session: string) {
    // Another account signed in meanwhile: its session cannot release the
    // old account's reservation; T028's reservation window ends it.
    if (!reservation || !this.hooks.signedIn() || (this.hooks.sessionKey?.() ?? "") !== session) return;
    await this.api.release(invitation.companyId, invitation.callId, invitation.deviceId, reservation).catch(() => {});
  }

  /** CallKit ended the call: the person declined, hung up, or it expired. */
  private systemEnd(callId: string, body: Record<string, unknown>) {
    const tracked = this.calls.get(callId);
    if (!tracked) return;
    this.untrack(callId);
    if (tracked.phase === "ringing") {
      if (body.byExpiry === true) return;
      void this.api.decline(tracked.invitation.companyId, callId).catch(() => {});
      return;
    }
    if (this.activeId === callId) this.activeId = undefined;
    this.hooks.leave(callId);
  }

  private systemMute(callId: string, muted: boolean) {
    const tracked = this.calls.get(callId);
    if (!tracked || tracked.muted === muted) return;
    tracked.muted = muted;
    for (const listener of this.muteListeners.get(callId) ?? []) listener(muted);
  }

  /** The room follows CallKit's mute button (IosCallKitRoomBridge). */
  onMuteRequest(callId: string, listener: (muted: boolean) => void) {
    let set = this.muteListeners.get(callId);
    if (!set) this.muteListeners.set(callId, (set = new Set()));
    set.add(listener);
    return () => void this.muteListeners.get(callId)?.delete(listener);
  }

  /** The in-app microphone toggle: CallKit's mute button follows. */
  localMuteChanged(callId: string, muted: boolean) {
    const tracked = this.calls.get(callId);
    if (!tracked || tracked.muted === muted) return;
    tracked.muted = muted;
    this.native.setMuted(callId, muted);
  }

  /** Remote media arrived: an outgoing CallKit call is connected. */
  mediaConnected(callId: string) {
    const tracked = this.calls.get(callId);
    if (!tracked || tracked.connected) return;
    tracked.connected = true;
    if (tracked.phase === "outgoing") this.native.reportOutgoingConnected(callId);
  }

  /**
   * The app's active call changed. A call the app ended (Leave, End, company
   * switch, sign-out) ends in CallKit too; a call the app started or joined
   * itself is registered with CallKit as an outgoing call.
   */
  syncActiveCall(call: { id: string; kind: string; name: string } | null) {
    const previous = this.activeId;
    this.activeId = call?.id;
    if (previous && previous !== call?.id && this.calls.has(previous)) {
      this.untrack(previous);
      this.native.requestEnd(previous);
    }
    // The same call again, already over in CallKit (moved away): never restarted.
    if (!call || call.id === previous || this.calls.has(call.id)) return;
    this.track(call.id, {
      invitation: { callId: call.id, companyId: "", conversationId: "", deviceId: "", kind: call.kind === "video" ? "video" : "audio", callerName: call.name, expiresAt: 0 },
      phase: "outgoing",
      muted: false,
      connected: false,
    });
    this.native.startOutgoingCall(call.id, call.kind === "video" ? "video" : "audio", call.name);
  }

  /**
   * T033: the call moved to another of the person's devices. CallKit ends
   * this call only, as answered elsewhere; nothing is sent to the server (the
   * reservation is not this device's any more).
   */
  movedAway(callId: string) {
    if (!this.calls.has(callId)) return;
    this.untrack(callId);
    this.native.reportEnded(callId, CX_ENDED.answeredElsewhere);
  }

  /** A ring the app found by polling before (or without) a VoIP push. */
  async reportLocalInvitation(invitation: CallKitInvitation) {
    const id = invitation.callId;
    if (this.calls.has(id) || this.reporting.has(id) || this.ended.includes(id) || invitation.expiresAt <= this.now()) return;
    this.reporting.add(id);
    try {
      await this.native.reportIncomingCall({ ...invitation });
    } catch {
      this.reporting.delete(id);
    }
  }

  /**
   * Called when the signed-in device is in the foreground. A new session
   * starts with no registration memo, even for the same user and device.
   */
  async registerVoip(deviceId: string, userId = "") {
    if (this.stopped || !deviceId || !this.hooks.signedIn()) return;
    const session = this.hooks.sessionKey?.() ?? "";
    if (this.voipScope?.device !== deviceId || this.voipScope.user !== userId || this.voipScope.session !== session) {
      this.voipScope = { device: deviceId, user: userId, session };
      this.registered = "";
      this.retiredTokens.clear();
      setIosCallKitMode(false);
    }
    if (!this.native.isVoIPEnabled()) this.native.enableVoIP();
    await this.registerToken();
  }

  private currentVoipScope(scope: VoipScope) {
    return !this.stopped && this.voipScope === scope && this.hooks.signedIn() &&
      (this.hooks.sessionKey?.() ?? "") === scope.session;
  }

  private writeVoip(write: () => Promise<void>) {
    // A token rotation or invalidation can arrive while a PUT is outstanding.
    // Keep the writes in order on the server as well as on the device.
    const next = this.voipWrites.then(write);
    this.voipWrites = next.catch(() => {});
    return next;
  }

  private async registerToken() {
    const scope = this.voipScope;
    if (!scope || !this.currentVoipScope(scope)) return;
    const registration = this.native.voipRegistration();
    if (!registration) return;
    const { token, environment } = registration;
    const revision = this.voipRevision;
    const key = `${environment}:${token}`;
    const current = () => {
      if (!this.currentVoipScope(scope) || revision !== this.voipRevision) return false;
      const latest = this.native.voipRegistration();
      return latest?.token === token && latest.environment === environment;
    };
    await this.writeVoip(async () => {
      if (!current() || key === this.registered) return;
      if (this.retiredTokens.size >= 2 || this.retiredTokens.has(token)) {
        this.registered = "";
        setIosCallKitMode(false);
        return;
      }
      try {
        await this.api.registerVoip(scope.device, token, environment);
        if (!current()) return;
        this.registered = key;
        setIosCallKitMode(true);
      } catch (error) {
        if (!current()) return;
        this.registered = "";
        setIosCallKitMode(false);
        const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
        if (status === 410 || code === "voip_token_retired") {
          // Request a fresh token once per session. Skip a known retired
          // token when PushKit gives it back.
          this.retiredTokens.add(token);
          if (this.retiredTokens.size === 1) this.native.refreshVoIP();
        }
        // Other errors can clear on a later foreground registration, such
        // as a device rebind (404) or a server that enables VoIP (503).
      }
    });
  }

  private async tokenInvalidated() {
    const scope = this.voipScope;
    if (!scope || !this.currentVoipScope(scope)) return;
    this.voipRevision++;
    this.registered = "";
    setIosCallKitMode(false);
    await this.writeVoip(async () => {
      if (this.currentVoipScope(scope)) await this.api.unregisterVoip(scope.device).catch(() => {});
    });
  }

  /** Sign-out: end every CallKit call, stop VoIP pushes, forget the device. */
  signOut() {
    for (const callId of [...this.calls.keys()]) this.untrack(callId);
    this.voipScope = undefined;
    this.native.signOut();
    this.registered = "";
    this.retiredTokens.clear();
    this.activeId = undefined;
    setIosCallKitMode(false);
    setIosCallKitRinging(0);
  }
}
