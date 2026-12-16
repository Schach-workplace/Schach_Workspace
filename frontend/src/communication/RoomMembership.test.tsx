// @vitest-environment happy-dom
// T020: join/leave with owner handover, history visibility, invitations and
// public bans on the web client.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import RoomMembership from './RoomMembership';
import RoomInvitations from './RoomInvitations';
import { ApiError } from '../data/api';
import { clearRoomInvitationCache } from '../../../shared/communication/membership';

vi.mock('../components/ConfirmationDialog', () => ({ useConfirmation: () => async () => true }));
vi.mock('@/components/ui/workspace-select', () => ({
  WorkspaceSelect: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    children: ReactNode;
  }) => (
    <select data-testid="select" value={value} onChange={(e) => onValueChange(e.target.value)}>
      {children}
    </select>
  ),
  SelectOption: ({ value, children }: { value?: string; children: ReactNode }) => (
    <option value={value ?? String(children)}>{children}</option>
  ),
}));

const TOKEN = 'cri_' + 'ab'.repeat(32);
const data = {
  me: { id: 'olivia', name: 'Olivia', role: 'member' },
  people: [
    { id: 'olivia', name: 'Olivia', active: true },
    { id: 'bob', name: 'Bob', active: true },
    { id: 'carol', name: 'Carol', active: true },
  ],
} as any;
const room = (extra: Record<string, unknown> = {}) =>
  ({
    id: 'r1',
    companyId: 'c1',
    title: 'Board',
    kind: 'channel',
    public: false,
    version: 4,
    archived: false,
    ...extra,
  }) as any;
const members = [
  { userId: 'olivia', role: 'owner', active: true },
  { userId: 'bob', role: 'member', active: true },
] as any;

afterEach(() => {
  cleanup();
  clearRoomInvitationCache();
  window.location.hash = '';
});

