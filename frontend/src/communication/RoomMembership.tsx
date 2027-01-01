// Connect 2.0 T020: join/leave, owner handover, history visibility,
// invitations to private rooms and public channel bans. Every action is
// offered only when the server's room permissions allow it; the server
// enforces them again.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { useConfirmation } from '../components/ConfirmationDialog';
import { ApiError } from '../data/api';
import {
  canChooseHistoryVisibility,
  historyRuleText,
  historyVisibilityOf,
  membershipActions,
  membershipErrorText,
  ownerCandidates,
  planLeave,
  roomInvitationLink,
  showHistoryVisibilityControl,
  visibilityChangeOpensHistory,
  type HistoryVisibility,
  type RoomBan,
  type RoomInvitation,
} from '../../../shared/communication/membership';
import type { Conversation, Member } from './types';
import { useEverybody } from './useCompanyPeople';
import type { WorkspaceData } from '../types';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

export function membershipError(e: unknown): string {
  const code = e instanceof ApiError ? e.code : undefined;
  return membershipErrorText(code) ?? (e as Error).message;
}

const EXPIRY_OPTIONS = [
  { hours: 24, label: '1 day' },
  { hours: 168, label: '7 days' },
  { hours: 720, label: '30 days' },
];

export default function RoomMembership({
  conversation,
  members,
  data,
  command,
  companyId,
  origin = window.location.origin,
}: {
  conversation: Conversation & { historyVisibility?: string };
  members: Member[];
  data: WorkspaceData;
  command: Command;
  companyId: string;
  origin?: string;
}) {
  const confirm = useConfirmation();
  const actions = membershipActions(conversation.permissions, conversation);
  const visibility = historyVisibilityOf(conversation);
  const mine = members.find((m) => m.userId === data.me.id);
  const [error, setError] = useState('');
  const [transferTo, setTransferTo] = useState('');
  const [invitee, setInvitee] = useState('');
  const [expiry, setExpiry] = useState('168');
  const [link, setLink] = useState('');
  const [invitations, setInvitations] = useState<RoomInvitation[]>([]);
  const [bans, setBans] = useState<RoomBan[]>([]);
  const [banTarget, setBanTarget] = useState('');
  const [banReason, setBanReason] = useState('');
  const colleagues = useEverybody(companyId, data.people, data.me.id).people;
  const name = (id: string) => [...data.people, ...colleagues].find((p) => p.id === id)?.name ?? 'Company member';
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError('');
    } catch (e) {
      setError(membershipError(e));
    }
  };
  const room = `/conversations/${conversation.id}`;

  useEffect(() => {
    if (!actions.canInvite) return;
    void Promise.resolve()
      .then(() => command<{ invitations?: RoomInvitation[] }>(`${room}/invitations`, undefined, 'GET'))
      .then((r) => setInvitations(r?.invitations ?? []))
      .catch(() => setInvitations([]));
  }, [room, actions.canInvite, conversation.version]);
  useEffect(() => {
    if (!actions.canBan) return;
    void Promise.resolve()
      .then(() => command<{ bans?: RoomBan[] }>(`${room}/bans`, undefined, 'GET'))
      .then((r) => setBans(r?.bans ?? []))
      .catch(() => setBans([]));
  }, [room, actions.canBan, conversation.version]);

  const leave = async () => {
    const plan = planLeave(mine, members, transferTo);
    if (plan.blocked === 'no_other_member') {
      setError('You are the only member. Archive the room instead, or add a member who can own it.');
      return;
    }
    if (plan.blocked) {
      setError('Choose a new owner before you leave.');
      return;
    }
    const ok = await confirm({
      title: conversation.public ? 'Leave this channel?' : 'Leave this room?',
      description: conversation.public
        ? 'You stop getting its messages and notifications. You can still read it under its history setting and join again.'
        : 'You lose access to it. Rejoining needs a new invitation and starts with new messages only.',
      confirmLabel: 'Leave',
    });
    if (ok) await run(() => command(`${room}/leave`, plan.body));
  };

  const setVisibility = async (next: HistoryVisibility) => {
    if (next === visibility) return;
    if (
      visibilityChangeOpensHistory(visibility, next) &&
      !(await confirm({
        title: 'Show the full history to every member?',
        description: 'Members who joined after this channel switched to “from join” will see earlier messages too.',
        confirmLabel: 'Show full history',
      }))
    )
      return;
    await run(() =>
      command(room, { expectedVersion: conversation.version, historyVisibility: next }, 'PATCH'),
    );
  };

  const invite = () =>
    run(async () => {
      const r = await command<{ token: string }>(`${room}/invitations`, {
        userId: invitee,
        expiresInHours: Number(expiry),
      });
      // The link is shown once; the server never returns the token again.
      setLink(roomInvitationLink(origin, companyId, r.token));
      setInvitee('');
    });

  const outsiders = colleagues.filter((p) => !members.some((m) => m.userId === p.id));

  return (
    <div className="connect-settings-block" aria-label="Membership">
      <h3>Membership</h3>
      <p className="connect-settings-hint">{historyRuleText(conversation)}</p>
      {showHistoryVisibilityControl(actions, visibility) && (
        <Label>
          History for new members
          <WorkspaceSelect
            value={visibility}
            onValueChange={(v) => void setVisibility(v as HistoryVisibility)}
          >
            {/* Only leadership may reopen full history (T002.01). */}
            <SelectOption value="full" disabled={visibility !== 'full' && !canChooseHistoryVisibility(actions, 'full')}>
              Full history
            </SelectOption>
            <SelectOption
              value="from_join"
              disabled={visibility !== 'from_join' && !canChooseHistoryVisibility(actions, 'from_join')}
            >
              From when they join
            </SelectOption>
          </WorkspaceSelect>
        </Label>
      )}
      {actions.canJoin && (
        <Button
          className="button button-primary"
          onClick={() => void run(() => command(`${room}/join`, {}))}
        >
          Join channel
        </Button>
      )}
      {actions.canLeave && (
        <div className="connect-add-member">
          {mine?.role === 'owner' && (
            <Label>
              New owner
              <WorkspaceSelect value={transferTo} onValueChange={setTransferTo}>
                <SelectOption value="">Choose before leaving</SelectOption>
                {ownerCandidates(data.me.id, members).map((m) => (
                  <SelectOption key={m.userId} value={m.userId}>
                    {m.displayName ?? name(m.userId)}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </Label>
          )}
          <Button className="button button-secondary connect-danger" onClick={() => void leave()}>
            {conversation.public ? 'Leave channel' : 'Leave room'}
          </Button>
        </div>
      )}
      {actions.canInvite && (
        <div className="connect-add-member" aria-label="Invite to this room">
          <Label>
            Invite
            <WorkspaceSelect value={invitee} onValueChange={setInvitee}>
              <SelectOption value="">Choose a company member</SelectOption>
              {outsiders.map((p) => (
                <SelectOption key={p.id} value={p.id}>
                  {p.name}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </Label>
          <Label>
            Expires after
            <WorkspaceSelect value={expiry} onValueChange={setExpiry}>
              {EXPIRY_OPTIONS.map((o) => (
                <SelectOption key={o.hours} value={String(o.hours)}>
                  {o.label}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </Label>
          <Button className="button button-secondary" disabled={!invitee} onClick={() => void invite()}>
            Send invitation
          </Button>
        </div>
      )}
      {link && (
        <p className="connect-settings-hint" role="status">
          Invitation sent. Only the invited person can use this link:{' '}
          <input readOnly aria-label="Invitation link" value={link} onFocus={(e) => e.currentTarget.select()} />
          <Button
            className="button button-secondary button-small"
            onClick={() => void navigator.clipboard?.writeText(link).catch(() => {})}
          >
            Copy link
          </Button>
        </p>
      )}
      {actions.canInvite && invitations.length > 0 && (
        <ul className="connect-member-list" aria-label="Invitations">
          {invitations.map((i) => (
            <li key={i.id}>
              <span className="connect-member-name">
                <strong>{i.inviteeName || name(i.inviteeId)}</strong> <span>{i.status}</span>
              </span>
              {i.status === 'pending' && (
                <Button
                  className="button button-secondary button-small"
                  aria-label={`Revoke invitation for ${i.inviteeName || name(i.inviteeId)}`}
                  onClick={() =>
                    void run(async () => {
                      await command(`${room}/invitations/${i.id}`, undefined, 'DELETE');
                      setInvitations((rows) =>
                        rows.map((r) => (r.id === i.id ? { ...r, status: 'revoked' } : r)),
                      );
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
      {actions.canBan && (
        <div className="connect-add-member" aria-label="Bans">
          <Label>
            Ban from this channel
            <WorkspaceSelect value={banTarget} onValueChange={setBanTarget}>
              <SelectOption value="">Choose a person</SelectOption>
              {colleagues
                .filter((p) => !bans.some((b) => b.userId === p.id))
                .map((p) => (
                  <SelectOption key={p.id} value={p.id}>
                    {p.name}
                  </SelectOption>
                ))}
            </WorkspaceSelect>
          </Label>
          <Label>
            Reason
            <input
              value={banReason}
              maxLength={500}
              onChange={(e) => setBanReason(e.target.value)}
              aria-label="Ban reason"
            />
          </Label>
          <Button
            className="button button-secondary connect-danger"
            disabled={!banTarget}
            onClick={async () => {
              if (
                !(await confirm({
                  title: 'Ban this person?',
                  description:
                    'They lose access to this channel, its messages, calls and notifications, and cannot rejoin until the ban is lifted.',
                  confirmLabel: 'Ban',
                }))
              )
                return;
              await run(async () => {
                await command(`${room}/bans`, { userId: banTarget, reason: banReason });
                setBanTarget('');
                setBanReason('');
              });
            }}
          >
            Ban
          </Button>
          {bans.length > 0 && (
            <ul className="connect-member-list" aria-label="Banned people">
              {bans.map((b) => (
                <li key={b.userId}>
                  <span className="connect-member-name">
                    <strong>{b.displayName || name(b.userId)}</strong>
                    {b.reason && <span>{b.reason}</span>}
                  </span>
                  <Button
                    className="button button-secondary button-small"
                    aria-label={`Lift ban for ${b.displayName || name(b.userId)}`}
                    onClick={() =>
                      void run(async () => {
                        await command(`${room}/bans/${b.userId}`, undefined, 'DELETE');
                        setBans((rows) => rows.filter((r) => r.userId !== b.userId));
                      })
                    }
                  >
                    Lift ban
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </div>
  );
}
