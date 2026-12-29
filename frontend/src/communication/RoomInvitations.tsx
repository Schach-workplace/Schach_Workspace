import { workspaceRouteHash, replaceWorkspaceHash, subscribeWorkspaceLocation } from '../navigation/location';
// Connect 2.0 T020.02: the invitee's pending room invitations, and an
// invitation link opened in this browser (#connect?company=..&roomInvite=..).
// The token is read from the fragment once, removed from the address bar and
// sent only in the accept request body.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  parseRoomInvitation,
  pendingInvitations,
  rememberRoomInvitations,
  rememberedRoomInvitations,
  type RoomInvitation,
} from '../../../shared/communication/membership';
import { membershipError } from './RoomMembership';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

export default function RoomInvitations({
  command,
  companyId,
  userId,
  onJoined,
}: {
  command: Command;
  companyId: string;
  userId: string;
  onJoined: (conversationId: string) => void;
}) {
  const [rows, setRows] = useState<RoomInvitation[]>(() => rememberedRoomInvitations(companyId, userId));
  const [linkToken, setLinkToken] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!companyId || !userId) return;
    setRows(rememberedRoomInvitations(companyId, userId));
    let live = true;
    void Promise.resolve()
      .then(() => command<{ invitations?: RoomInvitation[] }>('/connect/v2/room-invitations', undefined, 'GET'))
      .then((r) => {
        if (!live) return;
        const pending = pendingInvitations(r?.invitations ?? []);
        rememberRoomInvitations(companyId, userId, pending);
        setRows(pending);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [companyId, userId]);

  useEffect(() => {
    const capture = () => {
      const parsed = parseRoomInvitation(workspaceRouteHash());
      if (!parsed || (parsed.companyId && parsed.companyId !== companyId)) return;
      setLinkToken(parsed.token);
      // Keep the token out of history and later copies of the address.
      replaceWorkspaceHash('connect');
    };
    capture();
    return subscribeWorkspaceLocation(capture);
  }, [companyId]);

  const respond = async (body: Record<string, string>, path: string, accept: boolean, id?: string) => {
    try {
      const r = await command<{ conversationId?: string }>(path, body);
      setError('');
      const next = rows.filter((row) => row.id !== id);
      setRows(next);
      rememberRoomInvitations(companyId, userId, next);
      if (accept && r.conversationId) onJoined(r.conversationId);
    } catch (e) {
      setError(membershipError(e));
    }
  };

  if (rows.length === 0 && !linkToken && !error) return null;
  return (
    <section className="connect-settings-block" aria-label="Room invitations">
      {linkToken && (
        <p>
          You opened an invitation link.{' '}
          <Button
            className="button button-primary button-small"
            onClick={async () => {
              await respond({ token: linkToken }, '/connect/v2/room-invitations/accept', true);
              setLinkToken('');
            }}
          >
            Accept invitation
          </Button>{' '}
          <Button className="button button-secondary button-small" onClick={() => setLinkToken('')}>
            Dismiss
          </Button>
        </p>
      )}
      {rows.length > 0 && (
        <ul className="connect-member-list">
          {rows.map((row) => (
            <li key={row.id}>
              <span className="connect-member-name">
                <strong>{row.roomTitle || 'Private room'}</strong>
                <span>{row.inviterName ? `Invited by ${row.inviterName}` : 'Invitation'}</span>
              </span>
              <span className="connect-member-actions">
                <Button
                  className="button button-primary button-small"
                  aria-label={`Accept invitation to ${row.roomTitle || 'private room'}`}
                  onClick={() =>
                    void respond({}, `/connect/v2/room-invitations/${row.id}/accept`, true, row.id)
                  }
                >
                  Accept
                </Button>
                <Button
                  className="button button-secondary button-small"
                  aria-label={`Decline invitation to ${row.roomTitle || 'private room'}`}
                  onClick={() =>
                    void respond({}, `/connect/v2/room-invitations/${row.id}/decline`, false, row.id)
                  }
                >
                  Decline
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </section>
  );
}
