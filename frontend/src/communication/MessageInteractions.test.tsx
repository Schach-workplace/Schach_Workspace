// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import MessageInteractions from './MessageInteractions';
import MessageSigns from './MessageSigns';
import DailyTools from './DailyTools';

afterEach(cleanup);

function server(initial: { pinned: boolean; reactions: Record<string, [number, boolean]> }) {
  const state = { ...structuredClone(initial), revision: 3, failCommand: false, failLoad: false };
  const calls: [string, unknown, string][] = [];
  const command = vi.fn(async (path: string, body: any, method = 'POST'): Promise<any> => {
    calls.push([path, body, method]);
    if (path.endsWith('/interactions') && state.failLoad) throw Error('Network unavailable');
    if (!path.endsWith('/interactions') && state.failCommand) throw Error('Command rejected');
    if (path.endsWith('/interactions'))
      return {
        messageId: 'm1',
        revision: state.revision,
        pinned: state.pinned,
        reactions: ['👍', '👎', '❤️', '🎉', '✅', '👀', '❓'].map((emoji) => ({
          emoji,
          count: state.reactions[emoji]?.[0] ?? 0,
          reacted: state.reactions[emoji]?.[1] ?? false,
        })),
      };
    if (path.endsWith('/reactions')) {
      const [count, mine] = state.reactions[body.emoji] ?? [0, false];
      if (body.active !== mine) state.reactions[body.emoji] = [count + (body.active ? 1 : -1), body.active];
      return { ok: true };
    }
    if (path.endsWith('/pin')) {
      state.pinned = body.pinned;
      return { ok: true };
    }
    throw Error('unexpected ' + path);
  });
  return { state, calls, command };
}

it('shows every supported reaction with selected state and accessible counts, and toggles off', async () => {
  const api = server({ pinned: false, reactions: { '🎉': [2, true], '👍': [1, false] } });
  render(
    <MessageInteractions
      conversationId="c"
      message={{ id: 'm1', revision: 3 }}
      canReact
      canPin={false}
      command={api.command}
    />,
  );
  await act(async () => {});
  const buttons = screen.getAllByRole('button', { name: /reaction/i });
  expect(buttons).toHaveLength(7);
  const party = screen.getByRole('button', { name: /^Celebrate 🎉: 2 reactions, including yours/ });
  expect(party.getAttribute('aria-pressed')).toBe('true');
  expect(
    screen.getByRole('button', { name: /^Thumbs up 👍: 1 reaction, you have not reacted/ }).getAttribute('aria-pressed'),
  ).toBe('false');
  expect(screen.queryByRole('button', { name: /pin/i })).toBeNull();

  await act(async () => fireEvent.click(party));
  expect(api.calls).toContainEqual(['/conversations/c/messages/m1/reactions', { emoji: '🎉', active: false }, 'POST']);
  const after = screen.getByRole('button', { name: /^Celebrate 🎉: 1 reaction, you have not reacted/ });
  expect(after.getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('status').textContent).toMatch(/Celebrate reaction removed/);

  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Question ❓/ })));
  expect(api.calls).toContainEqual(['/conversations/c/messages/m1/reactions', { emoji: '❓', active: true }, 'POST']);
  expect(screen.getByRole('button', { name: /^Question ❓: 1 reaction, including yours/ })).toBeTruthy();
});

it('offers unpin for a pinned message and pin again after unpinning', async () => {
  const api = server({ pinned: true, reactions: {} });
  render(
    <MessageInteractions
      conversationId="c"
      message={{ id: 'm1', revision: 3 }}
      canReact
      canPin
      command={api.command}
    />,
  );
  await act(async () => {});
  const unpin = screen.getByRole('button', { name: /^Unpin message/ });
  await act(async () => fireEvent.click(unpin));
  expect(api.calls).toContainEqual(['/conversations/c/messages/m1/pin', { pinned: false, expectedRevision: 3 }, 'POST']);
  expect(screen.getByRole('button', { name: /^Pin message/ })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toMatch(/Message unpinned/);
});

it('announces the pinned message count in the pins list heading', async () => {
  const command = vi.fn(async (path: string): Promise<any> =>
    path.endsWith('/pins')
      ? { messages: [{ id: 'p1', conversationId: 'c', senderId: 'u', body: 'Pinned', revision: 1 }] }
      : { conversations: [] },
  );
  render(
    <DailyTools
      initialMode="pins"
      conversation="c"
      data={{ me: { id: 'u' }, people: [], company: {} } as any}
      command={command as any}
      select={() => {}}
    />,
  );
  await act(async () => {});
  expect(screen.getByRole('heading', { name: 'Pins in this conversation: 1 message' })).toBeTruthy();
});

it('keeps reactions visible but disabled for read-only participants', async () => {
  const api = server({ pinned: true, reactions: { '👍': [1, false] } });
  render(
    <MessageInteractions
      conversationId="c"
      message={{ id: 'm1', revision: 3 }}
      canReact={false}
      canPin={false}
      command={api.command}
    />,
  );
  await act(async () => {});
  const buttons = screen.getAllByRole('button', { name: /reaction/i }) as HTMLButtonElement[];
  expect(buttons).toHaveLength(7);
  expect(buttons.every((b) => b.disabled)).toBe(true);
});

it('reports load errors with a retry that recovers', async () => {
  const api = server({ pinned: false, reactions: { '👍': [1, false] } });
  api.state.failLoad = true;
  render(
    <MessageInteractions
      conversationId="c"
      message={{ id: 'm1', revision: 1 }}
      canReact
      canPin={false}
      command={api.command}
    />,
  );
  await act(async () => {});
  expect(screen.getByRole('alert').textContent).toMatch(/Network unavailable/);
  api.state.failLoad = false;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Retry loading reactions/ })));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getAllByRole('button', { name: /reaction/i })).toHaveLength(7);
});

