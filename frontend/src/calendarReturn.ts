// T050: returning from the calendar provider's sign-in page. main.tsx imports
// this module first, so the one-time code and state leave the address bar (and
// the history entry) before any other module, request or log can read them.
// They are kept in memory only, and only for a sign-in this browser tab
// started (session marker). The server also binds the state to the session.
const PENDING = 'schach-calendar-pending';
const OAUTH_PARAMS = ['code', 'state', 'error', 'error_description', 'error_uri', 'scope', 'iss', 'session_state', 'authuser', 'prompt', 'hd'];

export type CalendarReturn = { company: string } & ({ state: string; code: string } | { error: string });

let pending: CalendarReturn | null = null;

export function startCalendarSignIn(company: string) {
  sessionStorage.setItem(PENDING, company);
}

/** The provider's text is never shown: only fixed copy for known codes. */
function calendarErrorText(code: string): string {
  return code === 'access_denied'
    ? 'The calendar sign-in was cancelled. Nothing was connected.'
    : 'The calendar provider did not complete the sign-in. Try again.';
}

/** Reads and strips an OAuth return from the URL. Runs once, at app start. */
export function captureCalendarReturn() {
  pending = null;
  const params = new URLSearchParams(window.location.search);
  const state = params.get('state');
  const code = params.get('code');
  const error = params.get('error');
  if (!state || (!code && !error)) return;
  let company: string | null = null;
  try {
    company = sessionStorage.getItem(PENDING);
    sessionStorage.removeItem(PENDING);
  } catch {
    // Session storage is disabled: the sign-in cannot be ours.
  }
  for (const name of OAUTH_PARAMS) params.delete(name);
  const query = params.toString();
  // The provider cannot return a fragment; open the settings that finish it.
  const hash = window.location.hash || (company ? '#settings' : '');
  window.history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : '') + hash);
  if (!company) return;
  pending = error || !code ? { company, error: calendarErrorText(error ?? '') } : { company, state, code };
}

export const hasCalendarReturn = () => pending !== null;
export const calendarReturnCompany = () => pending?.company;

/** Takes the sign-in once, for the company that started it. */
export function takeCalendarReturn(company: string): CalendarReturn | null {
  if (pending?.company !== company) return null;
  const found = pending;
  pending = null;
  return found;
}

captureCalendarReturn();
