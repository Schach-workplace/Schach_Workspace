// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { chooseOption } from '../test/select';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearAllBusinessAttempts } from '../../../shared/business/attempts';
import sample from '../data/sample.json';
import Organization from '../pages/Organization';
import PeopleTools from './PeopleTools';

const state = vi.hoisted(() => ({
  enabled: false,
  role: 'founder',
  inactive: false,
  mutate: vi.fn(),
}));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    companyId: sample.workspaces[0].company.id,
    session: { user: { id: sample.workspaces[0].me.id } },
    data: {
      ...sample.workspaces[0],
      me: { ...sample.workspaces[0].me, role: state.role },
      people: sample.workspaces[0].people.map((person, index) =>
        state.inactive && index === 1 ? { ...person, active: false } : person,
      ),
      peopleBulkImportEnabled: state.enabled,
    },
    mutate: state.mutate,
  }),
}));

beforeEach(() => {
  clearAllBusinessAttempts();
  state.enabled = false;
  state.role = 'founder';
  state.inactive = false;
  state.mutate.mockReset();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ invitations: [] }))),
  );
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
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      String(url).includes('/invitations?status=pending')
        ? Promise.resolve(new Response(JSON.stringify({ invitations: [] })))
        : fetchPreview(url),
    ),
  );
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

it('shows invited employees alongside members and in their department', async () => {
  state.inactive = true;
  const department = sample.workspaces[0].departments[0];
  const invitation = {
    id: 'inv_roster',
    email: 'new.employee@example.invalid',
    employeeName: 'Invited Employee',
    employeeId: 'SCH-001',
    departmentId: department.id,
    status: 'pending',
    role: 'member',
    title: 'Engineer',
    capacityHours: 40,
  };
  const unassigned = {
    ...invitation,
    id: 'inv_without_department',
    email: 'unassigned@example.invalid',
    employeeName: 'Unassigned Employee',
    employeeId: 'SCH-002',
    departmentId: '',
  };
  const fetchInvitations = vi.fn(
    async () => new Response(JSON.stringify({ invitations: [invitation, unassigned] })),
  );
  vi.stubGlobal('fetch', fetchInvitations);
  render(view());
  const row = (await screen.findByText('Invited Employee')).closest('tr')!;
  const inactiveMember = sample.workspaces[0].people[1];
  expect(
    within(screen.getByText(inactiveMember.name, { selector: 'strong' }).closest('tr')!).getByText(
      'Inactive',
    ),
  ).toBeTruthy();
  expect(within(row).getByText('Invited')).toBeTruthy();
  expect(within(row).getByText(department.name)).toBeTruthy();
  expect(within(row).getByText('Employee ID: SCH-001')).toBeTruthy();
  chooseOption(screen.getByRole('combobox', { name: 'Membership status' }), 'active');
  expect(screen.queryByText('Invited Employee')).toBeNull();
  chooseOption(screen.getByRole('combobox', { name: 'Membership status' }), 'invited');
  expect(screen.getByText('Invited Employee')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Departments' }));
  const card = screen.getByRole('heading', { name: department.name }).closest('section')!;
  expect(within(card).getByText('Invited Employee')).toBeTruthy();
  fireEvent.click(within(card).getByRole('button', { name: /People/ }));
  expect(screen.getByText('Invited Employee')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reporting lines' }));
  const reportingCard = screen.getByRole('heading', { name: department.name }).closest('section')!;
  const invitedRow = within(reportingCard).getByRole('button', {
    name: 'Manage invitation for Invited Employee',
  });
  expect(within(invitedRow).getByText('Employee ID: SCH-001')).toBeTruthy();
  expect(within(invitedRow).getByText('Engineer · Invited')).toBeTruthy();
  expect(within(invitedRow).getByText('Reporting manager not assigned')).toBeTruthy();
  const activeRow = within(reportingCard).getByText('Meera Iyer').closest('button')!;
  expect(within(activeRow).getByText('Reports to Arjun Shah')).toBeTruthy();
  const noDepartmentCard = screen
    .getByRole('heading', { name: 'No department' })
    .closest('section')!;
  expect(within(noDepartmentCard).getByText('Unassigned Employee')).toBeTruthy();
  expect(
    within(noDepartmentCard).getByText(inactiveMember.name, { selector: 'strong' }),
  ).toBeTruthy();
  expect(within(noDepartmentCard).getByText(/Inactive/)).toBeTruthy();
  expect(
    screen.getByText(
      `${sample.workspaces[0].departments.length} departments · ${sample.workspaces[0].people.length + 2} people`,
    ),
  ).toBeTruthy();
});

it('confirms an ID-only repair of existing invitations', async () => {
  state.enabled = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            String(url).includes('/invitations?status=pending')
              ? { invitations: [] }
              : {
                  previewKey: 'reviewed',
                  departments: [],
                  issues: [],
                  employees: [
                    {
                      row: 2,
                      email: 'staff@example.invalid',
                      name: 'Existing invite',
                      employeeId: 'SCH-001',
                      department: 'Engineering',
                      role: 'member',
                      title: 'Engineer',
                      capacity: 40,
                      action: 'assign_invitation_id',
                    },
                  ],
                },
          ),
        ),
    ),
  );
  state.mutate.mockResolvedValueOnce({
    departmentsCreated: 0,
    invitationsQueued: 0,
    employeeIdsAssigned: 1,
  });
  render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Bulk import' }));
  fireEvent.change(screen.getByLabelText('Employees CSV or staff Excel workbook'), {
    target: { files: [new File(['workbook'], 'staff.xlsx')] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Preview import' }));
  expect(
    await screen.findByText(/Invitations to queue: 0.*Employee IDs to assign: 1/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm import' }));
  expect(await screen.findByText(/Employee IDs assigned: 1/)).toBeTruthy();
});
