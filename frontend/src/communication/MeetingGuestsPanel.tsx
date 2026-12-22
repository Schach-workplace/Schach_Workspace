// T037: guests of one meeting occurrence, for members. Everyone who can read
// the meeting sees its lobby with each guest clearly labelled as a guest; the
// organizer also issues and revokes guest links and admits or removes guests
// (the minimal admission T038 builds on). A new link's URL is shown once,
// here, and never stored by the client.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Copy, Link2, Share2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SelectOption, WorkspaceSelect } from '@/components/ui/workspace-select';
import { ApiError, request } from '../data/api';
import {
  GUEST_LINK_EXPIRY_CHOICES,
  MAX_GUEST_LINK_USES,
  guestErrorText,
  guestLinkPaths,
  guestLinkProblem,
  guestLinkRequest,
  guestLinkShareable,
  guestLinkStateLabel,
  guestStateLabel,
  parseGuestLinks,
  parseIssuedGuestLink,
  parseGuestHistoryPage,
  mergeMeetingGuestPages,
  type GuestLink,
  type IssuedGuestLink,
  type MeetingGuest,
} from '../../../shared/communication/meetingGuests';
import './MeetingAccess.css';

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

type MeetingGuestsPanelProps = {
  company: string;
  meetingId: string;
  occurrenceId: string;
  canManage: boolean;
  linksOnly?: boolean;
};

export function MeetingGuestsPanel(props: MeetingGuestsPanelProps) {
  return <MeetingGuestsPanelContent key={JSON.stringify([props.company, props.meetingId, props.occurrenceId, props.canManage, props.linksOnly])} {...props} />;
}

