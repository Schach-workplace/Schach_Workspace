// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HuddleCard from './Huddle';

const room = { id: 'vr', conversationId: 'c1', name: 'Team voice', kind: 'audio', state: 'open', threadRootId: 'msg1', generation: 1, version: 3, createdBy: 'u1' };
const session = (users: string[]) => ({
  call: { id: 'call1', kind: 'audio', state: 'active', version: 1, mode: 'voice_room' },
  roster: users.map((userId) => ({ userId, state: 'media_active' })),
  occupied: users.length,
  joined: users.includes('me'),
});
const names: Record<string, string> = { a: 'Alice', b: 'Bob' };

function setup(state: unknown, extra: Partial<Parameters<typeof HuddleCard>[0]> = {}) {
  const command = vi.fn(async (path: string, body?: unknown, method?: string) => {
    if (method === 'GET') return state;
    return {};
  });
  const onJoin = vi.fn(async () => undefined);
  render(
    <HuddleCard
      conversation="c1"
      companyId="cmp1"
      command={command as never}
      nameOf={(id) => names[id] ?? ''}
      userId="me"
      canAct
      onJoin={onJoin}
      {...extra}
    />,
  );
  return { command, onJoin };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('HuddleCard', () => {
  it('shows the voice room, its occupied badge and roster, and joins without ringing', async () => {
    const { onJoin } = setup({ voiceRoom: room, session: session(['a', 'b']), canJoin: true, canManage: false });
    expect(await screen.findByText('Team voice')).toBeTruthy();
    expect(screen.getByRole('status', { name: '2 people in Team voice' })).toBeTruthy();
    expect(screen.getByText('Alice and Bob are here.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Notes thread/ }).getAttribute('href')).toContain('message=msg1');
    fireEvent.click(screen.getByRole('button', { name: 'Join Team voice' }));
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ kind: 'audio', startThread: false }));
  });

  it('offers a huddle with an optional thread message where nothing runs', async () => {
    const { onJoin } = setup({ voiceRoom: null, session: null, canJoin: true, canManage: false });
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Start huddle' }));
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ kind: 'audio', startThread: true }));
    expect(screen.getByText('No huddle right now')).toBeTruthy();
  });

  it('is read-only for a reader who may not join', async () => {
    setup({ voiceRoom: room, session: session(['a']), canJoin: false, canManage: false }, { canAct: false });
    expect(await screen.findByText('Alice is here.')).toBeTruthy();
    expect(screen.getByText(/cannot join/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Join/ })).toBeNull();
  });

  it('shows nothing for an older server or a hidden room', async () => {
    const command = vi.fn(async () => {
      throw new Error('not found');
    });
    const { container } = render(
      <HuddleCard conversation="c1" command={command as never} nameOf={() => ''} userId="me" canAct />,
    );
    await waitFor(() => expect(command).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('lets a manager create the voice room', async () => {
    const { command } = setup({ voiceRoom: null, session: null, canJoin: true, canManage: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a voice room to this channel' }));
    fireEvent.change(screen.getByLabelText('Voice room name'), { target: { value: 'Standup' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create voice room' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/c1/voice-room', { name: 'Standup' }));
  });

  it('archives and deletes with the current version', async () => {
    const confirm = vi.fn(() => true);
    window.confirm = confirm;
    const { command } = setup({ voiceRoom: room, session: null, canJoin: true, canManage: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Archive voice room' }));
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith('/conversations/c1/voice-room', { expectedVersion: 3, archived: true }, 'PATCH'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete voice room' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/c1/voice-room', { expectedVersion: 3 }, 'DELETE'));
    expect(confirm).toHaveBeenCalled();
  });

  it('re-reads the roster while the room is occupied', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { command } = setup({ voiceRoom: room, session: session(['a']), canJoin: true, canManage: false });
    await screen.findByText('Alice is here.');
    // The effects of the first answer run first: only then does the timer exist
    await act(async () => {});
    const before = command.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_100);
    });
    await waitFor(() => expect(command.mock.calls.length).toBeGreaterThan(before));
  });
});
