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
  plannedHead: '',
  plannedHeadInvitationId: '',
  joinedHeadEmployeeId: '',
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
      people: sample.workspaces[0].people.map((person, index) => {
        if (state.inactive && index === 1) return { ...person, active: false };
        if (
          state.joinedHeadEmployeeId &&
          person.id === sample.workspaces[0].departments[0].headId
        ) {
          return { ...person, employeeId: state.joinedHeadEmployeeId };
        }
        return person;
      }),
      peopleBulkImportEnabled: state.enabled,
      departments: sample.workspaces[0].departments.map((department, index) =>
        index === 0 && state.plannedHead
          ? {
              ...department,
              plannedHeadEmployeeId: state.plannedHead,
              plannedHeadInvitationId: state.plannedHeadInvitationId,
            }
          : department,
      ),
    },
    mutate: state.mutate,
  }),
}));

beforeEach(() => {
  clearAllBusinessAttempts();
  state.enabled = false;
  state.role = 'founder';
  state.inactive = false;
  state.plannedHead = '';
  state.plannedHeadInvitationId = '';
  state.joinedHeadEmployeeId = '';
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

function view(queryClient = new QueryClient()) {
  return (
    <QueryClientProvider client={queryClient}>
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

it('shows an invited head and the planned reporting manager across the roster', async () => {
  const department = sample.workspaces[0].departments[0];
  state.plannedHead = 'PENDING-HEAD';
  state.plannedHeadInvitationId = 'inv_original_head';
  const staff = {
    id: 'inv_report',
    email: 'report@example.invalid',
    employeeName: 'Pending Report',
    employeeId: 'PENDING-REPORT',
    departmentId: department.id,
    status: 'pending',
    role: 'member',
    title: 'Engineer',
    capacityHours: 40,
  };
  const head = {
    ...staff,
    id: 'inv_head',
    email: 'head@example.invalid',
    employeeName: 'Pending Head',
    employeeId: state.plannedHead,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ invitations: [staff, head] }))),
  );
  const queryClient = new QueryClient();
  const page = render(view(queryClient));
  const report = (await screen.findByText('Pending Report')).closest('tr')!;
  const headRow = screen.getByText('Pending Head', { selector: 'strong' }).closest('tr')!;
  expect(within(headRow).queryByText('Department head (planned)')).toBeNull();
  state.plannedHeadInvitationId = head.id;
  page.rerender(view(queryClient));
  expect(within(report).getByText('Pending Head (invited)')).toBeTruthy();
  expect(within(headRow).getByText('Department head (planned)')).toBeTruthy();
  const joinedHeads = sample.workspaces[0].people.filter(
    (person) => person.active && ['head', 'manager'].includes(person.role),
  ).length;
  expect(screen.getByText('Heads & managers').previousElementSibling?.textContent).toBe(
    String(joinedHeads + 1),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Departments' }));
  const card = screen.getByRole('heading', { name: department.name }).closest('section')!;
  expect(within(card).getByText('Pending Head (invited)')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reporting lines' }));
  const hierarchy = screen.getByRole('heading', { name: department.name }).closest('section')!;
  const invitedHead = within(hierarchy).getByRole('button', {
    name: 'Manage invitation for Pending Head',
  });
  expect(within(invitedHead).getByText('Employee ID: PENDING-HEAD')).toBeTruthy();
  expect(within(invitedHead).getByText('Invited')).toBeTruthy();
  const invitedReport = within(hierarchy).getByRole('button', {
    name: 'Manage invitation for Pending Report',
  });
  expect(within(invitedReport).getByText('Reports to Pending Head (invited)')).toBeTruthy();
  const joinedReport = within(hierarchy).getByText('Meera Iyer').closest('button')!;
  expect(within(joinedReport).getByText('Reports to Pending Head (invited)')).toBeTruthy();
});

it('reports invited employees to a joined planned head and saves a replacement from the department editor', async () => {
  const department = sample.workspaces[0].departments[0];
  const joinedHead = sample.workspaces[0].people.find((person) => person.id === department.headId)!;
  state.plannedHead = 'JOINED-HEAD';
  state.joinedHeadEmployeeId = state.plannedHead;
  const invitation = {
    id: 'inv_replacement',
    email: 'replacement@example.invalid',
    employeeName: 'Invited Replacement',
    employeeId: 'REPLACEMENT-HEAD',
    departmentId: department.id,
    status: 'pending',
    role: 'member',
    title: 'Engineer',
    capacityHours: 40,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ invitations: [invitation] }))),
  );
  render(view());
  const report = (await screen.findByText(invitation.employeeName)).closest('tr')!;
  expect(within(report).getByText(joinedHead.name)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Departments' }));
  fireEvent.click(screen.getByRole('button', { name: `Edit ${department.name}` }));
  const editor = screen.getByRole('dialog', { name: 'Edit department' });
  const select = within(editor).getByRole('combobox', { name: 'Planned reporting head' });
  expect(within(select).getByText(`${joinedHead.name} (active)`)).toBeTruthy();
  chooseOption(select, `invitation:${invitation.id}`);
  fireEvent.click(within(editor).getByRole('button', { name: 'Save changes' }));
  expect(state.mutate).toHaveBeenCalledWith(
    `/departments/${department.id}`,
    expect.objectContaining({
      expectedVersion: department.version,
      headId: joinedHead.id,
      plannedHeadEmployeeId: invitation.employeeId,
      plannedHeadInvitationId: invitation.id,
    }),
    'PATCH',
  );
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
