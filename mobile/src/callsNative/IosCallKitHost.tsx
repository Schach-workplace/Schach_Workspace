// T031: mounts the iOS CallKit coordinator for the app (iOS builds with the
// SchachCallKit native module only; renders nothing). Mounted once at the root,
// independent of the selected company, because a VoIP push can wake the app
// in the background before any company is restored.
import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { client } from "../client";
import { acquireRealtime } from "../realtime";
import { useWorkspace } from "../features/shell/WorkspaceProvider";
import type { CallConnection } from "../features/shell/workspaceTypes";
import { isCallEventKind } from "../../../shared/communication/events";
import { IosCallKitCoordinator, type IosCallKitApi, type IosCallKitHooks, type IosCallKitPrejoin } from "./iosCallKitCoordinator";
import { iosCallKitNative, type IosCallKitNative } from "./iosCallKitNative";
import { GENERAL_CALL_NAME, GENERAL_GROUP_NAME, type CallKitInvitation, type CallView } from "./iosCallKitPolicy";
import { setActiveIosCallKit, useIosCallKitPresentsCalls } from "./iosCallKitState";
import { withRecordingConsent, type RecordingConsentAsk } from "../callRecordingClient";
import { useRecordingConsent } from "../features/calls/engine/useRecordingConsent";
import { ConsentSheet } from "../features/calls/incoming/ConsentSheet";

const POLL_MS = 3000;
const HINTED_POLL_MS = 15000;
const RING_WINDOW_MS = 60000;

const callKitSessionKey = () => `${client.endpoint}\n${client.token}`;

/**
 * The server calls the coordinator makes. They go through
 * client.requestCallKit: a 403/404 (older server, unbound device, a call in
 * another company than the selected one) never resets the app's scope, and
 * CallKit's own screens (which move the app out of "active") do not abort
 * them. The answer and join bodies announce sequenced lifecycle reports
 * (T028/T029); servers without them ignore the field.
 */
export const iosCallKitApi: IosCallKitApi = {
  callState: (companyId, callId) => client.requestCallKit<CallView>(`/companies/${companyId}/calls/${callId}`),
  answer: (companyId, callId, deviceId) =>
    client.requestCallKit(`/companies/${companyId}/calls/${callId}/answer`, "POST", { deviceId, lifecycleReports: true }),
  decline: (companyId, callId) => client.requestCallKit(`/companies/${companyId}/calls/${callId}/decline`, "POST"),
  release: (companyId, callId, deviceId, reservationId) =>
    client.requestCallKit(`/companies/${companyId}/calls/${callId}/participant`, "POST", {
      deviceId,
      reservationId,
      seq: 1,
      event: "left",
      reason: "user_left",
    }),
  registerVoip: (deviceId, token, environment) => client.requestCallKit(`/devices/${deviceId}/voip`, "PUT", { token, environment }),
  unregisterVoip: (deviceId) => client.requestCallKit(`/devices/${deviceId}/voip`, "DELETE"),
};

/**
 * The prejoin check (microphone, camera for video, network) in the shape the
 * coordinator uses. The single adapter to T029's prejoin: when its result
 * type changes, only the mapping below changes.
 */
export async function callKitPrejoin(kind: "audio" | "video"): Promise<IosCallKitPrejoin> {
  // Loaded on use: expo-audio must not be evaluated at startup (Expo Go).
  const result = await (await import("../callPrejoin")).nativePrejoin(kind);
  return { ok: result.ok, blocking: result.blocking, audioOnly: result.audioOnly, warning: result.warning };
}

/**
 * The CallKit join: T028's join token for the reserved call. Unlike the
 * in-app join it does not start LiveKit's audio session: CallKit activates it
 * and the native module hands it to WebRTC.
 */
export async function connectCallKitCall(
  invitation: CallKitInvitation,
  prejoin: { audioOnly: boolean; warning: string },
  /** T044: asks for recording consent when the token waits for it. */
  consent?: RecordingConsentAsk,
) {
  const { token, endpoint } = client;
  const connection = await withRecordingConsent(invitation.companyId, invitation.callId, () =>
    client.requestCallKit<CallConnection>(
      `/companies/${invitation.companyId}/calls/${invitation.callId}/token`, "POST", { deviceId: invitation.deviceId, lifecycleReports: true },
    ), consent);
  if (!token || token !== client.token || endpoint !== client.endpoint)
    throw new Error("The account changed during call setup.");
  return {
    ...connection,
    deviceId: invitation.deviceId,
    companyId: invitation.companyId,
    prejoin: { audioOnly: prejoin.audioOnly, warning: prejoin.warning },
  } satisfies CallConnection;
}

export default function IosCallKitHost() {
  const { restoring } = useWorkspace();
  const native = Platform.OS === "ios" ? iosCallKitNative() : undefined;
  if (!native || restoring) return null;
  return <Host native={native} />;
}

