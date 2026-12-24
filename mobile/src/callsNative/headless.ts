// T030: the headless JS task the native layer starts for a native call
// action while the app may not be running (locked phone, background, cold
// start): re-validate a pushed invitation, or decline. Answering needs the
// call room UI and is handled by NativeCallHost once the app opens.
// M10-T09: the same task asks for the words of an alert and does its buttons.
import * as SecureStore from "expo-secure-store";
import { client } from "../client";
import { parseAlertTask, runAlertTask, type AlertDeps } from "../features/notifications/alertActions";
import { nativeCallMirror, type IncomingInvitation } from "../../../shared/communication/nativeCallMirror";
import { reportNotificationReceipt } from "../notifications";
import { nativeCalls, parseNativeCallAction, type NativeCallAction, type SchachNativeCallsModule } from "./bridge";
import { declineFromNative, validateNativeCall, type NativeCallContext } from "./controller";

/** While the server cannot be reached, re-check this often until the ring expires. */
export const VALIDATE_RETRY_MS = 3000;
const VALIDATE_ATTEMPTS = 8;
/** M10-T08: an answer on the locked phone has 30 seconds to join; after that nothing needs the timers. */
const KEEP_CHECKS = 45;
const KEEP_CHECK_MS = 1000;

export interface HeadlessDeps {
  native: SchachNativeCallsModule;
  restore(): Promise<void>;
  token(): string;
  request: NativeCallContext["request"];
  deviceFor(userId: string): Promise<string | null>;
  receipt(companyId: string, eventId: string, deviceId: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

function defaultDeps(native: SchachNativeCallsModule): HeadlessDeps {
  return {
    native,
    restore: () => client.restore(),
    token: () => client.token,
    // Call paths are contextual and outside the read generation (see requestCall).
    request: (path, method, body) =>
      /^\/companies\/[^/]+\/calls\//.test(path) ? client.requestCall(path, method, body) : client.request(path, method, body),
    deviceFor: (userId) => SecureStore.getItemAsync("schach.device." + userId),
    receipt: (companyId, eventId, deviceId) => reportNotificationReceipt(companyId, eventId, deviceId, "displayed"),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  };
}

/** Entry point registered with AppRegistry.registerHeadlessTask (index.ts). */
export async function runNativeCallTask(data: unknown, deps?: HeadlessDeps): Promise<void> {
  const native = deps?.native ?? nativeCalls();
  if (!native) return;
  const alert = parseAlertTask(data);
  if (alert) return runAlertTask(alert, alertDeps(deps ?? defaultDeps(native)));
  const action = parseNativeCallAction(data);
  if (action) await handleNativeCallAction(action, deps ?? defaultDeps(native));
}

function alertDeps(deps: HeadlessDeps): AlertDeps {
  return {
    ...deps,
    displayed: async (companyId, eventId) => {
      const { user } = await deps.request<{ user?: { id?: string } }>("/auth/session");
      const deviceId = user?.id ? await deps.deviceFor(user.id) : null;
      if (deviceId) await deps.receipt(companyId, eventId, deviceId);
    },
    changed: async () => (await import("../notifications")).notificationsChanged(),
    // Loaded on use: a call that rings must not wait for the pages of the app.
    chatIsOpen: async (id) => (await import("../features/notifications/usePush")).chatIsOpen(id),
  };
}

/**
 * M10-T07.3: the chat of the call, and whether a locked phone may name its group. It runs next to the ringing. An
 * older server, or no answer, leaves the group hidden.
 */
async function describeCall(deps: HeadlessDeps, companyId: string, deviceId: string, call: IncomingInvitation & { conversationId?: string }) {
  let show = false;
  if (call.conversationName)
    show = await deps
      .request<{ showDetails?: boolean }>(`/companies/${encodeURIComponent(companyId)}/devices/${encodeURIComponent(deviceId)}/preferences`)
      .then((preferences) => preferences?.showDetails === true)
      .catch(() => false);
  await deps.native.describeCall?.(call.id, call.conversationId ?? "", show);
}

export async function handleNativeCallAction(action: NativeCallAction, deps: HeadlessDeps): Promise<void> {
  if (action.action === "keep") {
    for (let check = 0; check < KEEP_CHECKS; check++) {
      const state = await deps.native.callState(action.callId).catch(() => "");
      if (state !== "answering" && state !== "connecting") return;
      await deps.sleep(KEEP_CHECK_MS);
    }
    return;
  }
  if (action.action !== "validate" && action.action !== "decline") return;
  // The app's in-app ringing (IncomingCall) yields to the native ring at once.
  if (action.action === "validate" && !nativeCallMirror.get(action.callId))
    nativeCallMirror.set({ callId: action.callId, companyId: action.companyId, state: "provisional" });
  if (!deps.token()) await deps.restore().catch(() => {});
  if (!deps.token()) {
    // Signed out on this phone: nothing may ring for anyone.
    nativeCallMirror.delete(action.callId);
    await deps.native.reset("signed_out").catch(() => {});
    return;
  }
  let userId = "";
  for (let attempt = 0; ; attempt++) {
    try {
      const session = await deps.request<{ user?: { id?: string }; companies?: Array<{ id: string }> }>("/auth/session");
      userId = session?.user?.id ?? "";
      if (!session?.companies?.some((c) => c.id === action.companyId)) {
        nativeCallMirror.delete(action.callId);
        await deps.native.dismissIncoming(action.callId, "unavailable").catch(() => {});
        return;
      }
      break;
    } catch (e) {
      const status = (e as { status?: unknown } | null)?.status;
      if (status === 401) {
        nativeCallMirror.delete(action.callId);
        await deps.native.reset("signed_out").catch(() => {});
        return;
      }
      // Offline or the server is unreachable: the provisional ring stays (the
      // native layer ends it at the ring expiry; answering asks the server).
      if (action.action !== "validate" || !(await waitForRetry(action, deps, attempt))) return;
    }
  }
  const deviceId = userId ? await deps.deviceFor(userId).catch(() => null) : null;
  if (!userId || !deviceId) {
    nativeCallMirror.delete(action.callId);
    await deps.native.dismissIncoming(action.callId, "unavailable").catch(() => {});
    return;
  }
  const ctx: NativeCallContext = {
    native: deps.native, request: deps.request, userId, deviceId, now: deps.now,
    describe: (call) => void describeCall(deps, action.companyId, deviceId, call).catch(() => {}),
  };
  if (action.action === "decline") {
    await declineFromNative(ctx, action);
    return;
  }
  for (let attempt = 0; ; attempt++) {
    const decision = await validateNativeCall(ctx, action);
    if (decision.type === "ring" && action.eventId) void deps.receipt(action.companyId, action.eventId, deviceId).catch(() => {});
    if (decision.type !== "retry" || !(await waitForRetry(action, deps, attempt))) return;
  }
}

/** Waits before another check; false once attempts or the ring time ran out. */
async function waitForRetry(action: NativeCallAction, deps: HeadlessDeps, attempt: number) {
  if (attempt + 1 >= VALIDATE_ATTEMPTS) return false;
  if (action.expiresAt !== undefined && deps.now() + VALIDATE_RETRY_MS >= action.expiresAt) return false;
  await deps.sleep(VALIDATE_RETRY_MS);
  return true;
}
