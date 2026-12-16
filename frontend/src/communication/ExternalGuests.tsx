// T052: external sharing of one channel, for its members. Everyone in the
// channel sees who from outside reads it; a company admin in the channel also
// invites and revokes. The link of a new invitation is shown once, here, and
// never stored by the client; nothing is sent to the invited person by us.
import { useCallback, useEffect, useState } from 'react';
import { UserRoundPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { ApiError, request } from '../data/api';
import {
  EXTERNAL_CHANNEL_BADGE,
  EXTERNAL_CHANNEL_NOTICE,
  EXTERNAL_DAY_CHOICES,
  externalBadge,
  externalGuestStateText,
  externalGuestsPath,
  externalInviteProblem,
  externalRevokePath,
  parseExternalGuests,
  parseIssuedInvitation,
  type ExternalAuthor,
  type ExternalGuest,
  type ExternalGuestList,
  type ExternalHistory,
  type IssuedExternalInvitation,
} from '../../../shared/communication/externalChannels';
import '../styles/external-channel.css';

export function ExternalAuthorBadge({ author }: { author: ExternalAuthor }) {
  return <Badge className="connect-external-badge">{externalBadge(author)}</Badge>;
}

export function ExternalChannelBadge() {
  return <Badge className="connect-external-badge">{EXTERNAL_CHANNEL_BADGE}</Badge>;
}

/** Above the composer, for everyone who posts into a shared channel. */
export function ExternalChannelNotice() {
  return (
    <p className="connect-external-notice" role="note">
      <strong>{EXTERNAL_CHANNEL_BADGE}.</strong> {EXTERNAL_CHANNEL_NOTICE}
    </p>
  );
}

const day = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

export default function ExternalGuests({
  company,
  conversationId,
  fullHistoryAllowed,
  onChanged,
}: {
  company: string;
  conversationId: string;
  /** False for a channel whose own new members do not see earlier messages. */
  fullHistoryAllowed: boolean;
  onChanged: () => void;
}) {
  const base = `/companies/${encodeURIComponent(company)}`;
  const [list, setList] = useState<ExternalGuestList | null>(null);
  const [name, setName] = useState('');
  const [organization, setOrganization] = useState('');
  const [days, setDays] = useState('30');
  const [history, setHistory] = useState<ExternalHistory>('from_acceptance');
  const [issued, setIssued] = useState<IssuedExternalInvitation | null>(null);
  const [revoking, setRevoking] = useState<ExternalGuest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // The member API client, not the room command: a 404 here only means that
  // external sharing is off for this company, never that the room is lost.
  const load = useCallback(async () => {
    try {
      setList(parseExternalGuests(await request<unknown>(base + externalGuestsPath(conversationId))));
    } catch (e) {
      setList(null);
      if (!(e instanceof ApiError && e.status === 404)) setError('External guests could not be loaded. Retry.');
    }
  }, [base, conversationId]);
  useEffect(() => {
    setIssued(null);
    setError('');
    void load();
  }, [load]);

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await run();
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The change could not be saved. Retry.');
    } finally {
      setBusy(false);
    }
  }

  if (!list) {
    return error ? (
      <p role="alert" className="connect-error">
        {error}
      </p>
    ) : null;
  }
  if (!list.canManage && !list.guests.length) return null;
  const invite = () => {
    const problem = externalInviteProblem(name, organization);
    if (problem) {
      setError(problem);
      return;
    }
    void act(async () => {
      const out = parseIssuedInvitation(
        await request<unknown>(base + externalGuestsPath(conversationId), {
          method: 'POST',
          body: { name: name.trim(), organization: organization.trim(), expiresInDays: Number(days), history },
        }),
      );
      if (!out) throw new Error('unreadable');
      setIssued(out);
      setName('');
      setOrganization('');
    });
  };
  return (
    <section className="connect-settings-block connect-external" aria-labelledby="connect-external-title">
      <h3 id="connect-external-title" className="connect-settings-heading">
        People outside the company
      </h3>
      <p className="connect-hint">
        An external guest reads and posts in this channel only. It is not a company member and sees no
        other channel, task, file or the people directory.
      </p>
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {list.guests.length > 0 && (
        <ul className="connect-external-guests" aria-label="External guests">
          {list.guests.map((g) => (
            <li key={g.id}>
              <span>
                <strong>{g.name}</strong> <ExternalAuthorBadge author={g} />
                <small>
                  {externalGuestStateText(g)}
                  {g.state !== 'ended' && ` · Access until ${day(g.expiresAt)}`}
                  {g.state === 'invited' && g.inviteExpiresAt && ` · Link valid until ${day(g.inviteExpiresAt)}`}
                  {g.history === 'full' && ' · Reads earlier messages'}
                </small>
              </span>
              {list.canManage && g.state !== 'ended' && (
                <Button
                  className="button button-secondary button-small"
                  disabled={busy}
                  aria-label={`End access of ${g.name}`}
                  onClick={() => setRevoking(g)}
                >
                  End access
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {revoking && (
        <div role="group" aria-label="End external access" className="connect-external-confirm">
          <p role="alert">
            End the access of {revoking.name}? It stops at once and cannot be restored. Messages and files
            already posted stay in the channel.
          </p>
          <Button
            className="button button-primary button-small"
            disabled={busy}
            onClick={() => {
              const target = revoking;
              setRevoking(null);
              void act(async () => {
                await request(base + externalRevokePath(conversationId, target.id), { method: 'POST', body: {} });
                if (issued?.guest.id === target.id) setIssued(null);
              });
            }}
          >
            End access now
          </Button>
          <Button className="button button-secondary button-small" onClick={() => setRevoking(null)}>
            Keep access
          </Button>
        </div>
      )}
      {issued && (
        <div role="status" className="connect-external-issued">
          <p>
            Give this link to {issued.guest.name} yourself. It is shown only once, works for one person, and
            opens nothing until they accept.
          </p>
          <Input readOnly aria-label="Invitation link" value={issued.url} onFocus={(e) => e.target.select()} />
          <Button
            className="button button-secondary button-small"
            onClick={() => void navigator.clipboard?.writeText(issued.url)}
          >
            Copy link
          </Button>
        </div>
      )}
      {list.canInvite && (
        <form
          className="connect-external-invite"
          onSubmit={(e) => {
            e.preventDefault();
            invite();
          }}
        >
          <Label>
            Name
            <Input value={name} maxLength={60} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          </Label>
          <Label>
            Organization
            <Input value={organization} maxLength={80} autoComplete="off" onChange={(e) => setOrganization(e.target.value)} />
          </Label>
          <Label>
            <span>Access lasts</span>
            <WorkspaceSelect value={days} onValueChange={setDays} aria-label="Access lasts">
              {EXTERNAL_DAY_CHOICES.filter((d) => d <= list.maxDays).map((d) => (
                <SelectOption key={d} value={String(d)}>
                  {d === 1 ? '1 day' : `${d} days`}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </Label>
          {fullHistoryAllowed && (
            <Label>
              <span>Messages the guest can read</span>
              <WorkspaceSelect
                value={history}
                onValueChange={(v) => setHistory(v === 'full' ? 'full' : 'from_acceptance')}
                aria-label="Messages the guest can read"
              >
                <SelectOption value="from_acceptance">Only after they accept</SelectOption>
                <SelectOption value="full">Everything in this channel</SelectOption>
              </WorkspaceSelect>
            </Label>
          )}
          <Button type="submit" className="button button-primary" disabled={busy}>
            <UserRoundPlus size={16} aria-hidden="true" /> Create invitation link
          </Button>
        </form>
      )}
    </section>
  );
}
