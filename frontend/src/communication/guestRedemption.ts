// The invitation stays in memory. Session storage can recover a lost reply
// if the guest reopens the same invitation in this tab within the retry window.
const WINDOW_MS = 30 * 60_000;
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export async function guestRedemptionStorage(invite: string): Promise<string | null> {
  if (!invite || !crypto.subtle) return null;
  try {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(invite));
    return 'workspace.guest-redemption.' + hex(new Uint8Array(hash));
  } catch {
    return null;
  }
}

export function loadGuestRedemption(storage: string | null): string {
  if (!storage) return '';
  try {
    const raw = sessionStorage.getItem(storage);
    if (raw) {
      const { secret, until } = JSON.parse(raw);
      if (typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret) && Number(until) > Date.now()) return secret;
      sessionStorage.removeItem(storage);
    }
  } catch {
    // Restricted storage still permits in-memory retries.
  }
  return '';
}

export function createGuestRedemption(storage: string | null): string {
  const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
  if (storage) {
    try {
      sessionStorage.setItem(storage, JSON.stringify({ secret, until: Date.now() + WINDOW_MS }));
    } catch {
      // The caller retains the secret for this page.
    }
  }
  return secret;
}

export function clearGuestRedemption(storage: string | null) {
  if (storage) {
    try {
      sessionStorage.removeItem(storage);
    } catch {
      // No storage permission.
    }
  }
}
