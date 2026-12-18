// T018.02: the mobile client's scoped stores. Importing this module registers
// them; Workspace.tsx calls resetConnectScope from clearPrivate on sign-out,
// sign-in, company switch, a changed restore and a hard denial.
import { registerScopeReset } from "../../shared/communication/scopeStores";
import { clearCaptures } from "./capture";
import { resetRealtime } from "./realtime";
import { applyAppBadge } from "./appBadge";
import { installNativeCallSurface } from "./callsNative/bridge";
import { resetIosCallKit } from "./callsNative/iosCallKitState";

export {
  registerScopeReset,
  registeredScopeResets,
  resetConnectScope,
  type ScopeResetReason,
} from "../../shared/communication/scopeStores";

// Pending camera and picker captures hold company files and their owners.
registerScopeReset("captures", () => clearCaptures());

// Shared sockets are keyed by sign-in generation and company. A hard denial
// keeps them for still-mounted views (the server already revoked the
// subscriptions); sign-out and a company switch close them, and the views of
// the next scope open fresh ones.
registerScopeReset("realtime", (reason) => {
  if (reason !== "denied") resetRealtime();
});

// T026: the app icon badge counts the previous scope's unread notifications.
// Every reset clears it; the next scope's center sets its own count.
registerScopeReset("app_badge", () => applyAppBadge(0));

// T030: the Android call surface ends its calls, stops ringing and disarms on
// sign-out and a hard denial ("native_calls", shared/communication/scopeStores).
installNativeCallSurface();

// T031: iOS CallKit. Sign-out ends every CallKit call and stops VoIP pushes;
// a switch or a denial keeps ringing invitations (each is revalidated with the
// server, and the app's own active call ends with the switch already).
registerScopeReset("ios_callkit", (reason) => resetIosCallKit(reason));
