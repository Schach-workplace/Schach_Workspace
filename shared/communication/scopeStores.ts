// T018.02: the module-level stores both clients share. Importing this module
// registers them with the scope reset registry; each client adds its own stores
// (realtime sockets, captures, remembered preferences) next to its call sites.
import { clearAllBusinessAttempts } from "../business/attempts";
import { clearAllDrafts } from "./drafts";
import { clearExportRetryKeys } from "./exportSelection";
import { clearAllPresence } from "./presence";
import { registerScopeReset } from "./scopeReset";

/** Store names registered by this module, in order. */
export const sharedScopeStores = ["drafts", "business_attempts", "export_retry_keys", "presence"];

// Drafts carry message bodies, history positions and checkpoints.
registerScopeReset("drafts", () => clearAllDrafts());
// Frozen retry intents carry form payloads of the previous actor.
registerScopeReset("business_attempts", () => clearAllBusinessAttempts());
// Frozen export keys are scoped by company and conversation ID.
registerScopeReset("export_retry_keys", () => clearExportRetryKeys());
// T025: received presence, last seen and typing of the previous scope.
registerScopeReset("presence", () => clearAllPresence());

export {
  registerScopeReset,
  registeredScopeResets,
  resetConnectScope,
  type ScopeResetReason,
} from "./scopeReset";
