// T037: guests of one meeting occurrence, for members. Everyone who can read
// the meeting sees its lobby with each guest clearly labelled as a guest; the
// organizer also issues and revokes guest links and admits or removes guests
// (the minimal admission T038 builds on). A new link's URL is shown once,
// here, and never stored by the client.
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError, request } from '../data/api';
import {
  GUEST_LINK_EXPIRY_CHOICES,
  MAX_GUEST_LINK_USES,
  guestErrorText,
  guestLinkPaths,
  guestLinkProblem,
  guestLinkRequest,
  guestLinkStateLabel,
  guestStateLabel,
  parseGuestLinks,
  parseIssuedGuestLink,
  parseMeetingGuests,
  type GuestLink,
  type IssuedGuestLink,
  type MeetingGuest,
} from '../../../shared/communication/meetingGuests';

const LOBBY_REFRESH_MS = 5000;

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? guestErrorText(e.code, e.message) : fallback;
}

function expiryLabel(minutes: number | null) {
  if (minutes === null) return 'Until the meeting ends';
  if (minutes === 60) return '1 hour';
  if (minutes === 24 * 60) return '1 day';
  return `${Math.round(minutes / (24 * 60))} days`;
}

export function MeetingGuestsPanel({
  company,
  meetingId,
  occurrenceId,
  canManage,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  canManage: boolean;
}) {
  const [guests, setGuests] = useState<MeetingGuest[]>([]);
  const [links, setLinks] = useState<GuestLink[]>([]);
  const [issued, setIssued] = useState<IssuedGuestLink | null>(null);
  const [uses, setUses] = useState(1);
  const [expiry, setExpiry] = useState<number | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      setGuests(parseMeetingGuests(await request(guestLinkPaths.guests(company, meetingId, occurrenceId))));
      if (canManage) setLinks(parseGuestLinks(await request(guestLinkPaths.links(company, meetingId, occurrenceId))));
    } catch (e) {
      setNotice(errorText(e, 'Guests could not be loaded. Retry.'));
    }
  }, [company, meetingId, occurrenceId, canManage]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), LOBBY_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  async function act(key: string, run: () => Promise<unknown>) {
    setBusy(key);
    setNotice('');
    try {
      await run();
    } catch (e) {
      setNotice(errorText(e, 'The change could not be saved. Retry.'));
    } finally {
      setBusy('');
      void load();
    }
  }

  async function issue() {
    const problem = guestLinkProblem(uses, label);
    if (problem) {
      setNotice(problem);
      return;
    }
    await act('issue', async () => {
      const out = parseIssuedGuestLink(
        await request(guestLinkPaths.links(company, meetingId), {
          method: 'POST',
          body: guestLinkRequest({ occurrenceId, maxUses: uses, expiresInMinutes: expiry, label }),
        }),
      );
      if (!out) throw new Error('The link could not be read.');
      setIssued(out);
      setLabel('');
    });
  }

  const live = guests.filter((g) => g.state === 'waiting' || g.state === 'admitted');
  return (
    <div className="meeting-guests">
      {notice && (
        <p className="notice" role="alert">
          {notice}
        </p>
      )}
      <section aria-labelledby="meeting-guests-lobby">
        <h3 id="meeting-guests-lobby">Guests</h3>
        {guests.length === 0 ? (
          <p>No guests yet.</p>
        ) : (
          <ul aria-label="Meeting guests">
            {guests.map((g) => (
              <li key={g.id} aria-label={`${g.displayName}, guest, ${guestStateLabel(g)}`}>
                <span>
                  {g.displayName}
                  <span className="meeting-guest-badge">Guest</span>
                  <span className="meeting-meta"> · {guestStateLabel(g)}</span>
                </span>
                {canManage && (g.state === 'waiting' || g.state === 'admitted') && (
                  <span className="meeting-guests-actions">
                    {g.state === 'waiting' && (
                      <Button
                        className="button button-primary"
                        disabled={!!busy}
                        onClick={() =>
                          void act('admit' + g.id, () =>
                            request(guestLinkPaths.admit(company, meetingId, g.id), {
                              method: 'POST',
                              body: { expectedVersion: g.version },
                            }),
                          )
                        }
                      >
                        Admit
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="workspace"
                      className="button button-secondary"
                      disabled={!!busy}
                      onClick={() =>
                        void act('remove' + g.id, () =>
                          request(guestLinkPaths.remove(company, meetingId, g.id), {
                            method: 'POST',
                            body: { expectedVersion: g.version },
                          }),
                        )
                      }
                    >
                      {g.state === 'waiting' ? 'Turn away' : 'Remove'}
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {live.length > 0 && (
          <p className="meeting-meta">
            Guests see only this meeting and its meeting chat: no room messages, files, people or other work.
          </p>
        )}
      </section>
      {canManage && (
        <section aria-labelledby="meeting-guests-links">
          <h3 id="meeting-guests-links">Guest links</h3>
          <div className="meeting-guests-actions">
            <label>
              Uses{' '}
              <input
                type="number"
                min={1}
                max={MAX_GUEST_LINK_USES}
                value={uses}
                onChange={(e) => setUses(Number(e.target.value))}
              />
            </label>
            <label>
              Expires{' '}
              <select
                value={expiry === null ? '' : String(expiry)}
                onChange={(e) => setExpiry(e.target.value === '' ? null : Number(e.target.value))}
              >
                {GUEST_LINK_EXPIRY_CHOICES.map((m) => (
                  <option key={String(m)} value={m === null ? '' : String(m)}>
                    {expiryLabel(m)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Label{' '}
              <input value={label} maxLength={80} placeholder="e.g. Supplier" onChange={(e) => setLabel(e.target.value)} />
            </label>
            <Button className="button button-primary" disabled={!!busy} onClick={() => void issue()}>
              Create guest link
            </Button>
          </div>
          {issued && (
            <div className="meeting-guests-issued" role="status">
              <p>Copy this link now: it is shown only once. Anyone with it can ask to join this meeting.</p>
              <input readOnly aria-label="Guest link" value={issued.url} onFocus={(e) => e.target.select()} />
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                onClick={() => void navigator.clipboard?.writeText(issued.url)}
              >
                Copy link
              </Button>
            </div>
          )}
          {links.length > 0 && (
            <ul aria-label="Guest links">
              {links.map((l) => (
                <li key={l.id} aria-label={`${l.label || 'Guest link'}, ${guestLinkStateLabel(l.state)}`}>
                  <span>
                    {l.label || 'Guest link'}
                    <span className="meeting-meta">
                      {' '}
                      · {guestLinkStateLabel(l.state)} · {l.useCount}/{l.maxUses} used · until{' '}
                      {new Date(l.expiresAt).toLocaleString()}
                    </span>
                  </span>
                  {l.state !== 'revoked' && (
                    <Button
                      variant="secondary"
                      size="workspace"
                      className="button button-secondary"
                      disabled={!!busy}
                      onClick={() =>
                        void act('revoke' + l.id, () =>
                          request(guestLinkPaths.revoke(company, meetingId, l.id), { method: 'POST', body: {} }),
                        )
                      }
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