describe('RoomMembership', () => {
  it('makes the owner hand over before leaving (T020.03)', async () => {
    const command = vi.fn(async () => ({}));
    render(
      <RoomMembership
        conversation={room({ permissions: { leave: true, joined: true } })}
        members={members}
        data={data}
        command={command as any}
        companyId="c1"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Choose a new owner');
    expect(command).not.toHaveBeenCalledWith('/conversations/r1/leave', expect.anything());
    fireEvent.change(screen.getAllByTestId('select')[0], { target: { value: 'bob' } });
    fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/r1/leave', { transferTo: 'bob' }));
  });

  it('joins a public channel and explains its history rule', async () => {
    const command = vi.fn(async () => ({}));
    render(
      <RoomMembership
        conversation={room({ public: true, historyVisibility: 'from_join', permissions: { join: true, joined: false } })}
        members={[]}
        data={data}
        command={command as any}
        companyId="c1"
      />,
    );
    expect(screen.getByText(/from the point they join/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Join channel' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/r1/join', {}));
  });

  it('changes history visibility with the room version', async () => {
    const command = vi.fn(async () => ({}));
    render(
      <RoomMembership
        conversation={room({ public: true, permissions: { setHistoryVisibility: true, joined: true } })}
        members={members}
        data={data}
        command={command as any}
        companyId="c1"
      />,
    );
    fireEvent.change(screen.getByTestId('select'), { target: { value: 'from_join' } });
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith(
        '/conversations/r1',
        { expectedVersion: 4, historyVisibility: 'from_join' },
        'PATCH',
      ),
    );
  });

  it('hides the visibility control when the only change is not allowed (owner of a from_join channel)', () => {
    const owner = { joined: true, setHistoryVisibility: true, setHistoryFromJoin: true, setHistoryFull: false };
    const { unmount } = render(
      <RoomMembership
        conversation={room({ public: true, historyVisibility: 'from_join', permissions: owner })}
        members={members}
        data={data}
        command={vi.fn(async () => ({})) as any}
        companyId="c1"
      />,
    );
    expect(screen.queryByTestId('select')).toBeNull();
    unmount();
    render(
      <RoomMembership
        conversation={room({ public: true, permissions: owner })}
        members={members}
        data={data}
        command={vi.fn(async () => ({})) as any}
        companyId="c1"
      />,
    );
    expect(screen.queryByTestId('select')).not.toBeNull();
  });

  it('invites a person and shows the link once, with the token only in the fragment', async () => {
    const command = vi.fn(async (path: string, _body: unknown, method?: string) => {
      if (method === 'GET') return { invitations: [] };
      if (path.endsWith('/invitations')) return { token: TOKEN, invitation: { id: 'rinv_1' } };
      return {};
    });
    render(
      <RoomMembership
        conversation={room({ permissions: { invite: true, joined: true, manage: true } })}
        members={members}
        data={data}
        command={command as any}
        companyId="c1"
        origin="https://work.example.test"
      />,
    );
    const [person, expiry] = screen.getAllByTestId('select');
    fireEvent.change(person, { target: { value: 'carol' } });
    fireEvent.change(expiry, { target: { value: '24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));
    const link = (await screen.findByLabelText('Invitation link')) as HTMLInputElement;
    expect(command).toHaveBeenCalledWith('/conversations/r1/invitations', { userId: 'carol', expiresInHours: 24 });
    expect(link.value).toBe(`https://work.example.test/#connect?company=c1&roomInvite=${TOKEN}`);
  });

  it('lists bans and lifts one; shows the ban message for a banned user', async () => {
    const command = vi.fn(async (path: string, _body: unknown, method?: string) => {
      if (method === 'GET') return { bans: [{ userId: 'bob', reason: 'spam', displayName: 'Bob' }] };
      if (method === 'DELETE') return {};
      throw new ApiError('denied', 403, 'room_banned');
    });
    render(
      <RoomMembership
        conversation={room({ public: true, permissions: { ban: true, joined: true } })}
        members={members}
        data={data}
        command={command as any}
        companyId="c1"
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Lift ban for Bob' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/r1/bans/bob', undefined, 'DELETE'));
    fireEvent.change(screen.getByTestId('select'), { target: { value: 'carol' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect((await screen.findByRole('alert')).textContent).toContain('A moderator banned you from this channel.');
  });

  it('offers nothing new against a server without T020', () => {
    render(
      <RoomMembership
        conversation={room({ public: true, permissions: { post: true, manage: true } })}
        members={members}
        data={data}
        command={vi.fn()}
        companyId="c1"
      />,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('RoomInvitations', () => {
  it('accepts a pending invitation and opens the room', async () => {
    const onJoined = vi.fn();
    const command = vi.fn(async (path: string, _body: unknown, method?: string) =>
      method === 'GET'
        ? {
            invitations: [
              {
                id: 'rinv_1',
                conversationId: 'r1',
                inviteeId: 'bob',
                invitedBy: 'olivia',
                status: 'pending',
                createdAt: '2026-12-16T00:00:00Z',
                expiresAt: '2099-01-01T00:00:00Z',
                roomTitle: 'Board',
                inviterName: 'Olivia',
              },
            ],
          }
        : path.endsWith('/accept')
          ? { conversationId: 'r1' }
          : {},
    );
    render(<RoomInvitations command={command as any} companyId="c1" userId="bob" onJoined={onJoined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept invitation to Board' }));
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith('r1'));
    expect(command).toHaveBeenCalledWith('/connect/v2/room-invitations/rinv_1/accept', {});
  });

  it('reads an invitation link from the fragment, clears it and sends the token in the body', async () => {
    window.location.hash = `#connect?company=c1&roomInvite=${TOKEN}`;
    const onJoined = vi.fn();
    const command = vi.fn(async (_path: string, _body: unknown, method?: string) =>
      method === 'GET' ? { invitations: [] } : { conversationId: 'r9' },
    );
    render(<RoomInvitations command={command as any} companyId="c1" userId="bob" onJoined={onJoined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept invitation' }));
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith('r9'));
    expect(command).toHaveBeenCalledWith('/connect/v2/room-invitations/accept', { token: TOKEN });
    expect(window.location.hash).not.toContain(TOKEN);
  });

  it('ignores a link for another company', async () => {
    window.location.hash = `#connect?company=other&roomInvite=${TOKEN}`;
    const command = vi.fn(async () => ({ invitations: [] }));
    render(<RoomInvitations command={command as any} companyId="c1" userId="bob" onJoined={vi.fn()} />);
    await waitFor(() => expect(command).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Accept invitation' })).toBeNull();
  });
});
