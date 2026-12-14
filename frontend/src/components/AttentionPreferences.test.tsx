// @vitest-environment happy-dom
import { changeField, screen } from '../test/select';
import { expect, it, vi } from 'vitest';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/react';
import AttentionPreferences from './AttentionPreferences';
const env = vi.hoisted(() => ({ mutate: vi.fn(), request: vi.fn() }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    companyId: 'c',
    session: { user: { id: 'u' } },
    data: {
      company: { timezone: 'Asia/Kolkata' },
      people: [{ id: 'v', name: 'Sam', active: true }],
    },
    mutate: env.mutate,
  }),
}));
vi.mock('../data/api', () => ({ request: env.request }));
it('saves explicit company-local policies with the captured preference version', async () => {
  env.request.mockResolvedValue({
    preferences: {
      version: 3,
      workingHoursEnabled: false,
      workingDays: [],
      workingStart: '',
      workingEnd: '',
      quietStart: '',
      quietEnd: '',
      escalationEnabled: false,
      escalationAfterMinutes: 0,
      escalationUserId: '',
    },
  });
  env.mutate.mockResolvedValue({ ok: true });
  render(<AttentionPreferences />);
  try {
    await screen.findByLabelText('Quiet hours start');
    changeField(screen.getByLabelText('Quiet hours start'), { target: { value: '22:00' } });
    changeField(screen.getByLabelText('Quiet hours end'), { target: { value: '07:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save attention preferences' }));
    await waitFor(() => expect(env.mutate).toHaveBeenCalledTimes(1));
    expect(env.mutate.mock.calls[0][1]).toMatchObject({
      version: 3,
      quietStart: '22:00',
      quietEnd: '07:00',
    });
    expect(screen.getByText(/Asia\/Kolkata/)).toBeTruthy();
  } finally {
    cleanup();
  }
});
it('reloads current preferences after a version conflict instead of guessing the version', async () => {
  const { ApiError } = await vi.importActual<typeof import('../data/api')>('../data/api');
  const prefs = (version: number) => ({
    preferences: {
      version,
      workingHoursEnabled: false,
      workingDays: [],
      workingStart: '',
      workingEnd: '',
      quietStart: '',
      quietEnd: '',
      escalationEnabled: false,
      escalationAfterMinutes: 0,
      escalationUserId: '',
    },
  });
  env.request.mockReset();
  env.mutate.mockReset();
  env.request.mockResolvedValueOnce(prefs(3)).mockResolvedValue(prefs(7));
  env.mutate
    .mockRejectedValueOnce(new ApiError('This record changed.', 409, 'version_conflict'))
    .mockResolvedValue({ ok: true, ...prefs(8) });
  render(<AttentionPreferences />);
  try {
    await screen.findByLabelText('Quiet hours start');
    fireEvent.click(screen.getByRole('button', { name: 'Save attention preferences' }));
    await waitFor(() => expect(env.request).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Save attention preferences' }));
    await waitFor(() => expect(env.mutate).toHaveBeenCalledTimes(2));
    expect(env.mutate.mock.calls[1][1]).toMatchObject({ version: 7 });
  } finally {
    cleanup();
  }
});
