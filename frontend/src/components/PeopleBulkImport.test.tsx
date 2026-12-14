// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearAllBusinessAttempts } from '../../../shared/business/attempts';
import sample from '../data/sample.json';
import Organization from '../pages/Organization';
import PeopleTools from './PeopleTools';

const state = vi.hoisted(() => ({ enabled: false, role: 'founder', mutate: vi.fn() }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    companyId: sample.workspaces[0].company.id,
    session: { user: { id: sample.workspaces[0].me.id } },
    data: {
      ...sample.workspaces[0],
      me: { ...sample.workspaces[0].me, role: state.role },
      peopleBulkImportEnabled: state.enabled,
    },
    mutate: state.mutate,
  }),
}));

beforeEach(() => {
  clearAllBusinessAttempts();
  state.enabled = false;
  state.role = 'founder';
  state.mutate.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function view() {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <PeopleTools>
        <Organization onNavigate={() => {}} />
      </PeopleTools>
    </QueryClientProvider>
  );
}

it('shows the entry point only when the server enables it for leadership', () => {
  const page = render(view());
  expect(screen.queryByRole('button', { name: 'Bulk import' })).toBeNull();
  state.enabled = true;
  page.rerender(view());
  expect(screen.getByRole('button', { name: 'Bulk import' })).toBeTruthy();
  state.role = 'member';
  page.rerender(view());
  expect(screen.queryByRole('button', { name: 'Bulk import' })).toBeNull();
});

it('requires a valid review before confirming and retries the original batch', async () => {
  state.enabled = true;
  const fetchPreview = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          departments: [],
          employees: [],
          issues: [{ file: 'departments', row: 2, message: 'Correct this department.' }],
        }),
      ),
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          previewKey: 'reviewed',
          issues: [],
          employees: [],
          departments: [{ row: 2, name: 'Design', description: '', color: '#F97316' }],
        }),
      ),
    );
  vi.stubGlobal('fetch', fetchPreview);
  state.mutate
    .mockRejectedValueOnce(Error('Response was lost'))
    .mockResolvedValueOnce({ departmentsCreated: 1, invitationsQueued: 0 });
  render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Bulk import' }));
  const file = new File(['department_name\nDesign\n'], 'departments.csv', { type: 'text/csv' });
  fireEvent.change(screen.getByLabelText('Departments CSV'), { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview import' }));
  await screen.findByText('Departments row 2');
  expect(screen.queryByRole('button', { name: 'Confirm import' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Preview import' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm import' }));
  await screen.findByText('Response was lost');
  fireEvent.click(screen.getByRole('button', { name: 'Retry import' }));
  await screen.findByText(/Import complete. Departments created: 1/);
  expect(state.mutate).toHaveBeenCalledTimes(2);
  expect(state.mutate.mock.calls[1][1]).toEqual(state.mutate.mock.calls[0][1]);
  expect(state.mutate.mock.calls[0][1]).toMatchObject({
    departmentsCsv: 'department_name\nDesign\n',
    previewKey: 'reviewed',
    retryKey: expect.any(String),
  });
});