function Host({ native }: { native: IosCallKitNative }) {
  const w = useWorkspace();
  const latest = useRef(w);
  latest.current = w;
  const coordinator = useRef<IosCallKitCoordinator | undefined>(undefined);
  const presents = useIosCallKitPresentsCalls();
  // T044: a CallKit answer asks for recording consent over the app when the
  // token waits for it (declining keeps the person out of the call).
  const recordingConsent = useRecordingConsent();
  const ask = recordingConsent.ask;

  useEffect(() => {
    const hooks: IosCallKitHooks = {
      signedIn: () => !!client.token,
      sessionKey: callKitSessionKey,
      prejoin: callKitPrejoin,
      connect: (invitation, prejoin) => connectCallKitCall(invitation, prejoin, ask),
      setCall: (connection) => latest.current.setCall(connection),
      leave: (endedCallId) => {
        if (latest.current.call?.call.id === endedCallId) latest.current.setCall(null);
      },
      notify: (message) => latest.current.setError(message),
      rtcAudio: (active) => {
        void import("@livekit/react-native-webrtc")
          .then(({ RTCAudioSession }) => (active ? RTCAudioSession.audioSessionDidActivate() : RTCAudioSession.audioSessionDidDeactivate()))
          .catch(() => {});
      },
      engine: (available) => {
        void import("@livekit/react-native-webrtc")
          .then(({ AudioDeviceModule, AudioEngineAvailability }) =>
            AudioDeviceModule.setEngineAvailability(available ? AudioEngineAvailability.default : AudioEngineAvailability.none),
          )
          .catch(() => {});
      },
    };
    const c = new IosCallKitCoordinator(native, iosCallKitApi, hooks);
    coordinator.current = c;
    setActiveIosCallKit(c);
    c.start();
    return () => {
      c.stop();
      setActiveIosCallKit(undefined);
      coordinator.current = undefined;
    };
  }, [native, ask]);

  // Register on foreground or session change. The coordinator skips a token
  // already registered and can retry a temporary failure on the next return.
  const userId = w.session?.user.id;
  const sessionKey = callKitSessionKey();
  useEffect(() => {
    if (!userId || !w.device || !w.onScreen) return;
    void coordinator.current?.registerVoip(w.device, userId);
  }, [userId, w.device, w.onScreen, sessionKey]);

  // The app's own call drives CallKit (Leave ends it; started calls report).
  // The app's call is set only after the server accepted it (start + token),
  // so a refused start (503) never reaches CallKit.
  const activeCallId = w.call?.call.id;
  useEffect(() => {
    const current = latest.current.call;
    coordinator.current?.syncActiveCall(
      current && activeCallId ? { id: activeCallId, kind: current.call.kind, name: GENERAL_CALL_NAME } : null,
    );
  }, [activeCallId]);

  // In the foreground, a ring the socket or polling finds first is shown by
  // CallKit too (the VoIP push may be late), never by a second screen.
  const company = w.company;
  const device = w.device;
  const polling = presents && w.onScreen && !!company && !!device && !activeCallId;
  useEffect(() => {
    if (!polling) return;
    let current = true;
    let pending = false;
    async function poll() {
      if (pending) return;
      pending = true;
      try {
        const { calls } = await client.request<{
          calls: Array<{ id: string; kind: string; createdAt: string; conversationId?: string; callerName?: string; conversationName?: string }>;
        }>(`/companies/${company}/calls/incoming`);
        if (!current) return;
        for (const call of calls) {
          const created = Date.parse(call.createdAt);
          if (!Number.isFinite(created)) continue;
          void coordinator.current?.reportLocalInvitation({
            callId: call.id,
            companyId: company,
            conversationId: call.conversationId ?? "",
            deviceId: device,
            kind: call.kind === "video" ? "video" : "audio",
            callerName: call.callerName || GENERAL_CALL_NAME,
            ...(call.conversationName ? { groupName: GENERAL_GROUP_NAME } : {}),
            expiresAt: created + RING_WINDOW_MS,
          });
        }
      } catch {
        // The next tick retries; CallKit already shows pushed calls.
      } finally {
        pending = false;
      }
    }
    const lease = acquireRealtime(company);
    const base = () => (lease?.connection.status === "open" ? HINTED_POLL_MS : POLL_MS);
    let timer: ReturnType<typeof setInterval> | undefined;
    const arm = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => void poll(), base());
    };
    const stops = lease
      ? [
          lease.connection.onHint((hint) => {
            if (hint.kind === "refetch_required" || isCallEventKind(hint.eventKind ?? "")) void poll();
          }),
          lease.connection.onStatus(() => {
            if (current) arm();
          }),
        ]
      : [];
    void poll();
    arm();
    return () => {
      current = false;
      if (timer) clearInterval(timer);
      for (const stop of stops) stop();
      lease?.release();
    };
  }, [polling, company, device]);

  return <ConsentSheet view={recordingConsent.view} onAnswer={recordingConsent.answer} />;
}
