// @vitest-environment happy-dom
import { chooseOption, changeField, openSelect, closeSelect, screen, within } from './test/select';
// DOM integration tests. These do not verify layout or simulate a real browser.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType, ReactNode } from 'react';
import type { WorkspaceData } from './types';

let App: ComponentType;
let WorkspaceProvider: ComponentType<{ children: ReactNode }>;
let demo: typeof import('./data/demo');
const user = () => userEvent.setup();

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_DATA_MODE', 'demo');
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  window.scrollTo = vi.fn();
  demo = await import('./data/demo');
  await demo.resetDemo();
  ({ default: App } = await import('./App'));
  ({ WorkspaceProvider } = await import('./store'));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

async function mount(member = false, page: 'home' | 'tasks' | 'settings' = 'home') {
  if (member) await demo.demoLogin('member@schach.demo', 'SchachDemo!2026');
  if (page !== 'home') window.history.replaceState(null, '', `/#${page}`);
  render(
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>,
  );
  if (page === 'settings') {
    await screen.findByRole('button', { name: 'Add company' });
  } else {
    const heading = page === 'tasks' ? 'All tasks' : member ? 'My work' : 'Your business, in focus.';
    await screen.findByRole('heading', { name: heading });
  }
}
async function current(): Promise<WorkspaceData> {
  return demo.readDemoWorkspace('c-schach', 'u-founder');
}

