// T018.02: the web client's scoped stores. Importing this module registers them;
// store.tsx calls resetConnectScope on logout, company switch and hard denial.
import { registerScopeReset } from '../../../shared/communication/scopeStores';
import { resetRealtime } from './realtime';
import { forgetWebPush } from './notifications';

export {
  registerScopeReset,
  registeredScopeResets,
  resetConnectScope,
  type ScopeResetReason,
} from '../../../shared/communication/scopeStores';

// Shared sockets are keyed by company and user. A hard denial keeps them for the
// views that are still mounted (the server has already revoked the
// subscriptions); logout and a company switch close them, and the views of the
// next scope open fresh ones.
registerScopeReset('realtime', (reason) => {
  if (reason !== 'denied') resetRealtime();
});

// The remembered company belongs to the previous person on a shared browser.
// (The typed sign-in address is pre-session state; App.tsx erases it as soon
// as a session exists, and a 401 must not erase it during sign-in.)
registerScopeReset('remembered_preferences', (reason) => {
  if (reason !== 'logout') return;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const name = localStorage.key(i);
      if (name && /^schach\.workspace\.[^.]+\.company$/.test(name)) localStorage.removeItem(name);
    }
  } catch {
    /* Storage can be unavailable (private mode); nothing was remembered then. */
  }
});

// T026.02: a browser's Web Push subscription belongs to the person who signed
// in; sign-out unsubscribes it so the next person gets none of their hints.
registerScopeReset('web_push', (reason) => {
  if (reason === 'logout') void forgetWebPush();
});
