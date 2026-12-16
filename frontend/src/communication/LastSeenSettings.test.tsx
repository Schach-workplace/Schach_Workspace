// @vitest-environment happy-dom
// Connect 2.0 T025.04 on web: the last-seen choice (off by default, reciprocal).
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LastSeenSettings from './LastSeenSettings';

afterEach(cleanup);

it('is off by default, explains reciprocity, and turns sharing on', async () => {
  let shared = false;
  const command = vi.fn(async (_path: string, body?: unknown) => {
    if (body) shared = (body as { shareLastSeen: boolean }).shareLastSeen;
    return { shareLastSeen: shared };
  });
  render(<LastSeenSettings command={command as never} />);
  const box = await screen.findByRole('checkbox', { name: 'Share when I was last online' });
  expect(box.getAttribute('aria-checked')).toBe('false');
  expect(command).toHaveBeenCalledWith('/connect/v2/presence/preference', undefined, 'GET');
  expect(screen.getByText(/you do not see when others were/)).toBeTruthy();
  fireEvent.click(box);
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('/connect/v2/presence/preference', { shareLastSeen: true }, 'PATCH'),
  );
  expect(await screen.findByText(/who also share theirs can see when you were last online/)).toBeTruthy();
  expect(box.getAttribute('aria-checked')).toBe('true');
});

it('is not offered by a server without the preference, and reports a failed change', async () => {
  const old = vi.fn(async () => {
    throw new Error('Not found');
  });
  const { container } = render(<LastSeenSettings command={old as never} />);
  await waitFor(() => expect(old).toHaveBeenCalled());
  expect(container.innerHTML).toBe('');
  cleanup();
  const failing = vi.fn(async (_path: string, body?: unknown) => {
    if (body) throw new Error('Could not save.');
    return { shareLastSeen: false };
  });
  render(<LastSeenSettings command={failing as never} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Share when I was last online' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Could not save.');
});
