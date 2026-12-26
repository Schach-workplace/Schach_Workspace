// @vitest-environment happy-dom
import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import { useCommunication } from './store';
import { clearAllDrafts } from './drafts';
import { AWAY_LIMIT_MS } from '../../../shared/awayTime';
/** Hides the tab for this long. The timers of the page run, so the limit is really reached. */
async function hideFor(ms: number) {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await act(async () => {
    env.hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function comeBack() {
  await act(async () => {
    env.hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
  });
}
const env = vi.hoisted(() => ({ hidden: false, release: null as any, hold: '' }));
// T017: the delivery reporter registers a device; keep tests off the network.
vi.mock('./webDevice', () => ({ registerWebDevice: async () => 'device-test' }));
vi.mock('./api', () => ({
  streamURL: () => '',
  communicationRequest: async (_: string, path: string) => {
    const value =
      path === '/conversations'
        ? { conversations: [{ id: 'a', title: 'Private title' }], cursor: '', hasMore: false }
        : path === '/conversations/a'
          ? {
              conversation: { id: 'a', title: 'Private title', version: 1 },
              members: [{ userId: 'u', epoch: 1, role: 'member' }],
            }
          : path.includes('/sync')
            ? { events: [], cursor: 'e', hasMore: false }
            : {
                messages: [
                  { id: 'm', sequence: 1, revision: 1, body: 'Private body', removed: false },
                ],
                cursor: 'older',
                hasMore: true,
              };
    return env.hold === path ? new Promise((r) => (env.release = () => r(value))) : value;
  },
}));
beforeEach(() => {
  clearAllDrafts();
  env.hidden = false;
  env.release = null;
  env.hold = '';
  vi.stubGlobal('WebSocket', undefined);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
    env.hidden ? 'hidden' : 'visible',
  );
});
afterEach(() => {
  cleanup();
  clearAllDrafts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it.each(['metadata', 'history', 'older', 'list', 'command'])(
  'rejects a late %s response after the tab was hidden for the whole limit',
  async (lane) => {
    const { result } = renderHook(() => useCommunication('c', 'u'));
    act(() => result.current.select('a'));
    await waitFor(() => expect(result.current.messages.length).toBe(1));
    let pending: Promise<unknown> = Promise.resolve();
    if (lane === 'metadata') {
      env.hold = '/conversations/a';
      act(() => {
        pending = result.current.refresh();
      });
    }
    if (lane === 'history') {
      env.hold = '/conversations/a/sync?cursor=e&include=messages';
      act(() => {
        pending = result.current.refresh();
      });
    }
    if (lane === 'older') {
      env.hold = '/conversations/a/messages?cursor=older';
      act(() => {
        pending = result.current.loadMore();
      });
    }
    if (lane === 'list') {
      env.hold = '/conversations';
      act(() => {
        pending = result.current.refreshList();
      });
    }
    if (lane === 'command') {
      env.hold = '/conversations/a/action';
      act(() => {
        pending = result.current.command(env.hold, {}).catch((e) => e);
      });
    }
    await waitFor(() => expect(env.release).toBeTruthy());
    await hideFor(AWAY_LIMIT_MS + 1000);
    expect(result.current.conversation).toBeNull();
    await act(async () => {
      env.release();
      await pending;
    });
    expect(result.current.conversation).toBeNull();
    expect(result.current.messages).toEqual([]);
    expect(result.current.conversations).toEqual([]);
    if (lane === 'command') expect(await pending).toBeInstanceOf(Error);
  },
);

it('keeps the chat on the page during a short absence, and asks for news after it', async () => {
  const { result } = renderHook(() => useCommunication('c', 'u'));
  act(() => result.current.select('a'));
  await waitFor(() => expect(result.current.messages.length).toBe(1));
  await hideFor(20_000);
  expect(result.current.conversation?.id).toBe('a');
  expect(result.current.messages).toHaveLength(1);
  expect(result.current.conversations).toHaveLength(1);
  env.hold = '/conversations/a';
  await comeBack();
  // The question about the access runs behind the page, which does not go empty meanwhile
  await waitFor(() => expect(env.release).toBeTruthy());
  expect(result.current.messages).toHaveLength(1);
  await act(async () => env.release());
  expect(result.current.messages).toHaveLength(1);
});

it('loads the chat again after the whole limit', async () => {
  const { result } = renderHook(() => useCommunication('c', 'u'));
  act(() => result.current.select('a'));
  await waitFor(() => expect(result.current.messages.length).toBe(1));
  await hideFor(AWAY_LIMIT_MS + 1000);
  expect(result.current.messages).toEqual([]);
  expect(result.current.conversations).toEqual([]);
  await comeBack();
  await waitFor(() => expect(result.current.messages.length).toBe(1));
  await waitFor(() => expect(result.current.conversations.length).toBe(1));
});
