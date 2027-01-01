// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReportedContent from './ReportedContent';

const mocks = vi.hoisted(() => ({ request: vi.fn(), confirm: vi.fn() }));
vi.mock('../data/api', () => ({ request: mocks.request }));
vi.mock('./ConfirmationDialog', () => ({ useConfirmation: () => mocks.confirm }));
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

const report = {
  id: 'r/1', kind: 'message', reason: 'harassment', details: 'Third time.', excerpt: 'An insult.', version: 2,
  reporterName: 'Gopal', targetName: 'Meera Joshi', messageRemoved: false, createdAt: '2027-01-01T08:00:00Z',
};
const decided = () => mocks.request.mock.calls.filter(([path]) => String(path).endsWith('/decide'));

it('removes a message only after the question, then reads the list again', async () => {
  mocks.request.mockResolvedValueOnce({ reports: [report], next: '' }).mockResolvedValue({ reports: [], next: '' });
  mocks.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<ReportedContent company="c" />);
  const remove = await screen.findByRole('button', { name: 'Remove the message' });
  expect(screen.getByText('An insult.')).toBeTruthy();
  fireEvent.click(remove);
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
  expect(decided()).toHaveLength(0);
  await waitFor(() => expect((remove as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(remove);
  await screen.findByText('Nothing to check.');
  expect(decided()).toEqual([
    ['/companies/c/reports/r%2F1/decide', { method: 'POST', body: { expectedVersion: 2, action: 'remove_message' } }],
  ]);
});

it('keeps the report and says why when the decision was not saved', async () => {
  mocks.request
    .mockResolvedValueOnce({ reports: [{ ...report, kind: 'person' }], next: '' })
    .mockRejectedValueOnce(new Error('Somebody else decided before.'));
  render(<ReportedContent company="c" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Close, nothing is wrong' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Somebody else decided before.');
  expect(screen.queryByRole('button', { name: 'Remove the message' })).toBeNull();
  expect(screen.getByText('Meera Joshi')).toBeTruthy();
});

it('adds the next page below the first one', async () => {
  mocks.request
    .mockResolvedValueOnce({ reports: [report], next: 'r1' })
    .mockResolvedValueOnce({ reports: [{ ...report, id: 'r2', targetName: 'Dev' }], next: '' });
  render(<ReportedContent company="c" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
  await screen.findByText('Message of Dev');
  expect(screen.getByText('Message of Meera Joshi')).toBeTruthy();
  expect(mocks.request).toHaveBeenLastCalledWith('/companies/c/reports?state=open&after=r1');
});
