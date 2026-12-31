// T018.02: the mobile client's scoped stores. Importing this module registers
// them; Workspace.tsx calls resetConnectScope from clearPrivate on sign-out,
// sign-in, company switch, a changed restore and a hard denial.
import { registerScopeReset } from "../../shared/communication/scopeStores";
import { clearCaptures } from "./capture";
import { resetRealtime } from "./realtime";
import { applyAppBadge } from "./appBadge";
import { installNativeCallSurface } from "./callsNative/bridge";
import { resetIosCallKit } from "./callsNative/iosCallKitState";
import { savedData } from "./features/shell/savedData";
import { keptForms } from "./features/shell/keepForm";
import { keepLook } from "./features/look/companyLook";
import { openedRecently } from "./features/search/openedRecently";

export {
  registerScopeReset,
  registeredScopeResets,
  resetConnectScope,
  type ScopeResetReason,
} from "../../shared/communication/scopeStores";

// Pending camera and picker captures hold company files and their owners.
registerScopeReset("captures", () => clearCaptures());

// M2-T05: the last company data for times without internet. Every reason
// deletes its key and its files.
registerScopeReset("saved_data", () => void savedData.reset());
// M2-T06: what was typed in forms that are open or were not sent.
registerScopeReset("kept_forms", () => keptForms.clear());
// M3-T04: the kind and ID of the records the person opened last.
registerScopeReset("opened_recently", () => void openedRecently.clear());

// The look of the company for the next start. After a sign-out the phone shows both companies again.
registerScopeReset("company_look", (reason) => {
  if (reason === "logout") void keepLook(null);
});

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
