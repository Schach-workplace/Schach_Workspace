// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AWAY_LIMIT_MS } from '../../../shared/awayTime';
import { watchAway } from './away';
import { useAttention } from './attention';
import { useExecutionRead } from './execution';

const store = vi.hoisted(() => ({ authorizing: false, reauthorizing: false }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    companyId: 'c',
    session: { user: { id: 'u' } },
    data: { readBasis: 'same', projects: [] },
    ...store,
  }),
}));

let visible = true;
let clock = 1_000_000;
const show = (next: boolean) => {
  visible = next;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
};
beforeEach(() => {
  visible = true;
  clock = 1_000_000;
  Object.assign(store, { authorizing: false, reauthorizing: false });
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (visible ? 'visible' : 'hidden'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('tells a short absence from a long one', () => {
  vi.useFakeTimers();
  const left = vi.fn();
  const back = vi.fn();
  const stop = watchAway({ left, back });
  show(false);
  vi.advanceTimersByTime(AWAY_LIMIT_MS - 1);
  expect(left).not.toHaveBeenCalled();
  show(true);
  expect(back).toHaveBeenLastCalledWith(false);
  vi.advanceTimersByTime(AWAY_LIMIT_MS);
  expect(left).not.toHaveBeenCalled();
  show(false);
  vi.advanceTimersByTime(AWAY_LIMIT_MS);
  expect(left).toHaveBeenCalledOnce();
  show(true);
  expect(back).toHaveBeenLastCalledWith(true);
  show(false);
  stop();
  vi.advanceTimersByTime(AWAY_LIMIT_MS);
  expect(left).toHaveBeenCalledOnce();
});

it('counts the time itself when the browser stopped the timers', () => {
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const order: string[] = [];
  const stop = watchAway({ left: () => order.push('left'), back: (cleared) => order.push(`back ${cleared}`) });
  show(false);
  clock += AWAY_LIMIT_MS;
  show(true);
  expect(order).toEqual(['left', 'back true']);
  stop();
});

function Page() {
  const goal = useExecutionRead<{ title: string }>('/goals/g');
  const inbox = useAttention();
  return (
    <>
      <p>{goal.data ? goal.data.title : 'Checking goal'}</p>
      <p>{inbox.ready ? inbox.items.map((item) => item.id).join() : 'Checking inbox'}</p>
    </>
  );
}
const page = () => {
  const client = new QueryClient();
  const tree = () => (
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>
  );
  const view = render(tree());
  return () => view.rerender(tree());
};
/** The server answers only when the test says so. */
function server() {
  const waiting: { path: string; answer: (response: Response) => void }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => new Promise<Response>((answer) => waiting.push({ path: String(input), answer }))),
  );
  const answerAll = async (title: string, status = 200) => {
    await waitFor(() => expect(waiting.length).toBeGreaterThanOrEqual(2));
    await act(async () => {
      for (const { path, answer } of waiting.splice(0))
        answer(
          status !== 200
            ? Response.json({ error: { message: 'No access' } }, { status })
            : Response.json(path.includes('/attention') ? { items: [{ id: `item ${title}` }] } : { title }),
        );
    });
  };
  return { waiting, answerAll };
}

it('keeps the page after a short absence and checks the access behind it', async () => {
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const { waiting, answerAll } = server();
  const again = page();
  await answerAll('First');
  await screen.findByText('First');
  await screen.findByText('item First');

  show(false);
  expect(screen.queryByText('First')).not.toBeNull();
  clock += AWAY_LIMIT_MS - 1;
  store.authorizing = true;
  show(true);
  again();
  await waitFor(() => expect(waiting.length).toBeGreaterThanOrEqual(2));
  // The questions are on their way, and the page stands as before
  expect(screen.queryByText('First')).not.toBeNull();
  expect(screen.queryByText('item First')).not.toBeNull();
  store.authorizing = false;
  await answerAll('Second');
  await screen.findByText('Second');
  await screen.findByText('item Second');
});

it('hides the page at once when the access is gone', async () => {
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const { answerAll } = server();
  page();
  await answerAll('First');
  await screen.findByText('First');
  show(false);
  show(true);
  await answerAll('', 403);
  await screen.findByText('Checking goal');
  await screen.findByText('Checking inbox');
});

it('hides the page after a long absence until the check is done', async () => {
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const { answerAll } = server();
  page();
  await answerAll('First');
  await screen.findByText('First');
  show(false);
  clock += AWAY_LIMIT_MS;
  show(true);
  expect(screen.queryByText('First')).toBeNull();
  expect(screen.queryByText('item First')).toBeNull();
  await answerAll('Second');
  await screen.findByText('Second');
});
