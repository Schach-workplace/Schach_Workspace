// @vitest-environment happy-dom
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmationProvider } from './ConfirmationDialog';
const request = vi.fn();
vi.mock('../data/api', () => ({ request: (...args: unknown[]) => request(...args) }));
vi.mock('../store', () => ({ useWorkspace: () => ({ session: { user: { id: 'user-1' } } }) }));
import DeviceSessions from './DeviceSessions';

const device = (id: string, active = true) => ({
  id,
  name: 'Web call device',
  platform: 'web',
  active,
  createdAt: '2026-10-01T00:00:00Z',
  lastSeenAt: '2026-10-02T00:00:00Z',
});
beforeEach(() => {
  request.mockReset();
  localStorage.clear();
});
afterEach(cleanup);

it('shows a loading state before devices arrive', () => {
  request.mockReturnValue(new Promise(() => {}));
  render(<DeviceSessions />);
  expect(screen.getByText(/Loading registered devices/i)).toBeTruthy();
});

it('shows an empty state when no devices are registered', async () => {
  request.mockResolvedValueOnce({ devices: [] });
  render(<DeviceSessions />);
  expect(await screen.findByText(/No devices are registered/i)).toBeTruthy();
});

it('shows a load error with retry', async () => {
  request.mockRejectedValueOnce(new Error('Cannot reach the server.'));
  render(<DeviceSessions />);
  expect((await screen.findByRole('alert')).textContent).toContain('Cannot reach the server.');
  request.mockResolvedValueOnce({ devices: [device('dev-1')] });
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText(/Web call device/)).toBeTruthy();
});

it('marks the device registered by this browser', async () => {
  localStorage.setItem('schach.web-device.user-1', 'dev-2');
  request.mockResolvedValueOnce({ devices: [device('dev-1'), device('dev-2')] });
  render(<DeviceSessions />);
  const rows = await screen.findAllByRole('listitem');
  expect(rows[0].textContent).not.toContain('This browser');
  expect(rows[1].textContent).toContain('This browser');
});

it('asks before revoking this browser and ignores double clicks', async () => {
  localStorage.setItem('schach.web-device.user-1', 'dev-2');
  request.mockResolvedValueOnce({ devices: [device('dev-1'), device('dev-2')] });
  render(
    <ConfirmationProvider>
      <DeviceSessions />
    </ConfirmationProvider>,
  );
  const rows = await screen.findAllByRole('listitem');
  fireEvent.click(within(rows[1]).getByRole('button', { name: 'Revoke device session' }));
  const current = screen.getByRole('alertdialog', { name: 'Revoke this device session?' });
  expect(request).toHaveBeenCalledTimes(1);
  expect(current.textContent).toContain(
    'Revoking this device will sign you out of Workspace in this browser.',
  );
  fireEvent.click(within(current).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);

  let finish: (v: unknown) => void = () => {};
  request.mockReturnValueOnce(new Promise((r) => (finish = r)));
  const other = within(rows[0]).getByRole('button', { name: 'Revoke device session' });
  fireEvent.click(other);
  fireEvent.click(other);
  expect(request).toHaveBeenCalledTimes(1);
  const remote = screen.getByRole('alertdialog', { name: 'Revoke this device session?' });
  fireEvent.click(within(remote).getByRole('button', { name: 'Revoke session' }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request).toHaveBeenLastCalledWith('/devices/dev-1/revoke', { method: 'POST', body: {} });
  request.mockResolvedValueOnce({ devices: [device('dev-1', false), device('dev-2')] });
  finish({ ok: true });
  expect(await screen.findByText('Revoked')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(3);
});
