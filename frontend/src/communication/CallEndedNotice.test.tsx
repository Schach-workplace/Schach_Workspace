// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communicationRequest: api }));
import { CallEndedNotice } from './CallEndedNotice';

afterEach(() => { cleanup(); api.mockReset(); });

it.each([
  ['missed', 'missed', 'ring_timeout', 'caller', 'No answer'],
  ['missed', 'missed', 'ring_timeout', 'recipient', 'Missed call'],
  ['ended', 'declined', 'declined', 'caller', 'Call declined'],
  ['ended', 'failed', 'busy', 'caller', 'User is busy'],
  ['ended', 'failed', 'connectivity_failed', 'caller', 'Could not connect'],
])('shows the confirmed %s/%s terminal reason', async (state, phase, endReason, userId, expected) => {
  api.mockResolvedValue({ call: { id: 'call', state, phase, endReason, createdBy: 'caller' } });
  render(<CallEndedNotice callId="call" company="co" userId={userId} />);
  expect(await screen.findByText(expected)).toBeTruthy();
  expect(api).toHaveBeenCalledWith('co', '/calls/call', expect.objectContaining({ signal: expect.anything() }));
});
