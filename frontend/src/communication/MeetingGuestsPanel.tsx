// T037: guests of one meeting occurrence, for members. Everyone who can read
// the meeting sees its lobby with each guest clearly labelled as a guest; the
// organizer also issues and revokes guest links and admits or removes guests
// (the minimal admission T038 builds on). A new link's URL is shown once,
// here, and never stored by the client.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SelectOption, WorkspaceSelect } from '@/components/ui/workspace-select';
import { ApiError, request } from '../data/api';
import { GuestLinkBox } from './MeetingGuestLink';
import {
  DEFAULT_GUEST_LINK_USES,
  GUEST_LINK_EXPIRY_CHOICES,
  MAX_GUEST_LINK_USES,
  guestErrorText,
  guestLinkPaths,
  guestLinkProblem,
  guestLinkRequest,
  guestLinkShareable,
  guestLinkStateLabel,
  guestStateLabel,
  mergeGuestLinkPages,
  parseGuestLinkPage,
  parseIssuedGuestLink,
  parseMeetingGuest,
  parseGuestHistoryPage,
  mergeMeetingGuestPages,
  type GuestLink,
  type IssuedGuestLink,
  type MeetingGuest,
} from '../../../shared/communication/meetingGuests';
import './MeetingAccess.css';
import { useMeetingDecisions } from './useMeetingDecisions';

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
  const [linkPage, setLinkPage] = useState({ links: [] as GuestLink[], nextLinkCursor: '' });
  const [olderLinks, setOlderLinks] = useState<GuestLink[]>([]);
  const [olderLinkCursor, setOlderLinkCursor] = useState<string | null>(null);
  const { links } = linkPage;
  const visibleLinks = mergeGuestLinkPages(links, olderLinks);
  const nextLinkCursor = olderLinkCursor ?? linkPage.nextLinkCursor;
  const [issued, setIssued] = useState<IssuedGuestLink | null>(null);
  const issuedDetails = issued && (links.find((link) => link.id === issued.link.id) ?? issued.link);
  const [uses, setUses] = useState(DEFAULT_GUEST_LINK_USES);
  const [expiry, setExpiry] = useState<number | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState('');
  const decisions = useMeetingDecisions(company, meetingId, occurrenceId);
  const rowErrors = decisions.errors;
  const [revokeTarget, setRevokeTarget] = useState<GuestLink | null>(null);
  const [readNotice, setReadNotice] = useState('');
  const readFailed = !!readNotice;
  const active = useRef(false);
  const reads = useRef(0);
  const reading = useRef(false);
  const [notice, setNotice] = useState('');
  const issuedBox = useRef<HTMLDivElement>(null);
  const fieldId = useId();

  const load = useCallback(async (force = false) => {
    if (!active.current || (reading.current && !force)) return;
    const read = ++reads.current;
    reading.current = true;
    try {
      const [guests, links] = await Promise.all([
        linksOnly ? null : request(guestLinkPaths.guests(company, meetingId, occurrenceId), { signal: AbortSignal.timeout(15_000) }),
        canManage ? request(guestLinkPaths.links(company, meetingId, occurrenceId), { signal: AbortSignal.timeout(15_000) }) : null,
      ]);
      if (read !== reads.current) return;
      if (guests) setGuestPage(parseGuestHistoryPage(guests));
      if (links) setLinkPage(parseGuestLinkPage(links));
      setReadNotice('');
    } catch (e) {
      if (read !== reads.current) return;
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        setGuestPage({ guests: [], nextHistoryCursor: '' });
        setOlderGuests([]);
        setOlderCursor(null);
        setLinkPage({ links: [], nextLinkCursor: '' });
        setOlderLinks([]);
        setOlderLinkCursor(null);
        setIssued(null);
      }
      setReadNotice(errorText(e, 'Guests could not be loaded. Retry.'));
    } finally {
      if (read === reads.current) reading.current = false;
    }
  }, [company, meetingId, occurrenceId, canManage, linksOnly]);
  useEffect(() => {
    active.current = true;
    void load();
    const timer = window.setInterval(() => void load(), LOBBY_REFRESH_MS);
    return () => {
      active.current = false;
      reads.current++;
      reading.current = false;
      window.clearInterval(timer);
    };
  }, [load]);

  useEffect(() => {
    if (issued) issuedBox.current?.scrollIntoView?.({ block: 'nearest' });
  }, [issued]);

  useEffect(() => {
    if (!issued) return;
    const clear = () => setIssued(null);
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

  async function act(key: string, run: () => Promise<unknown>, fallback = 'The change could not be saved. Retry.') {
    setBusy(key);
    setNotice('');
    try {
      await run();
    } catch (e) {
      setNotice(errorText(e, fallback));
    } finally {
      setBusy('');
      void load(true);
    }
  }

  async function decide(guest: MeetingGuest, action: 'admit' | 'remove') {
    await decisions.run(guest.id, async () => {
      try {
        const path = action === 'admit' ? guestLinkPaths.admit : guestLinkPaths.remove;
        const out = await request<{ guest?: unknown }>(path(company, meetingId, guest.id), {
          method: 'POST',
          body: { expectedVersion: guest.version },
          signal: AbortSignal.timeout(15_000),
        });
        const saved = parseMeetingGuest(out?.guest);
        if (saved) {
          // A request started before this write cannot reintroduce the old version.
          reads.current++;
          setGuestPage((page) => ({ ...page, guests: page.guests.map((row) => row.id === saved.id && row.version < saved.version ? saved : row) }));
        }
      } catch (e) {
        throw new Error(errorText(e, 'The decision could not be confirmed. Check the guest and try again.'));
      } finally {
        await load(true);
      }
    });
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

  async function moreHistory() {
    if (!nextHistoryCursor) return;
    await act('history', async () => {
      const page = parseGuestHistoryPage(await request(guestLinkPaths.guests(company, meetingId, occurrenceId, nextHistoryCursor)));
      setOlderGuests((previous) => mergeMeetingGuestPages(previous, page.guests));
      setOlderCursor(page.nextHistoryCursor);
    });
  }

  async function moreLinks() {
    if (!nextLinkCursor || readFailed) return;
    await act('linkHistory', async () => {
      const page = parseGuestLinkPage(await request(guestLinkPaths.links(company, meetingId, occurrenceId, nextLinkCursor), { signal: AbortSignal.timeout(15_000) }));
      setOlderLinks((previous) => mergeGuestLinkPages(previous, page.links));
      setOlderLinkCursor(page.nextLinkCursor);
    }, 'Earlier links could not be loaded. Try again.');
  }

  const live = guests.filter((g) => g.state === 'waiting' || g.state === 'admitted');
  return (
    <div className="meeting-guests">
      {Object.keys(rowErrors).length > 0 && <p role="status">Some decisions need attention. Refresh the guest list to check the latest status.</p>}
      {readNotice && (
        <Alert variant="destructive"><AlertDescription>{readNotice}</AlertDescription>
          <Button variant="outline" onClick={() => void load(true)}>Refresh guests</Button>
        </Alert>
      )}
      {notice && (
        <Alert variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      {!linksOnly && <section className="meeting-access-section" aria-labelledby={fieldId + '-lobby'}>
        <h3 id={fieldId + '-lobby'}>Guest lobby</h3>
        <p role="status">{live.filter((guest) => guest.state === 'waiting').length} waiting</p>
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
                  <small>{[guestStateLabel(g), g.company, g.requestedAt && new Date(g.requestedAt).toLocaleTimeString()].filter(Boolean).join(' · ')}</small>
                  {rowErrors[g.id] && <small role="alert">{rowErrors[g.id]}</small>}
                </div>
                {canManage && (g.state === 'waiting' || g.state === 'admitted') && (
                  <span className="meeting-guests-actions">
                    {g.state === 'waiting' && (
                      <Button
                        variant="default"
                        disabled={readFailed || decisions.pending.has(g.id)}
                        onClick={() => void decide(g, 'admit')}
                      >
                        Approve
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      disabled={readFailed || decisions.pending.has(g.id)}
                      onClick={() => void decide(g, 'remove')}
                    >
                      {g.state === 'waiting' ? 'Reject' : 'Remove'}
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
            <details className="meeting-guest-link-more">
              <summary>More options</summary>
              <div>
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
              </div>
            </details>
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
          {issued && !readFailed && issuedDetails && guestLinkShareable(issued.link, links) && (
            <GuestLinkBox key={issued.link.id} issued={issued} details={issuedDetails} boxRef={issuedBox} />
          )}
          {revokeTarget && (
            <div className="meeting-access-section" role="group" aria-label="Confirm link revocation">
              <p>Revoking this link removes guests who are waiting or already approved through it.</p>
              <Button variant="outline" onClick={() => setRevokeTarget(null)} disabled={!!busy}>Keep link</Button>
              <Button variant="destructive" disabled={!!busy} onClick={() => void act('revoke' + revokeTarget.id, async () => {
                await request(guestLinkPaths.revoke(company, meetingId, revokeTarget.id), { method: 'POST', body: {} });
                setOlderLinks((previous) => previous.map((link) => link.id === revokeTarget.id ? { ...link, state: 'revoked' } : link));
                if (issued?.link.id === revokeTarget.id) setIssued(null);
                setRevokeTarget(null);
              })}>Revoke link</Button>
            </div>
          )}
          {!readFailed && visibleLinks.length > 0 && (
            <ul aria-label="Guest links">
              {visibleLinks.map((l) => (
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
                      onClick={() => setRevokeTarget(l)}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {nextLinkCursor && !readFailed && (
            <Button variant="outline" disabled={!!busy} onClick={() => void moreLinks()}>
              {busy === 'linkHistory' ? 'Loading links…' : 'Load earlier links'}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}
