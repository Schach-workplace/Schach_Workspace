// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HuddleCard from './Huddle';
import WebinarCard from './WebinarCard';

const webinar = {
  id: 'w', title: 'Town hall', description: 'Results', startsAt: '2026-12-20T10:00:00Z',
  registrationRequired: true, questionsOpen: true, state: 'open', version: 3,
};

function setup(state: Record<string, unknown>, questions: unknown[] = [], canModerate = false) {
  let failures = 0;
  const command = vi.fn(async (path: string, _body?: unknown, method?: string) => {
    if (path.endsWith('/registrations')) return { registrations: [{ userId: 'b', note: 'From Bob' }] };
    if (path.endsWith('/questions') && method === 'GET') return { questions, canModerate };
    if (path.endsWith('/questions') && failures-- > 0) throw new Error('Response lost');
    if (method === 'GET') return { webinar, canManage: false, canRegister: true, registered: false, full: false, ...state };
    return {};
  });
  render(<WebinarCard conversation="c1" command={command as never} nameOf={(id) => (id === 'b' ? 'Bob' : '')} userId="me" />);
  return { command, failNext: (n: number) => (failures = n) };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('WebinarCard', () => {
  it('registers with a private note and shows a member no host controls', async () => {
    const { command } = setup({});
    fireEvent.change(await screen.findByLabelText(/Note for the hosts/), { target: { value: ' Hello ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/c1/webinar/registration', { note: 'Hello' }));
    expect(screen.queryByRole('button', { name: /Registrations/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Close webinar/ })).toBeNull();
  });

  it('offers no registration when it is full and withdraws an existing one', async () => {
    setup({ full: true });
    expect(await screen.findByText('All places are taken.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Register' })).toBeNull();
    cleanup();
    const { command } = setup({ registered: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw registration' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/c1/webinar/registration', undefined, 'DELETE'));
  });

  it('shows a host the registrations and closes with the version', async () => {
    const { command } = setup({ canManage: true, registrations: 1, audienceCap: 50 });
    fireEvent.click(await screen.findByRole('button', { name: 'Registrations (1 of 50)' }));
    expect(await screen.findByText(/From Bob/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close webinar' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/c1/webinar', { expectedVersion: 3, state: 'closed' }, 'PATCH'));
  });

  it('sends a question once, also after a lost answer', async () => {
    const { command, failNext } = setup({ registered: true }, [{ id: 'q', authorId: 'me', body: 'Mine?', state: 'pending' }]);
    expect(await screen.findByText(/Waiting for a host/)).toBeTruthy();
    failNext(1);
    fireEvent.change(screen.getByLabelText('Ask a question'), { target: { value: 'When?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    const sent = () => command.mock.calls.filter(([path, , method]) => path.endsWith('/questions') && method !== 'GET').map(([, body]) => body);
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[0]).toEqual(sent()[1]);
  });

  it('lets a host moderate a question', async () => {
    const { command } = setup({ canManage: true }, [{ id: 'q', authorId: 'b', body: 'When?', state: 'pending' }], true);
    fireEvent.click(await screen.findByRole('button', { name: 'Show to everyone: When?' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/c1/webinar/questions/q', { state: 'approved' }));
  });
});

describe('HuddleCard with a stage', () => {
  const room = { id: 'vr', conversationId: 'c1', name: 'Town hall', kind: 'audio', state: 'open', threadRootId: '', generation: 1, version: 5, createdBy: 'a', stage: true, audienceCap: 50 };
  const card = (state: unknown) => {
    const command = vi.fn(async (path: string, _body?: unknown, method?: string) =>
      method === 'GET' ? (path.endsWith('/huddle') ? state : { webinar: null, canManage: false }) : {},
    );
    const onJoin = vi.fn(async () => undefined);
    render(<HuddleCard conversation="c1" command={command as never} nameOf={() => ''} userId="me" canAct onJoin={onJoin} />);
    return { command, onJoin };
  };

  it('tells a member to wait for the start, and declares stage support when joining', async () => {
    card({ voiceRoom: room, session: null, canJoin: false, canManage: false });
    expect(await screen.findByText(/A moderator starts it/)).toBeTruthy();
    cleanup();
    const call = { id: 'call', kind: 'audio', state: 'active', version: 1, mode: 'voice_room', stage: true };
    const { onJoin } = card({ voiceRoom: room, session: { call, roster: [], occupied: 4, joined: false }, canJoin: true, canManage: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Join Town hall' }));
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ kind: 'audio', startThread: false, stage: true }));
  });

  it('lets a moderator set the audience limit and switch the mode while nobody is in it', async () => {
    const { command } = card({ voiceRoom: room, session: null, canJoin: true, canManage: true });
    fireEvent.change(await screen.findByLabelText('Audience limit'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limit' }));
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith('/conversations/c1/voice-room', { expectedVersion: 5, audienceCap: 30 }, 'PATCH'),
    );
    const mode = screen.getByRole('button', { name: 'Make it a normal voice room' });
    await waitFor(() => expect(mode.hasAttribute('disabled')).toBe(false));
    fireEvent.click(mode);
    await waitFor(() => expect(command).toHaveBeenCalledWith('/conversations/c1/voice-room', { expectedVersion: 5, stage: false }, 'PATCH'));
  });
});
