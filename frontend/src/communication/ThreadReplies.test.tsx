// @vitest-environment happy-dom
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import ThreadReplies from './ThreadReplies';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const reply = (n: number) => ({ id: 'r' + n, body: 'Reply ' + n });

it('keeps the reader on the same reply when older replies are prepended (T009.04)', async () => {
  // Every prepended reply pushes the first visible one down by 40px.
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const id = this.dataset.threadReplyId;
    const index = id ? [...this.parentElement!.children].indexOf(this) : 0;
    return { top: index * 40, bottom: index * 40 + 40 } as DOMRect;
  });
  let resolve!: () => void;
  function Harness() {
    const [rows, setRows] = useState([reply(3), reply(4)]);
    return (
      <div data-testid="scroller" style={{ overflowY: 'auto' }}>
        <ThreadReplies
          messages={rows}
          hasOlder={rows.length < 4}
          loadOlder={() =>
            new Promise<void>((done) => {
              resolve = () => {
                setRows((r) => [reply(1), reply(2), ...r]);
                done();
              };
            })
          }
        >
          {(m) => (
            <article key={m.id} data-thread-reply-id={m.id}>
              {m.body}
            </article>
          )}
        </ThreadReplies>
      </div>
    );
  }
  render(<Harness />);
  const scroller = screen.getByTestId('scroller');
  scroller.scrollTop = 10;
  const button = screen.getByRole('button', { name: 'Load older replies' });
  fireEvent.click(button);
  expect(screen.getByRole('button', { name: 'Loading older replies…' })).toBeTruthy();
  await act(async () => resolve());
  // r3 moved from index 1 (after the button) to index 2 (button gone): +40px.
  expect(scroller.scrollTop).toBe(50);
  expect(screen.queryByRole('button', { name: /older replies/ })).toBeNull();
  expect(screen.getAllByRole('article').map((a) => a.textContent)).toEqual([
    'Reply 1',
    'Reply 2',
    'Reply 3',
    'Reply 4',
  ]);
});

it('re-enables loading after a failed older page', async () => {
  const loadOlder = vi.fn(async () => {
    throw Error('offline');
  });
  render(
    <ThreadReplies messages={[reply(2)]} hasOlder loadOlder={loadOlder}>
      {(m) => <article key={m.id}>{m.body}</article>}
    </ThreadReplies>,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Load older replies' }));
  });
  expect(loadOlder).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Load older replies' }).hasAttribute('disabled')).toBe(
    false,
  );
});