describe('rendered workspace workflows (DOM simulation)', () => {
  it('reads notifications from their row and clears the remaining unread updates in bulk', async () => {
    await mount();
    const inbox = document.querySelector('.topbar .notification-button') as HTMLButtonElement;
    const expectUnreadCount = (count: number) => {
      expect(inbox.getAttribute('aria-label')).toBe(
        count
          ? `Inbox, ${count} unread ${count === 1 ? 'notification' : 'notifications'}`
          : 'Inbox',
      );
      expect(inbox.querySelector('.notification-count')?.textContent).toBe(
        count ? String(count) : undefined,
      );
    };
    const before = (await current()).notifications.filter((notification) => !notification.read);
    expect(before.length).toBeGreaterThan(1);
    expectUnreadCount(before.length);
    fireEvent.click(inbox);
    expect(inbox.getAttribute('aria-current')).toBe('page');
    const target = before.find((notification) => notification.taskId)!;
    const row = (await screen.findByText(target.body, { exact: true })).closest('article')!;
    expect(row.classList.contains('unread')).toBe(true);
    fireEvent.click(within(row).getByRole('button', { name: `Open task: ${target.title}` }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close task details' }));
    await waitFor(() => expect(row.classList.contains('read')).toBe(true));
    expectUnreadCount(before.length - 1);

    fireEvent.click(screen.getByRole('button', { name: /^Unread/ }));
    expect(screen.queryByText(target.body, { exact: true })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    await screen.findByText('All updates marked as read.');
    expect(screen.getByText("You're all caught up")).toBeTruthy();
    expectUnreadCount(0);
    expect((await current()).notifications.filter((notification) => !notification.read)).toEqual(
      [],
    );
  });

  it('creates an empty company with its own currency, financial year and setup guide', async () => {
    await mount(false, 'settings');
    const actor = user();
    await actor.click(screen.getByRole('button', { name: 'Add company' }));
    const dialog = await screen.findByRole('dialog');
    changeField(within(dialog).getByLabelText('Name'), { target: { value: 'New Regional Works' } });
    chooseOption(within(dialog).getByLabelText(/^Company currency/), 'USD');
    chooseOption(within(dialog).getByLabelText(/^Financial year starts/), '1');
    await actor.click(within(dialog).getByRole('button', { name: 'Create company' }));
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    const setup = await screen.findByRole('region', { name: 'Company setup' });
    expect(setup.textContent).toContain('0 of 4 setup steps complete');
    const session = demo.currentDemoSession('u-founder');
    const company = session.companies.find((c) => c.name === 'New Regional Works')!;
    const workspace = await demo.readDemoWorkspace(company.id, 'u-founder');
    expect(workspace.company).toMatchObject({ currency: 'USD', fiscalYearStartMonth: 1 });
    expect(workspace.tasks).toHaveLength(0);
    expect(workspace.expenseCategories).toHaveLength(7);
    await actor.click(within(setup).getByRole('button', { name: /Set department budgets/ }));
    expect(await screen.findByRole('heading', { name: 'Budgets & expenses' })).toBeTruthy();
  });

  it('includes accepted work across the entire selected report period beyond ten years', async () => {
    await mount();
    await user().click(screen.getByRole('button', { name: 'Reports' }));
    changeField(screen.getByLabelText('Report start date'), {
      target: { value: '2000-01-01' },
    });
    const data = await current();
    const accepted = data.tasks.filter((t) => t.status === 'done').length;
    const chart = screen.getByRole('figure', {
      name: new RegExp(`^${accepted} tasks accepted from`),
    });
    const displayed = Array.from(chart.querySelectorAll('li > span')).reduce(
      (sum, el) => sum + Number(el.textContent),
      0,
    );
    expect(displayed).toBe(accepted);
  });

  it('opens a real overdue drilldown from the leadership overview', async () => {
    await mount();
    const data = await current();
    const { isOverdue, todayInTimezone } = await import('./data/metrics');
    const overdue = data.tasks.filter((task) =>
      isOverdue(task, todayInTimezone(data.company.timezone)),
    );
    await user().click(screen.getByRole('button', { name: /^Overdue tasks/ }));
    await screen.findByRole('heading', { name: 'All tasks' });
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('button')).toHaveLength(overdue.length);
    for (const task of overdue) expect(within(table).getByText(task.title)).toBeTruthy();
    await user().click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(within(screen.getByRole('table')).getAllByRole('button')).toHaveLength(
      data.tasks.length,
    );
  });

  it('lets a member select an owner first or narrow the list by department', async () => {
    await mount(true, 'tasks');
    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    const drawer = await screen.findByRole('dialog');
    const dialog = within(drawer);
    const owner = dialog.getByLabelText('Accountable owner') as HTMLSelectElement;
    const department = dialog.getByLabelText('Department') as HTMLSelectElement;
    const reviewer = dialog.getByLabelText('Reviewer') as HTMLSelectElement;
    openSelect(owner);
    const peopleSearch = screen.getByRole('combobox', { name: 'Search people' });
    fireEvent.change(peopleSearch, { target: { value: 'JOSHI sam' } });
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((option) => option.dataset.choiceValue))
      .toEqual(['u-sameer']);
    fireEvent.keyDown(peopleSearch, { key: 'ArrowDown' });
    fireEvent.keyDown(peopleSearch, { key: 'Enter' });
    expect(department.value).toBe('d-sales');
    expect(reviewer.value).toBe('u-neha');
    chooseOption(department, 'd-eng');
    expect(owner.value).toBe('');
    expect(reviewer.value).toBe('');
    const list = openSelect(owner);
    const choices = within(list)
      .getAllByRole('option')
      .map((o) => o.dataset.choiceValue);
    expect(choices).toContain('u-member');
    expect(choices).not.toContain('u-sameer');
    closeSelect(list);
    const helpers = openSelect(dialog.getByLabelText('Who will help the owner?'));
    const helperInput = screen.getByRole('combobox', { name: 'Search by name or department' });
    changeField(helperInput, { target: { value: 'sales joshi' } });
    fireEvent.click(within(helpers).getByRole('option', { name: /Sameer Joshi/ }));
    expect(dialog.getByRole('button', { name: 'Remove collaborator Sameer Joshi' })).toBeTruthy();
    expect(department.value).toBe('d-eng');
    fireEvent.click(dialog.getByRole('button', { name: 'Remove collaborator Sameer Joshi' }));
    const departmentList = openSelect(department);
    const departmentSearch = screen.getByRole('combobox', { name: 'Search departments' });
    fireEvent.change(departmentSearch, { target: { value: 'no match' } });
    expect(screen.getByRole('status').textContent).toContain('No matching options.');
    expect(within(departmentList).queryByRole('option')).toBeNull();
    fireEvent.change(departmentSearch, { target: { value: 'sales' } });
    fireEvent.click(within(departmentList).getByRole('option', { name: 'Sales' }));
    chooseOption(owner, 'u-sameer');
    expect(owner.value).toBe('u-sameer');
    chooseOption(department, '');
    chooseOption(owner, 'u-member');
    expect(department.value).toBe('d-eng');
    expect(reviewer.value).toBe('u-head');
    chooseOption(owner, 'u-sameer');
    const title = 'Coordinate a delivery across departments';
    changeField(dialog.getByLabelText('Task title'), { target: { value: title } });
    const { todayInTimezone, addDays } = await import('./data/metrics');
    changeField(dialog.getByLabelText('Deadline'), {
      target: { value: addDays(todayInTimezone('Asia/Kolkata'), 7) },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(drawer.isConnected).toBe(false));
    expect((await current()).tasks.find((t) => t.title === title)).toMatchObject({
      ownerId: 'u-sameer',
      departmentId: 'd-sales',
      reviewerId: 'u-neha',
      requiresApproval: false,
    });
  });

  it('saves searchable task links, people and a weekly schedule', { timeout: 45000 }, async () => {
    await mount(false, 'tasks');
    const work = await current();
    const [dependency, parent] = work.tasks;
    const helper = work.people.find((p) => p.active && p.id !== work.me.id)!;
    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    const drawer = await screen.findByRole('dialog');
    const form = within(drawer);
    const pick = (label: string | RegExp, query: string, id: string) => {
      const list = openSelect(form.getByLabelText(label));
      const input = screen.getByRole('combobox', { name: /^Search/ });
      fireEvent.change(input, { target: { value: query } });
      const choice = within(list)
        .getAllByRole('option')
        .find((o) => o.dataset.choiceValue === id);
      expect(choice).toBeTruthy();
      fireEvent.click(choice!);
    };
    const title = 'Prepare handover documents';
    changeField(form.getByLabelText('Task title'), { target: { value: title } });
    pick('Depends on', dependency.code, dependency.id);
    expect(form.getByText(dependency.code + ' ' + dependency.title)).toBeTruthy();
    fireEvent.click(form.getByRole('button', { name: /Remove dependency/ }));
    expect(form.queryByRole('button', { name: /Remove dependency/ })).toBeNull();
    pick('Depends on', dependency.title, dependency.id);
    pick('Parent task', parent.code, parent.id);
    pick('Who will help the owner?', helper.name, helper.id);
    fireEvent.click(form.getByRole('button', { name: 'Remove collaborator ' + helper.name }));
    pick('Who will help the owner?', helper.name, helper.id);
    const toggle = form.getByRole('switch', { name: 'Repeat this task' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    chooseOption(form.getByLabelText('Deadline type'), 'timed');
    expect(toggle.hasAttribute('disabled')).toBe(true);
    chooseOption(form.getByLabelText('Deadline type'), 'all_day');
    fireEvent.click(toggle);
    expect(form.getByText('Choose a deadline to preview the schedule.')).toBeTruthy();
    changeField(form.getByLabelText('Deadline'), { target: { value: '2032-01-04' } });
    chooseOption(form.getByLabelText('Repeat'), 'daily');
    expect(form.getByText(/Next deadlines:/).textContent).toContain('5 Jan 2032');
    chooseOption(form.getByLabelText('Repeat'), 'monthly');
    changeField(form.getByLabelText('First deadline'), { target: { value: '2032-01-31' } });
    expect(form.getByText(/Next deadlines:/).textContent).toContain('29 Feb 2032');
    expect(form.getByText(/Next deadlines:/).textContent).toContain('29 Mar 2032');
    chooseOption(form.getByLabelText('Repeat'), 'weekly');
    changeField(form.getByLabelText('First deadline'), { target: { value: '2032-01-04' } });
    fireEvent.click(form.getByRole('button', { name: 'Mon' }));
    expect(form.getByText(/Next deadlines:/).textContent).toContain('12 Jan 2032');
    fireEvent.click(toggle);
    expect(form.queryByLabelText('First deadline')).toBeNull();
    fireEvent.click(toggle);
    fireEvent.click(form.getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(drawer.isConnected).toBe(false));
    expect((await current()).tasks.find((t) => t.title === title)).toMatchObject({
      dependencies: [dependency.id],
      parentId: parent.id,
      collaborators: [helper.id],
      recurrence: 'weekly',
      dueDate: '2032-01-05',
    });
  });

  it('creates a task with selected-owner defaults and persists checklist progress', async () => {
    await mount(false, 'tasks');
    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    const dialog = await screen.findByRole('dialog');
    const outcome = within(dialog).getByLabelText(/^Outcome & context/);
    const checklistHeading = within(dialog).getByRole('heading', { name: 'Add checklist' });
    expect(outcome.closest('label')?.nextElementSibling?.contains(checklistHeading)).toBe(true);
    const requiredIndicator = (label: string | RegExp) =>
      within(dialog).getByLabelText(label).closest('label')?.querySelector('[data-slot="required-indicator"]');
    for (const label of ['Task title', 'Accountable owner', 'Deadline']) {
      expect(requiredIndicator(label)?.getAttribute('aria-hidden')).toBe('true');
    }
    expect(requiredIndicator(/^Outcome & context/)).toBeNull();
    expect(requiredIndicator('Reviewer')).toBeNull();
    const title = 'UI integration delivery commitment';
    changeField(within(dialog).getByLabelText('Task title'), {
      target: { value: title },
    });
    chooseOption(within(dialog).getByLabelText('Accountable owner'), 'u-member');
    expect((within(dialog).getByLabelText('Department') as HTMLSelectElement).value).toBe('d-eng');
    expect((within(dialog).getByLabelText('Reviewer') as HTMLSelectElement).value).toBe('u-head');
    const approval = within(dialog).getByRole<HTMLInputElement>('checkbox', {
      name: 'Require independent approval before completion',
    });
    expect(approval.checked).toBe(false);
    expect(requiredIndicator('Reviewer')).toBeNull();
    fireEvent.click(approval);
    expect(requiredIndicator('Reviewer')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Progress estimate')).toBeNull();
    const statuses = openSelect(within(dialog).getByLabelText('Status'));
    expect(
      within(statuses)
        .getAllByRole('option')
        .map((option) => option.dataset.choiceValue),
    ).toEqual(['backlog', 'todo']);
    closeSelect(statuses);
    const { todayInTimezone, addDays } = await import('./data/metrics');
    const deadline = addDays(todayInTimezone('Asia/Kolkata'), 7);
    changeField(within(dialog).getByLabelText('Deadline'), { target: { value: deadline } });
    changeField(outcome, {
      target: { value: 'The signed engineering pack is available for review.' },
    });
    changeField(within(dialog).getByLabelText('New checklist item'), {
      target: { value: 'Attach the signed pack' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    const criterion = within(dialog).getByRole<HTMLInputElement>('textbox', {
      name: 'Acceptance criterion 1',
    });
    expect(criterion.value).toBe('Attach the signed pack');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Complete criterion 1' }));
    changeField(criterion, { target: { value: 'Attach the signed engineering pack' } });
    fireEvent.keyDown(criterion, { key: 'Enter' });
    expect(dialog.isConnected).toBe(true);
    const remainingCriteria = ['Review measurements', 'Verify sign-off', 'Notify the team'];
    for (const text of remainingCriteria) {
      const input = within(dialog).getByLabelText('New checklist item');
      changeField(input, { target: { value: text } });
      if (text === 'Notify the team') {
        const create = within(dialog).getByRole('button', { name: 'Create task' });
        fireEvent.click(create);
        fireEvent.click(create);
        expect(document.activeElement).toBe(input);
        expect(within(dialog).getByText('Add or clear the unfinished checklist item.')).toBeTruthy();
        fireEvent.keyDown(input, { key: 'Enter' });
      } else fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
      expect(document.activeElement).toBe(input);
    }
    expect(within(dialog).getByText('1/4 complete · 25%')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    const created = (await current()).tasks.find((task) => task.title === title);
    expect(created).toMatchObject({
      ownerId: 'u-member',
      reviewerId: 'u-head',
      departmentId: 'd-eng',
      dueDate: deadline,
      originalDueDate: deadline,
      status: 'todo',
      progress: 25,
      requiresApproval: true,
      version: 1,
    });
    expect(created?.checklist).toEqual([
      { id: expect.any(String), text: 'Attach the signed engineering pack', done: true },
      ...remainingCriteria.map((text) => ({ id: expect.any(String), text, done: false })),
    ]);

    fireEvent.click(screen.getByText(title, { exact: true }));
    const editing = await screen.findByRole('dialog');
    fireEvent.click(within(editing).getByRole('checkbox', { name: 'Complete criterion 2' }));
    expect(within(editing).getByText('2/4 complete · 50%')).toBeTruthy();
    expect(within(editing).queryByLabelText('Progress estimate')).toBeNull();
    fireEvent.click(within(editing).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(editing.isConnected).toBe(false));
    const saved = (await current()).tasks.find((task) => task.id === created?.id);
    expect(saved).toMatchObject({ progress: 50, status: 'todo', version: 2 });
    expect(saved?.checklist.map((item) => item.done)).toEqual([true, true, false, false]);
    fireEvent.click(screen.getByText(title, { exact: true }));
    const reopened = await screen.findByRole('dialog');
    expect(within(reopened).getByText('2/4 complete · 50%')).toBeTruthy();
  });

  it('requires an explicit reopen before changing an accepted task', async () => {
    await mount(false, 'tasks');
    const actor = user();
    changeField(screen.getByLabelText('Search tasks'), {
      target: { value: 'Finish first-article dimensional inspection' },
    });
    await actor.click(
      screen.getByRole('button', { name: /Finish first-article dimensional inspection/ }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Task title').closest('fieldset')?.disabled).toBe(true);
    expect(within(dialog).queryByRole('button', { name: 'Save changes' })).toBeNull();
    const action = within(dialog).getByRole('button', { name: 'Return to In progress' });
    await actor.click(action);
    const confirmation = await screen.findByRole('dialog', {
      name: 'Change status to In progress?',
    });
    expect((await current()).tasks.find((t) => t.id === 't-017')?.status).toBe('done');
    await actor.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(confirmation.isConnected).toBe(false));
    expect((await current()).tasks.find((t) => t.id === 't-017')?.status).toBe('done');

    await actor.click(action);
    const confirmed = await screen.findByRole('dialog', { name: 'Change status to In progress?' });
    await actor.click(within(confirmed).getByRole('button', { name: 'Move to In progress' }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Task title').closest('fieldset')?.disabled).toBe(false),
    );
    expect((await current()).tasks.find((t) => t.id === 't-017')?.status).toBe('in_progress');
    expect(within(dialog).queryByRole('button', { name: 'Save changes' })).toBeNull();
    changeField(within(dialog).getByLabelText('Task title'), {
      target: { value: 'Updated first-article dimensional inspection' },
    });
    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeTruthy();
    const statuses = openSelect(within(dialog).getByLabelText('Status'));
    expect(statuses.querySelector('[data-choice-value=done]')?.getAttribute('aria-disabled')).toBe(
      'true',
    );
    closeSelect(statuses);
  });

  it('confirms before moving an accepted task from the Board', async () => {
    await mount(false, 'tasks');
    const actor = user();
    changeField(screen.getByLabelText('Search tasks'), {
      target: { value: 'Finish first-article dimensional inspection' },
    });
    await actor.click(screen.getByRole('button', { name: 'Board' }));
    const status = screen.getByLabelText<HTMLSelectElement>(
      'Move Finish first-article dimensional inspection to status',
    );
    chooseOption(status, 'in_progress');
    const confirmation = await screen.findByRole('dialog', {
      name: 'Change status to In progress?',
    });
    expect(status.value).toBe('done');
    await actor.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(confirmation.isConnected).toBe(false));
    expect((await current()).tasks.find((t) => t.id === 't-017')?.status).toBe('done');

    chooseOption(status, 'in_progress');
    const confirmed = await screen.findByRole('dialog', { name: 'Change status to In progress?' });
    await actor.click(within(confirmed).getByRole('button', { name: 'Move to In progress' }));
    await waitFor(() => expect(confirmed.isConnected).toBe(false));
    expect((await current()).tasks.find((t) => t.id === 't-017')?.status).toBe('in_progress');
  });

  it('switches companies without carrying a task drawer or filters into the next scope', async () => {
    await mount();
    const actor = user();
    await actor.click(screen.getByRole('button', { name: /^Overdue tasks/ }));
    await actor.click(screen.getByRole('button', { name: 'New task' }));
    await screen.findByRole('dialog');
    // A company change can originate from another tab or app surface while a dialog is open.
    const companySelect = document.querySelector(
      'button[aria-label="Switch company"]',
    ) as HTMLSelectElement;
    changeField(companySelect, { target: { value: 'c-meridian' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(
        (screen.getByRole('combobox', { name: 'Switch company' }) as HTMLSelectElement).value,
      ).toBe('c-meridian'),
    );
    await screen.findByRole('heading', { name: 'Your business, in focus.' });
    await actor.click(screen.getByRole('button', { name: 'All tasks' }));
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    expect(within(screen.getByRole('table')).getAllByRole('button')).toHaveLength(
      (await demo.readDemoWorkspace('c-meridian', 'u-founder')).tasks.length,
    );
  });

  it('lands members on My work and lets them comment without editing task structure', async () => {
    await mount(true);
    const actor = user();
    expect(screen.queryByRole('button', { name: 'Overview' })).toBeNull();
    await actor.click(screen.getByRole('button', { name: /Release revised podium drawings/ }));
    const dialog = await screen.findByRole('dialog');
    for (const label of ['Accountable owner', 'Department', 'Project', 'Reviewer'])
      expect(within(dialog).getByLabelText(label).matches(':disabled')).toBe(true);
    expect(within(dialog).getByLabelText('Task title').matches(':disabled')).toBe(false);
    expect(
      (
        within(dialog).getByLabelText(
          'Require independent approval before completion',
        ) as HTMLInputElement
      ).disabled,
    ).toBe(true);
    await actor.click(within(dialog).getByRole('button', { name: /^Activity/ }));
    await actor.type(
      within(dialog).getByLabelText('Write a comment'),
      'The updated drawing is ready for the next coordination review.',
    );
    await actor.click(within(dialog).getByRole('button', { name: 'Post comment' }));
    await within(dialog).findByText(
      'The updated drawing is ready for the next coordination review.',
      { selector: 'p' },
    );
    expect((await current()).tasks.find((t) => t.id === 't-001')?.comments.at(-1)?.userId).toBe(
      'u-member',
    );
  });
});