it('rolls back the optimistic reaction when the command fails and re-reads the server', async () => {
  const api = server({ pinned: false, reactions: { '🎉': [2, true] } });
  render(
    <MessageInteractions conversationId="c" message={{ id: 'm1', revision: 3 }} canReact canPin command={api.command} />,
  );
  await act(async () => {});
  api.state.failCommand = true;
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: /^Celebrate 🎉: 2 reactions, including yours/ })),
  );
  expect(screen.getByRole('button', { name: /^Celebrate 🎉: 2 reactions, including yours/ }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(screen.getByRole('alert').textContent).toMatch(/Command rejected/);
  expect(api.calls.filter(([path]) => path.endsWith('/interactions'))).toHaveLength(2);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Unpin|^Pin message/ })));
  expect(screen.getByRole('button', { name: /^Pin message/ })).toBeTruthy();
});

it('keeps the rolled-back state and warns when both the command and the reload fail', async () => {
  const api = server({ pinned: true, reactions: { '👍': [1, false] } });
  render(
    <MessageInteractions conversationId="c" message={{ id: 'm1', revision: 3 }} canReact canPin command={api.command} />,
  );
  await act(async () => {});
  api.state.failCommand = true;
  api.state.failLoad = true;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Thumbs up 👍/ })));
  expect(
    screen.getByRole('button', { name: /^Thumbs up 👍: 1 reaction, you have not reacted/ }).getAttribute('aria-pressed'),
  ).toBe('false');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Unpin message/ })));
  expect(screen.getByRole('button', { name: /^Unpin message/ })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('Reactions may be out of date — reopen to refresh');
  expect(screen.getByRole('alert').textContent).toContain('Reactions may be out of date — reopen to refresh');
  expect(screen.getByRole('alert').textContent).toContain('Command rejected');
});

it('pins with the revision returned by the server, not the stale prop', async () => {
  const api = server({ pinned: false, reactions: {} });
  api.state.revision = 5;
  render(
    <MessageInteractions conversationId="c" message={{ id: 'm1', revision: 3 }} canReact canPin command={api.command} />,
  );
  await act(async () => {});
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Pin message/ })));
  expect(api.calls).toContainEqual(['/conversations/c/messages/m1/pin', { pinned: true, expectedRevision: 5 }, 'POST']);
});

it('shows the reactions under a message, and a press adds or takes back my own', async () => {
  const onReact = vi.fn(async () => {});
  const reactions = [
    { emoji: '👍', count: 3, reacted: false },
    { emoji: '🙏', count: 1, reacted: true },
    { emoji: '🎉', count: 0, reacted: false },
  ];
  const { rerender } = render(<MessageSigns reactions={reactions} canReact onReact={onReact} />);
  expect(screen.getAllByRole('button')).toHaveLength(2);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Thumbs up/ })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /🙏/ })));
  expect(onReact.mock.calls).toEqual([['👍', true], ['🙏', false]]);
  onReact.mockRejectedValueOnce(new Error('No connection.'));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Thumbs up/ })));
  expect(screen.getByRole('alert').textContent).toBe('No connection.');
  rerender(<MessageSigns reactions={reactions} canReact={false} onReact={onReact} />);
  expect((screen.getByRole('button', { name: /^Thumbs up/ }) as HTMLButtonElement).disabled).toBe(true);
  rerender(<MessageSigns canReact onReact={onReact} />);
  expect(screen.queryByRole('group')).toBeNull();
});
