// T031: mounts the iOS CallKit coordinator for the app (iOS builds with the
// SchachCallKit native module only; renders nothing). Mounted once at the root,
// independent of the selected company, because a VoIP push can wake the app
// in the background before any company is restored.
import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { client } from "../client";
import { acquireRealtime } from "../realtime";
import { useWorkspace, type CallConnection } from "../Workspace";
import { isCallEventKind } from "../../../shared/communication/events";
import { IosCallKitCoordinator, type IosCallKitApi, type IosCallKitHooks } from "./iosCallKitCoordinator";
import { iosCallKitNative, type IosCallKitNative } from "./iosCallKitNative";
import type { CallKitInvitation, CallView } from "./iosCallKitPolicy";
import { setActiveIosCallKit, useIosCallKitPresentsCalls } from "./iosCallKitState";

const POLL_MS = 3000;
const HINTED_POLL_MS = 15000;
const RING_WINDOW_MS = 60000;

/** The server calls the coordinator makes, through the signed-in client. */
export const iosCallKitApi: IosCallKitApi = {
  callState: (companyId, callId) => client.request<CallView>(`/companies/${companyId}/calls/${callId}`),
  answer: (companyId, callId, deviceId) => client.request(`/companies/${companyId}/calls/${callId}/answer`, "POST", { deviceId }),
  decline: (companyId, callId) => client.request(`/companies/${companyId}/calls/${callId}/decline`, "POST"),
  registerVoip: (deviceId, token, environment) => client.request(`/devices/${deviceId}/voip`, "PUT", { token, environment }),
  unregisterVoip: (deviceId) => client.request(`/devices/${deviceId}/voip`, "DELETE"),
};

/**
 * The CallKit join: T028's join token for the reserved call. Unlike the
 * in-app join it does not start LiveKit's audio session: CallKit activates it
 * and the native module hands it to WebRTC.
 */
export async function connectCallKitCall(invitation: CallKitInvitation, prejoin: { audioOnly: boolean; warning: string }) {
  const { token, endpoint } = client;
  const connection = await client.request<CallConnection>(
    `/companies/${invitation.companyId}/calls/${invitation.callId}/token`, "POST", { deviceId: invitation.deviceId },
  );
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

  useEffect(() => {
    const hooks: IosCallKitHooks = {
      signedIn: () => !!client.token,
      // Loaded on use: expo-audio must not be evaluated at startup (Expo Go).
      prejoin: async (kind) => (await import("../callPrejoin")).nativePrejoin(kind),
      connect: (invitation, prejoin) => connectCallKitCall(invitation, prejoin),
      setCall: (connection) => latest.current.setCall(connection),
      leave: (callId) => {
        if (latest.current.call?.call.id === callId) latest.current.setCall(null);
      },
      notify: (message) => latest.current.setError(message),
      rtcAudio: (active) => {
        void import("@livekit/react-native-webrtc")
          .then(({ RTCAudioSession }) => (active ? RTCAudioSession.audioSessionDidActivate() : RTCAudioSession.audioSessionDidDeactivate()))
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
  }, [native]);

  // VoIP registration: once per signed-in device (rotations arrive as events).
  const userId = w.session?.user.id;
  useEffect(() => {
    if (!userId || !w.device || !w.foreground) return;
    void coordinator.current?.registerVoip(w.device);
  }, [userId, w.device, w.foreground]);

  // The app's own call drives CallKit (Leave ends it; started calls report).
  const callId = w.call?.call.id;
  useEffect(() => {
    const current = latest.current.call;
    coordinator.current?.syncActiveCall(
      current && callId ? { id: callId, kind: current.call.kind, name: "Workspace call" } : null,
    );
  }, [callId]);

  // In the foreground, a ring the socket or polling finds first is shown by
  // CallKit too (the VoIP push may be late), never by a second screen.
  const company = w.company;
  const device = w.device;
  const polling = presents && w.foreground && !!company && !!device && !callId;
  useEffect(() => {
    if (!polling) return;
    let current = true;
    let pending = false;
    async function poll() {
      if (pending) return;
      pending = true;
      try {
        const { calls } = await client.request<{
          calls: Array<{ id: string; kind: string; createdAt: string; conversationId?: string; callerName?: string }>;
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
            callerName: call.callerName || "Workspace call",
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

  return null;
}
