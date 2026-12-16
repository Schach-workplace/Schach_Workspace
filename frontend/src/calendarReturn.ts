// T050: returning from the calendar provider's sign-in page. The redirect
// URI cannot carry a fragment, so the app lands without a view. Only a
// sign-in this browser tab started (session marker) is recognised.
const PENDING = 'schach-calendar-pending';

export function startCalendarSignIn(company: string) {
  sessionStorage.setItem(PENDING, company);
}

export function calendarReturn(): { company: string; state: string; code: string } | null {
  const params = new URLSearchParams(window.location.search);
  const state = params.get('state');
  const code = params.get('code');
  if (!state || !code) return null;
  try {
    const company = sessionStorage.getItem(PENDING);
    return company ? { company, state, code } : null;
  } catch {
    return null; // Session storage is disabled: the sign-in cannot be ours.
  }
}

/** Opens the settings view, where the sign-in is completed. */
export function routeCalendarReturn() {
  if (calendarReturn() && !window.location.hash)
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#settings`);
}

/** Takes the sign-in once: the code leaves the address bar, the view stays. */
export function takeCalendarReturn(company: string) {
  const found = calendarReturn();
  if (!found || found.company !== company) return null;
  sessionStorage.removeItem(PENDING);
  window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  return { state: found.state, code: found.code };
}
