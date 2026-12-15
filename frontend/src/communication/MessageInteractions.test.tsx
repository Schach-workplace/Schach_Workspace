// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import MessageInteractions from './MessageInteractions';
import DailyTools from './DailyTools';

afterEach(cleanup);

function server(initial: { pinned: boolean; reactions: Record<string, [number, boolean]> }) {
  const state = structuredClone(initial);
  const calls: [string, unknown, string][] = [];
  const command = vi.fn(async (path: string, body: any, method = 'POST'): Promise<any> => {
    calls.push([path, body, method]);
    if (path.endsWith('/interactions'))
      return {
        messageId: 'm1',
        revision: 3,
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

it('reports load errors', async () => {
  const command = vi.fn(async () => {
    throw Error('Conversation access unavailable');
  });
  render(
    <MessageInteractions
      conversationId="c"
      message={{ id: 'm1', revision: 1 }}
      canReact={false}
      canPin={false}
      command={command}
    />,
  );
  await act(async () => {});
  expect(screen.getByRole('alert').textContent).toMatch(/access unavailable/);
});
