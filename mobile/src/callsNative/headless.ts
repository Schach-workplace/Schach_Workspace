// T030: the headless JS task the native layer starts for a native call
// action while the app may not be running (locked phone, background, cold
// start): re-validate a pushed invitation, or decline. Answering needs the
// call room UI and is handled by NativeCallHost once the app opens.
import * as SecureStore from "expo-secure-store";
import { client } from "../client";
import { nativeCallMirror } from "../../../shared/communication/nativeCallMirror";
import { reportNotificationReceipt } from "../notifications";
import { nativeCalls, parseNativeCallAction, type NativeCallAction, type SchachNativeCallsModule } from "./bridge";
import { declineFromNative, validateNativeCall, type NativeCallContext } from "./controller";

/** While the server cannot be reached, re-check this often until the ring expires. */
export const VALIDATE_RETRY_MS = 3000;
const VALIDATE_ATTEMPTS = 8;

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
      path.startsWith("/companies/") ? client.requestCall(path, method, body) : client.request(path, method, body),
    deviceFor: (userId) => SecureStore.getItemAsync("schach.device." + userId),
    receipt: (companyId, eventId, deviceId) => reportNotificationReceipt(companyId, eventId, deviceId, "displayed"),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  };
}

/** Entry point registered with AppRegistry.registerHeadlessTask (index.ts). */
export async function runNativeCallTask(data: unknown, deps?: HeadlessDeps): Promise<void> {
  const action = parseNativeCallAction(data);
  const native = deps?.native ?? nativeCalls();
  if (!action || !native) return;
  await handleNativeCallAction(action, deps ?? defaultDeps(native));
}

export async function handleNativeCallAction(action: NativeCallAction, deps: HeadlessDeps): Promise<void> {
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
  const ctx: NativeCallContext = { native: deps.native, request: deps.request, userId, deviceId, now: deps.now };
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
