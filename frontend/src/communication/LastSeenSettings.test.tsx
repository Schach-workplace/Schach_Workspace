// @vitest-environment happy-dom
// Connect 2.0 T025.04 on web: the last-seen choice (off by default, reciprocal).
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '../data/api';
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

it('is not offered by a server without the preference (404), and reports a failed change', async () => {
  const old = vi.fn(async () => {
    throw new ApiError('Not found', 404, 'not_found');
  });
  const { container } = render(<LastSeenSettings command={old as never} />);
  await waitFor(() => expect(old).toHaveBeenCalled());
  await Promise.resolve();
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

it('shows a failed read (not 404) with a retry instead of hiding the setting', async () => {
  let fail = true;
  const command = vi.fn(async () => {
    if (fail) throw new ApiError('Service unavailable', 503, 'unavailable');
    return { shareLastSeen: false };
  });
  render(<LastSeenSettings command={command as never} />);
  expect((await screen.findByRole('alert')).textContent).toBe('Your last-seen setting could not be loaded.');
  expect(screen.queryByRole('checkbox')).toBeNull();
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  const box = await screen.findByRole('checkbox', { name: 'Share when I was last online' });
  expect(box.getAttribute('aria-checked')).toBe('false');
  expect(command).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
  cleanup();
  // A network failure without a status is not "missing" either.
  const offline = vi.fn(async () => {
    throw new TypeError('Failed to fetch');
  });
  render(<LastSeenSettings command={offline as never} />);
  expect((await screen.findByRole('alert')).textContent).toBe('Your last-seen setting could not be loaded.');
});