function MeetingGuestsPanelContent({
  company,
  meetingId,
  occurrenceId,
  canManage,
  linksOnly = false,
}: MeetingGuestsPanelProps) {
  const [guestPage, setGuestPage] = useState({ guests: [] as MeetingGuest[], nextHistoryCursor: '' });
  const [olderGuests, setOlderGuests] = useState<MeetingGuest[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const guests = mergeMeetingGuestPages(guestPage.guests, olderGuests);
  const nextHistoryCursor = olderCursor ?? guestPage.nextHistoryCursor;
  const [links, setLinks] = useState<GuestLink[]>([]);
  const [issued, setIssued] = useState<IssuedGuestLink | null>(null);
  const issuedDetails = issued && (links.find((link) => link.id === issued.link.id) ?? issued.link);
  const [uses, setUses] = useState(1);
  const [expiry, setExpiry] = useState<number | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const linkField = useRef<HTMLInputElement>(null);
  const issuedBox = useRef<HTMLDivElement>(null);
  const fieldId = useId();

  const load = useCallback(async () => {
    try {
      if (!linksOnly) setGuestPage(
        parseGuestHistoryPage(await request(guestLinkPaths.guests(company, meetingId, occurrenceId))),
      );
      if (canManage)
        setLinks(
          parseGuestLinks(await request(guestLinkPaths.links(company, meetingId, occurrenceId))),
        );
    } catch (e) {
      setNotice(errorText(e, 'Guests could not be loaded. Retry.'));
    }
  }, [company, meetingId, occurrenceId, canManage, linksOnly]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), LOBBY_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (issued) issuedBox.current?.scrollIntoView?.({ block: 'nearest' });
  }, [issued]);

  useEffect(() => {
    if (!issued) return;
    const clear = () => {
      setIssued(null);
      setCopyStatus('');
    };
    if (!guestLinkShareable(issued.link, links)) {
      clear();
      return;
    }
    const remaining = Date.parse(links.find((link) => link.id === issued.link.id)?.expiresAt ?? issued.link.expiresAt) - Date.now();
    // Long scheduled meetings may expire beyond a browser timer's range.
    // The normal list refresh will re-evaluate the deadline as it approaches.
    if (remaining > 2_147_483_647) return;
    const timer = window.setTimeout(clear, Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, [issued, links]);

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
      setCopyStatus('');
    });
  }

  async function moreHistory() {
    if (!nextHistoryCursor) return;
    await act('history', async () => {
      const page = parseGuestHistoryPage(await request(guestLinkPaths.guests(company, meetingId, occurrenceId, nextHistoryCursor)));
      setOlderGuests((previous) => mergeMeetingGuestPages(previous, page.guests));
      setOlderCursor(page.nextHistoryCursor);
    });
  }

  const live = guests.filter((g) => g.state === 'waiting' || g.state === 'admitted');
  async function copyLink() {
    if (!issued || !guestLinkShareable(issued.link, links)) return;
    try {
      await navigator.clipboard.writeText(issued.url);
      setCopyStatus('Link copied.');
    } catch {
      linkField.current?.focus();
      linkField.current?.select();
      setCopyStatus('Link selected. Copy it with your keyboard.');
    }
  }
  async function shareLink() {
    if (!issued || !guestLinkShareable(issued.link, links)) return;
    try {
      await navigator.share({ title: 'Join a Workspace meeting', url: issued.url });
      setCopyStatus('Link shared.');
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      await copyLink();
    }
  }
  return (
    <div className="meeting-guests">
      {notice && (
        <Alert variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      {!linksOnly && <section className="meeting-access-section" aria-labelledby={fieldId + '-lobby'}>
        <h3 id={fieldId + '-lobby'}>Guest lobby</h3>
        {guests.length === 0 ? (
          <p className="meeting-access-empty">No guests have requested to join yet.</p>
        ) : (
          <ul aria-label="Meeting guests">
            {guests.map((g) => (
              <li
                className="meeting-access-row"
                key={g.id}
                aria-label={`${g.displayName}, guest, ${guestStateLabel(g)}`}
              >
                <div className="meeting-access-detail">
                  <div className="meeting-access-name">
                    <strong>{g.displayName}</strong>
                    <Badge variant="secondary">Guest</Badge>
                  </div>
                  <small>{guestStateLabel(g)}</small>
                </div>
                {canManage && (g.state === 'waiting' || g.state === 'admitted') && (
                  <span className="meeting-guests-actions">
                    {g.state === 'waiting' && (
                      <Button
                        variant="default"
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
                      variant="outline"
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
        {nextHistoryCursor && <Button variant="outline" disabled={!!busy} onClick={() => void moreHistory()}>Load earlier guests</Button>}
        {live.length > 0 && (
          <p className="meeting-meta">
            Guests see only this meeting and its meeting chat: no room messages, files, people or
            other work.
          </p>
        )}
      </section>}
      {canManage && (
        <section className="meeting-access-section" aria-labelledby={fieldId + '-links'}>
          <h3 id={fieldId + '-links'}>Guest links</h3>
          <FieldGroup
            as="form"
            noValidate
            className="meeting-guest-link-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) void issue();
            }}
          >
            <Field>
              <FieldLabel htmlFor={fieldId + '-uses'}>Uses</FieldLabel>
              <Input
                id={fieldId + '-uses'}
                type="number"
                min={1}
                max={MAX_GUEST_LINK_USES}
                value={uses}
                onChange={(e) => setUses(Number(e.target.value))}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={fieldId + '-expires'}>Expires</FieldLabel>
              <WorkspaceSelect
                id={fieldId + '-expires'}
                value={expiry === null ? '' : String(expiry)}
                onValueChange={(value) => setExpiry(value === '' ? null : Number(value))}
              >
                {GUEST_LINK_EXPIRY_CHOICES.map((m) => (
                  <SelectOption key={String(m)} value={m === null ? '' : String(m)}>
                    {expiryLabel(m)}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </Field>
            <Field className="meeting-guest-link-label">
              <FieldLabel htmlFor={fieldId + '-label'}>Label (optional)</FieldLabel>
              <Input
                id={fieldId + '-label'}
                value={label}
                maxLength={80}
                placeholder="e.g. Supplier"
                onChange={(e) => setLabel(e.target.value)}
              />
            </Field>
            <Button
              type="submit"
              className="meeting-guest-link-submit"
              variant="default"
              disabled={!!busy}
            >
              <Link2 data-icon="inline-start" aria-hidden="true" />
              Create guest link
            </Button>
          </FieldGroup>
          {issued && issuedDetails && guestLinkShareable(issued.link, links) && (
            <div ref={issuedBox} className="meeting-guests-issued">
              <p role="status">{copyStatus || 'Copy this link now. It’s shown only once.'}</p>
              <p>Expires {new Date(issuedDetails.expiresAt).toLocaleString()} · {issuedDetails.maxUses - issuedDetails.useCount} {issuedDetails.maxUses - issuedDetails.useCount === 1 ? 'guest can' : 'guests can'} still use this link.</p>
              <div className="meeting-guest-copy">
                <Input
                  ref={linkField}
                  readOnly
                  aria-label="Guest link"
                  value={issued.url}
                  onFocus={(e) => e.target.select()}
                />
                <Button type="button" variant="outline" onClick={() => void copyLink()}>
                  <Copy data-icon="inline-start" aria-hidden="true" />
                  Copy link
                </Button>
                {typeof navigator.share === 'function' && (
                  <Button type="button" variant="default" onClick={() => void shareLink()}>
                    <Share2 data-icon="inline-start" aria-hidden="true" />
                    Share link
                  </Button>
                )}
              </div>
            </div>
          )}
          {links.length > 0 && (
            <ul aria-label="Guest links">
              {links.map((l) => (
                <li
                  className="meeting-access-row"
                  key={l.id}
                  aria-label={`${l.label || 'Guest link'}, ${guestLinkStateLabel(l.state)}`}
                >
                  <div className="meeting-access-detail">
                    <strong>{l.label || 'Guest link'}</strong>
                    <small>
                      {guestLinkStateLabel(l.state)} · {l.useCount}/{l.maxUses} used · until{' '}
                      {new Date(l.expiresAt).toLocaleString()}
                    </small>
                  </div>
                  {l.state !== 'revoked' && (
                    <Button
                      variant="outline"
                      disabled={!!busy}
                      onClick={() =>
                        void act('revoke' + l.id, async () => {
                          await request(guestLinkPaths.revoke(company, meetingId, l.id), {
                            method: 'POST',
                            body: {},
                          });
                          if (issued?.link.id === l.id) {
                            setIssued(null);
                            setCopyStatus('');
                          }
                        })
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
