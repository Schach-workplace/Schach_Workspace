import { FieldGroup } from '@/components/ui/field';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import GoalMetadataForm from './GoalMetadataForm';
import { COMPANY_TIMEZONES, fiscalMonthLabel } from '../../../shared/companySettings';
import { useConfirmation } from './ConfirmationDialog';
import { useId, useState, type FormEvent } from 'react';
import { useWorkspace } from '../store';
import { SUPPORTED_CURRENCIES } from '../data/finance';
import type { Company, Department, Goal, Person, Project } from '../types';
import { canAdmin, ErrorMessage, Field, Modal, ownsScope, SaveButton } from './UI';
import PasswordField from './PasswordField';
import { newPasswordProblem, passwordRequirement } from '../../../shared/auth/password';
import type { Invitation } from './Invitations';

export type EntityKind = 'project' | 'goal' | 'person' | 'department' | 'company';
type Entity = Project | Goal | Person | Department | Company;
export default function EntityForm(props: {
  kind: EntityKind;
  item?: Entity;
  pendingHeadInvitations?: Invitation[];
  onClose: () => void;
}) {
  return props.kind === 'goal' ? (
    <GoalMetadataForm item={props.item as Goal | undefined} onClose={props.onClose} />
  ) : (
    <GenericEntityForm {...props} />
  );
}
function GenericEntityForm({
  kind,
  item,
  pendingHeadInvitations,
  onClose,
}: {
  kind: EntityKind;
  item?: Entity;
  pendingHeadInvitations?: Invitation[];
  onClose: () => void;
}) {
  const { data: workspace, mode, mutate, saving } = useWorkspace();
  const confirm = useConfirmation();
  const projectTeamHelp = useId();
  const data = workspace!;
  const initial = item ? { ...item } : {};
  const [values, setValues] = useState<Record<string, unknown>>({
    name: '',
    description: '',
    departmentId: data.me.departmentId,
    ownerId: data.me.id,
    memberIds: [],
    managerId: '',
    headId: '',
    plannedHeadEmployeeId: '',
    plannedHeadInvitationId: '',
    dueDate: '',
    color: '#f97316',
    status: 'active',
    taskOwnerPolicy: 'actor',
    defaultTaskOwnerId: '',
    defaultReviewerId: '',
    defaultRequiresApproval: false,
    title: '',
    email: '',
    employeeId: '',
    password: '',
    role: 'member',
    capacityHours: 40,
    active: true,
    unit: '%',
    baseline: 0,
    current: 0,
    target: 100,
    taskIds: [],
    slug: '',
    industry: '',
    timezone: data.company.timezone,
    currency: 'INR',
    fiscalYearStartMonth: 4,
    ...initial,
  });
  const [error, setError] = useState('');
  const [actorPassword, setActorPassword] = useState('');
  const get = (key: string) => String(values[key] ?? '');
  const set = (key: string, value: unknown) => setValues((v) => ({ ...v, [key]: value }));
  const editableEmail =
    kind === 'person' &&
    !!item &&
    mode === 'api' &&
    data.me.role === 'founder' &&
    item.id !== data.me.id;
  const originalEmail = kind === 'person' && item ? (item as Person).email : '';
  const nextEmail = get('email').trim().toLowerCase();
  const emailChanged = editableEmail && nextEmail !== originalEmail.trim().toLowerCase();
  const names: Record<EntityKind, string> = {
    project: 'project',
    goal: 'goal',
    person: 'person',
    department: 'department',
    company: 'company',
  };
  const paths: Record<EntityKind, string> = {
    project: '/projects',
    goal: '/goals',
    person: '/people',
    department: '/departments',
    company: '/companies',
  };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (emailChanged && !actorPassword) {
      setError('Enter your current password to change this employee’s email.');
      return;
    }
    if (kind === 'person' && !item) {
      const problem = newPasswordProblem(get('password'));
      if (problem) {
        setError(problem);
        return;
      }
    }
    if (
      kind === 'person' &&
      item &&
      values.active === false &&
      (item as Person).active &&
      !(await confirm({
        title: 'Revoke company access?',
        description:
          'Account sessions will end. Existing responsibilities stay assigned to this person.',
        confirmLabel: 'Revoke access',
      }))
    )
      return;
    setError('');
    const fields: Record<EntityKind, string[]> = {
      project: [
        'name',
        'description',
        'departmentId',
        'ownerId',
        'memberIds',
        'dueDate',
        'color',
        'status',
        'taskOwnerPolicy',
        'defaultTaskOwnerId',
        'defaultReviewerId',
        'defaultRequiresApproval',
      ],
      goal: [
        'name',
        'description',
        'ownerId',
        'departmentId',
        'unit',
        'baseline',
        'target',
        'current',
        'dueDate',
        'taskIds',
      ],
      person: item
        ? ['role', 'departmentId', 'managerId', 'title', 'capacityHours', 'active', 'employeeId']
        : [
            'name',
            'email',
            'employeeId',
            'password',
            'role',
            'departmentId',
            'managerId',
            'title',
            'capacityHours',
          ],
      department: ['name', 'headId', 'color', 'description'],
      company: [
        'name',
        'slug',
        'industry',
        'timezone',
        'color',
        'currency',
        'fiscalYearStartMonth',
      ],
    };
    const body = Object.fromEntries(fields[kind].map((k) => [k, values[k]]));
    if (kind === 'project' && item) body.version = values.version;
    if (kind === 'person' && item) body.expectedVersion = values.membershipVersion;
    if (emailChanged) {
      body.email = nextEmail;
      body.expectedEmail = originalEmail;
      body.actorPassword = actorPassword;
    }
    if (kind === 'department' && item) body.expectedVersion = values.version;
    if (kind === 'department' && pendingHeadInvitations !== undefined) {
      body.plannedHeadEmployeeId = values.plannedHeadEmployeeId;
      body.plannedHeadInvitationId = values.plannedHeadInvitationId;
    }
    try {
      await mutate(
        item ? (kind === 'company' ? '' : `${paths[kind]}/${item.id}`) : paths[kind],
        body,
        item ? 'PATCH' : 'POST',
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save changes.');
    } finally {
      setActorPassword('');
    }
  }
  const department = (
    <Field label="Department">
      <WorkspaceSelect
        value={get('departmentId')}
        onValueChange={(selectedValue) => set('departmentId', selectedValue)}
      >
        <SelectOption value="">No department</SelectOption>
        {data.departments
          .filter(
            (d) => canAdmin(data) || d.id === data.me.departmentId || d.id === get('departmentId'),
          )
          .map((d) => (
            <SelectOption key={d.id} value={d.id}>
              {d.name}
            </SelectOption>
          ))}
      </WorkspaceSelect>
    </Field>
  );
  const owner = (
    <Field label="Owner">
      <WorkspaceSelect
        required
        value={get('ownerId')}
        onValueChange={(selectedValue) => set('ownerId', selectedValue)}
      >
        {data.people
          .filter((p) => p.active && (ownsScope(data, p.id) || p.id === get('ownerId')))
          .map((p) => (
            <SelectOption key={p.id} value={p.id}>
              {p.name}
            </SelectOption>
          ))}
      </WorkspaceSelect>
    </Field>
  );
  const projectMembers = (values.memberIds ?? []) as string[];
  const projectPeople = data.people.filter(
    (person) => projectMembers.includes(person.id) || (person.active && ownsScope(data, person.id)),
  );
  const activeDepartmentHead =
    pendingHeadInvitations &&
    data.people.find(
      (p) => p.active && p.departmentId === item?.id && p.employeeId && p.id === get('headId'),
    );
  const headInvitations = pendingHeadInvitations?.filter((i) => i.employeeId);
  const plannedEmployeeId = get('plannedHeadEmployeeId');
  const plannedInvitationId = get('plannedHeadInvitationId');
  const plannedHeadSelection = plannedInvitationId
    ? `invitation:${plannedInvitationId}`
    : plannedEmployeeId;
  const plannedHeadAvailable = plannedInvitationId
    ? headInvitations?.some(
        (i) => i.id === plannedInvitationId && i.employeeId === plannedEmployeeId,
      )
    : activeDepartmentHead?.employeeId === plannedEmployeeId;
  return (
    <Modal
      open
      onClose={onClose}
      title={`${item ? 'Edit' : 'New'} ${names[kind]}`}
      description={
        kind === 'person'
          ? 'Set their role, reporting line and planning capacity.'
          : kind === 'company'
            ? 'Each company has its own people, permissions and work.'
            : `Keep ownership and expectations clear for this ${names[kind]}.`
      }
    >
      <FieldGroup
        as="form"
        onSubmit={submit}
        className={kind === 'project' ? 'entity-form entity-form-project' : 'entity-form'}
      >
        <ErrorMessage error={error} />
        <Field label={kind === 'person' ? 'Full name' : 'Name'}>
          <Input
            required
            autoFocus
            maxLength={160}
            value={get('name')}
            disabled={kind === 'person' && !!item}
            onChange={(e) => {
              set('name', e.target.value);
              if (kind === 'company' && !item)
                set(
                  'slug',
                  e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')
                    .replace(/^-|-$/g, ''),
                );
            }}
            placeholder={kind === 'project' ? 'e.g. Q4 market expansion' : ''}
          />
        </Field>
        {(kind === 'project' || kind === 'goal' || kind === 'department') && (
          <Field label="Description">
            <Textarea
              rows={3}
              value={get('description')}
              onChange={(e) => set('description', e.target.value)}
            />
          </Field>
        )}
        {kind === 'project' && (
          <>
            <div className="field">
              <span className="field-label">Project team</span>
              <WorkspaceSelect
                multiple
                aria-label="Project team"
                aria-describedby={projectTeamHelp}
                value={projectMembers}
                onValueChange={(members) => set('memberIds', members)}
              >
                {projectPeople.map((person) => (
                  <SelectOption key={person.id} value={person.id}>
                    {person.name}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
              <small id={projectTeamHelp}>
                Selected people can open this project as soon as it’s saved.
              </small>
            </div>
            <Field label="Task owner default">
              <WorkspaceSelect
                value={get('taskOwnerPolicy')}
                onValueChange={(selectedValue) => set('taskOwnerPolicy', selectedValue)}
              >
                <SelectOption value="actor">Person creating the task</SelectOption>
                <SelectOption value="project_owner">Project owner</SelectOption>
                <SelectOption value="fixed">Selected person</SelectOption>
              </WorkspaceSelect>
            </Field>
            {get('taskOwnerPolicy') === 'fixed' && (
              <Field label="Default task owner">
                <WorkspaceSelect
                  value={get('defaultTaskOwnerId')}
                  onValueChange={(selectedValue) => set('defaultTaskOwnerId', selectedValue)}
                >
                  <SelectOption value="">Choose a person</SelectOption>
                  {data.people
                    .filter((p) => p.active && ownsScope(data, p.id))
                    .map((p) => (
                      <SelectOption key={p.id} value={p.id}>
                        {p.name}
                      </SelectOption>
                    ))}
                </WorkspaceSelect>
              </Field>
            )}
            <Field label="Default independent reviewer">
              <WorkspaceSelect
                value={get('defaultReviewerId')}
                onValueChange={(selectedValue) => set('defaultReviewerId', selectedValue)}
              >
                <SelectOption value="">No default reviewer</SelectOption>
                {data.people
                  .filter((p) => p.active && p.role !== 'viewer')
                  .map((p) => (
                    <SelectOption key={p.id} value={p.id}>
                      {p.name}
                    </SelectOption>
                  ))}
              </WorkspaceSelect>
            </Field>
            <Label className="project-review-setting">
              <Input
                type="checkbox"
                checked={!!values.defaultRequiresApproval}
                onChange={(e) => set('defaultRequiresApproval', e.target.checked)}
              />{' '}
              Require independent task review
            </Label>
          </>
        )}
        {(kind === 'project' || kind === 'goal') && (
          <div className="form-grid">
            {owner}
            {department}
            <Field label="Target date">
              <Input
                type="date"
                value={get('dueDate')}
                onChange={(e) => set('dueDate', e.target.value)}
              />
            </Field>
            {kind === 'project' && (
              <Field label="Status">
                <WorkspaceSelect
                  value={get('status')}
                  onValueChange={(selectedValue) => set('status', selectedValue)}
                >
                  <SelectOption value="active">Active</SelectOption>
                  <SelectOption value="on_hold">On hold</SelectOption>
                  <SelectOption value="completed">Completed</SelectOption>
                  <SelectOption value="archived">Archived</SelectOption>
                </WorkspaceSelect>
              </Field>
            )}
          </div>
        )}
        {kind === 'goal' && (
          <>
            <div className="form-grid">
              <Field label="Unit">
                <Input
                  required
                  value={get('unit')}
                  onChange={(e) => set('unit', e.target.value)}
                  placeholder="%, customers, ₹…"
                />
              </Field>
              <Field label="Baseline">
                <Input
                  required
                  type="number"
                  step="any"
                  value={get('baseline')}
                  onChange={(e) => set('baseline', Number(e.target.value))}
                />
              </Field>
              <Field label="Target">
                <Input
                  required
                  type="number"
                  step="any"
                  value={get('target')}
                  onChange={(e) => set('target', Number(e.target.value))}
                />
              </Field>
              <Field label="Current result">
                <Input
                  required
                  type="number"
                  step="any"
                  value={get('current')}
                  onChange={(e) => set('current', Number(e.target.value))}
                />
              </Field>
            </div>
            <Field
              label="Contributing tasks"
              hint="Select one or more tasks. Lower-is-better targets are supported."
            >
              <WorkspaceSelect
                multiple

                value={values.taskIds as string[]}
                onValueChange={(selectedValues) => set('taskIds', selectedValues)}
              >
                {data.tasks.map((t) => (
                  <SelectOption key={t.id} value={t.id}>
                    {t.code} · {t.title}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </Field>
          </>
        )}
        {kind === 'person' && (
          <>
            <Field label="Email">
              <Input
                required
                type="email"
                maxLength={254}
                disabled={!!item && !editableEmail}
                value={get('email')}
                onChange={(e) => {
                  set('email', e.target.value);
                  setActorPassword('');
                }}
              />
            </Field>
            {emailChanged && (
              <PasswordField
                label="Your current password"
                hint="Changing this employee’s email will sign them out of their existing sessions."
                required
                autoComplete="current-password"
                value={actorPassword}
                onChange={(e) => setActorPassword(e.target.value)}
              />
            )}
            <Field label="Employee ID" hint="Optional. This ID can also be used to sign in.">
              <Input
                value={get('employeeId')}
                maxLength={64}
                autoCapitalize="characters"
                onChange={(e) => set('employeeId', e.target.value)}
                placeholder="e.g. EMP-001"
              />
            </Field>
            {!item && (
              <PasswordField
                label="Initial password"
                hint={`${passwordRequirement} Share credentials directly. No invitation email is sent.`}
                required
                autoComplete="new-password"
                value={get('password')}
                onChange={(e) => set('password', e.target.value)}
              />
            )}
            <div className="form-grid">
              <Field label="Job title">
                <Input value={get('title')} onChange={(e) => set('title', e.target.value)} />
              </Field>
              <Field label="Role">
                <WorkspaceSelect
                  value={get('role')}
                  onValueChange={(selectedValue) => set('role', selectedValue)}
                >
                  {[
                    'founder',
                    'ceo',
                    'admin',
                    'finance',
                    'head',
                    'manager',
                    'member',
                    'viewer',
                  ].map((r) => (
                    <SelectOption
                      key={r}
                      value={r}
                      disabled={['founder', 'ceo'].includes(r) && data.me.role !== 'founder'}
                    >
                      {
                        (
                          {
                            founder: 'Founder',
                            ceo: 'CEO',
                            admin: 'Company admin',
                            finance: 'Finance',
                            head: 'Department head',
                            manager: 'Manager',
                            member: 'Member',
                            viewer: 'Viewer',
                          } as Record<string, string>
                        )[r]
                      }
                    </SelectOption>
                  ))}
                </WorkspaceSelect>
              </Field>
              {department}
              <Field label="Reports to">
                <WorkspaceSelect
                  value={get('managerId')}
                  onValueChange={(selectedValue) => set('managerId', selectedValue)}
                >
                  <SelectOption value="">No reporting manager</SelectOption>
                  {data.people
                    .filter((p) => p.active && p.id !== item?.id)
                    .map((p) => (
                      <SelectOption key={p.id} value={p.id}>
                        {p.name}
                      </SelectOption>
                    ))}
                </WorkspaceSelect>
              </Field>
              <Field
                label="Weekly capacity (hours)"
                hint="Used for workload planning, not scoring."
              >
                <Input
                  required
                  type="number"
                  min={0}
                  max={168}
                  step={1}
                  value={get('capacityHours')}
                  onChange={(e) => set('capacityHours', Number(e.target.value))}
                />
              </Field>
            </div>
            {item && (
              <Label className="check-field">
                <Input
                  type="checkbox"
                  checked={!!values.active}
                  onChange={(e) => set('active', e.target.checked)}
                />
                <span>Active company membership</span>
              </Label>
            )}
          </>
        )}
        {kind === 'department' && (
          <>
            <Field label="Department head">
              <WorkspaceSelect
                value={get('headId')}
                onValueChange={(selectedValue) =>
                  setValues((v) => ({
                    ...v,
                    headId: selectedValue,
                    plannedHeadEmployeeId: '',
                    plannedHeadInvitationId: '',
                  }))
                }
              >
                <SelectOption value="">Not assigned yet</SelectOption>
                {data.people
                  .filter((p) => p.active)
                  .map((p) => (
                    <SelectOption key={p.id} value={p.id}>
                      {p.name}
                    </SelectOption>
                  ))}
              </WorkspaceSelect>
            </Field>
            {pendingHeadInvitations !== undefined && (
              <Field
                label="Planned reporting head"
                hint="Assign an invited department head now. Their team will report to them automatically when they join."
              >
                <WorkspaceSelect
                  aria-label="Planned reporting head"
                  value={plannedHeadSelection}
                  onValueChange={(value) => {
                    const invite = headInvitations?.find((i) => `invitation:${i.id}` === value);
                    setValues((v) => ({
                      ...v,
                      plannedHeadEmployeeId: invite?.employeeId ?? value,
                      plannedHeadInvitationId: invite?.id ?? '',
                    }));
                  }}
                >
                  <SelectOption value="">No planned assignment</SelectOption>
                  {activeDepartmentHead && (
                    <SelectOption value={activeDepartmentHead.employeeId}>
                      {activeDepartmentHead.name} (active)
                    </SelectOption>
                  )}
                  {headInvitations?.map((i) => (
                    <SelectOption key={i.id} value={`invitation:${i.id}`}>
                      {i.employeeName || i.email} (
                      {i.status === 'expired' ? 'invitation expired' : 'invited'})
                    </SelectOption>
                  ))}
                  {plannedHeadSelection && !plannedHeadAvailable && (
                    <SelectOption value={plannedHeadSelection} disabled>
                      {plannedEmployeeId} (unavailable)
                    </SelectOption>
                  )}
                </WorkspaceSelect>
              </Field>
            )}
          </>
        )}
        {kind === 'company' && (
          <>
            <div className="form-grid">
              <Field label="Company identifier" hint="Lowercase letters, numbers and hyphens.">
                <Input
                  required
                  pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                  value={get('slug')}
                  onChange={(e) => set('slug', e.target.value)}
                />
              </Field>
              <Field label="Industry">
                <Input value={get('industry')} onChange={(e) => set('industry', e.target.value)} />
              </Field>
            </div>
            <div className="form-grid">
              <Field
                label="Company currency"
                hint={
                  item && (data.budgets.length > 0 || data.expenses.length > 0)
                    ? 'Locked after the first budget or expense.'
                    : 'All budgets and expenses use this currency.'
                }
              >
                <WorkspaceSelect
                  value={get('currency')}
                  disabled={!!item && (data.budgets.length > 0 || data.expenses.length > 0)}
                  onValueChange={(selectedValue) => set('currency', selectedValue)}
                >
                  {SUPPORTED_CURRENCIES.map((currency) => (
                    <SelectOption key={currency}>{currency}</SelectOption>
                  ))}
                </WorkspaceSelect>
              </Field>
              <Field
                label="Financial year starts"
                hint="Set this before recording financial activity."
              >
                <WorkspaceSelect
                  value={get('fiscalYearStartMonth')}
                  disabled={!!item && (data.budgets.length > 0 || data.expenses.length > 0)}
                  onValueChange={(selectedValue) =>
                    set('fiscalYearStartMonth', Number(selectedValue))
                  }
                >
                  {Array.from({ length: 12 }, (_, i) => (
                    <SelectOption key={i} value={i + 1}>
                      {fiscalMonthLabel(i + 1)}
                    </SelectOption>
                  ))}
                </WorkspaceSelect>
              </Field>
            </div>
            <Field label="Timezone" hint="Calendar deadlines use this timezone.">
              <WorkspaceSelect
                value={get('timezone')}
                onValueChange={(selectedValue) => set('timezone', selectedValue)}
              >
                {Array.from(new Set([data.company.timezone, ...COMPANY_TIMEZONES])).map((t) => (
                  <SelectOption key={t}>{t}</SelectOption>
                ))}
              </WorkspaceSelect>
            </Field>
          </>
        )}
        {['project', 'department', 'company'].includes(kind) && (
          <Field label="Colour">
            <div className="color-field">
              <Input
                type="color"
                value={get('color')}
                onChange={(e) => set('color', e.target.value)}
              />
              <span>{get('color')}</span>
            </div>
          </Field>
        )}
        <div className="form-actions">
          <Button
            variant="secondary"
            size="workspace"
            type="button"
            className="button button-secondary"
            onClick={onClose}
          >
            Cancel
          </Button>
          <SaveButton saving={saving}>{item ? 'Save changes' : `Create ${names[kind]}`}</SaveButton>
        </div>
      </FieldGroup>
    </Modal>
  );
}
