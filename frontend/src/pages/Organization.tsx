import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Card } from '@/components/ui/card';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { usePeopleTools } from '../components/PeopleTools';
import { workspaceRoleLabels as roleNames } from '../../../shared/workspaceNavigation';
import { DirectCompanyRevocation } from '../components/DepartureHandover';
import { useState } from 'react';
import '../styles/people.css';
import {
  ArrowRight,
  Building2,
  FileUp,
  GitBranch,
  Mail,
  Pencil,
  Plus,
  ListChecks,
  Search,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import { useWorkspace } from '../store';
import type { Department, Person, TaskFilters, View } from '../types';
import EntityForm, { type EntityKind } from '../components/EntityForm';
import {
  grantableRoles,
  inviteRoleNames,
  InvitePeoplePanel,
  type Invitation,
} from '../components/Invitations';
import { usePeopleRead } from '../data/people';
import PersonPasswordReset from '../components/PersonPasswordReset';
import PeopleBulkImport from '../components/PeopleBulkImport';
import ConnectPolicyPanel from '../communication/ConnectPolicyPanel';
import {
  Avatar,
  canAdmin,
  departmentName,
  EmptyState,
  isOpen,
  Modal,
  personName,
} from '../components/UI';

export { roleNames };
export default function Organization({
  onNavigate,
}: {
  onNavigate: (view: View, filters?: Partial<TaskFilters>) => void;
}) {
  const { data: workspace, mode, authorizing } = useWorkspace();
  const data = workspace!;
  const [tab, setTab] = useState('people');
  const [inviting, setInviting] = useState(false);
  const [importCompany, setImportCompany] = useState('');
  const openPeople = usePeopleTools();
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [active, setActive] = useState('all');
  const [selected, setSelected] = useState<Person | null>(null);
  const [editing, setEditing] = useState<{ kind: EntityKind; item?: Person | Department } | null>(
    null,
  );
  const admin = canAdmin(data);
  const canViewInvitations = admin && mode === 'api';
  const invitationRead = usePeopleRead<{ invitations: Invitation[] }>(
    '/invitations?status=pending',
    canViewInvitations,
    undefined,
    { keepVisibleDuringRefresh: true },
  );
  const memberEmails = new Set(data.people.map((p) => p.email.toLowerCase()));
  const invitations = (invitationRead.data?.invitations ?? []).filter(
    (i) =>
      (i.status === 'pending' || i.status === 'expired') &&
      !memberEmails.has(i.email.toLowerCase()),
  );
  const departmentsById = new Map(data.departments.map((d) => [d.id, d]));
  const pendingHeads = new Map(
    invitations
      .filter((i) => {
        const department = departmentsById.get(i.departmentId);
        return (
          department?.plannedHeadInvitationId === i.id &&
          i.employeeId &&
          i.employeeId === department.plannedHeadEmployeeId
        );
      })
      .map((i) => [i.departmentId, i]),
  );
  const reportingManagerName = (
    departmentId: string,
    employeeId: string | undefined,
    role: string,
    managerId?: string,
  ) => {
    const d = departmentsById.get(departmentId);
    if (
      d?.plannedHeadEmployeeId &&
      employeeId !== d.plannedHeadEmployeeId &&
      !['founder', 'ceo', 'admin'].includes(role)
    ) {
      const pendingHead = pendingHeads.get(departmentId);
      if (pendingHead) {
        return `${pendingHead.employeeName || pendingHead.email} (${pendingHead.status === 'expired' ? 'invitation expired' : 'invited'})`;
      }
      // An invitation inherits the configured head on acceptance. Existing
      // members retain their actual manager if changed by an administrator.
      if (managerId === undefined && !d.plannedHeadInvitationId) {
        const head = data.people.find(
          (p) =>
            p.id === d.headId &&
            p.active &&
            p.departmentId === d.id &&
            p.employeeId === d.plannedHeadEmployeeId,
        );
        if (head) return head.name;
      }
    }
    return managerId ? personName(data, managerId) : undefined;
  };
  const people = data.people.filter(
    (p) =>
      `${p.name} ${p.email} ${p.title} ${p.employeeId ?? ''}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (!department || p.departmentId === department) &&
      (active === 'all' ||
        (active === 'active' && p.active) ||
        (active === 'inactive' && !p.active)),
  );
  const invitedPeople = invitations.filter(
    (i) =>
      (active === 'all' || active === 'invited') &&
      `${i.employeeName ?? ''} ${i.email} ${i.title} ${i.employeeId ?? ''}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (!department || i.departmentId === department),
  );
  const leadership = data.people.filter(
    (p) => p.active && ['founder', 'ceo', 'admin'].includes(p.role),
  );
  const departmentIDs = new Set(data.departments.map((d) => d.id));
  const unassignedMembers = data.people.filter(
    (p) => !departmentIDs.has(p.departmentId) && !leadership.some((leader) => leader.id === p.id),
  );
  const unassignedInvitations = invitations.filter((i) => !departmentIDs.has(i.departmentId));
  const hierarchyDepartments = data.departments.map((d) => ({
    id: d.id,
    name: d.name,
    color: d.color,
    headId: d.headId,
    members: data.people.filter((p) => p.departmentId === d.id),
    invited: invitations.filter((i) => i.departmentId === d.id),
  }));
  if (unassignedMembers.length || unassignedInvitations.length) {
    hierarchyDepartments.push({
      id: '',
      name: 'No department',
      color: '#94a3b8',
      headId: '',
      members: unassignedMembers,
      invited: unassignedInvitations,
    });
  }
  const canImport = admin && mode === 'api' && data.peopleBulkImportEnabled;
  return (
    <div className="page-content">
      {mode === 'demo' && (
        <p role="status" className="notice">
          Fictional local People demonstration. No real accounts, credentials, private invitations
          or server changes. Starting task templates and private review obligations require a
          connected company.
        </p>
      )}
      <div className="organization-summary">
        <div>
          <span className="org-summary-icon">
            <UsersRound size={21} />
          </span>
          <div>
            <strong>{data.people.length + invitations.length}</strong>
            <span>{canViewInvitations && !invitationRead.ready ? 'Members' : 'Total people'}</span>
            <span>
              {data.people.filter((p) => p.active).length} active
              {canViewInvitations && invitationRead.ready ? ` · ${invitations.length} invited` : ''}
            </span>
          </div>
        </div>
        <div>
          <span className="org-summary-icon">
            <Building2 size={21} />
          </span>
          <div>
            <strong>{data.departments.length}</strong>
            <span>Departments</span>
          </div>
        </div>
        <div>
          <span className="org-summary-icon">
            <GitBranch size={21} />
          </span>
          <div>
            <strong>
              {data.people.filter((p) => p.active && ['head', 'manager'].includes(p.role)).length +
                invitations.filter(
                  (i) =>
                    ['head', 'manager'].includes(i.role) ||
                    pendingHeads.get(i.departmentId)?.id === i.id,
                ).length}
            </strong>
            <span>Heads & managers</span>
          </div>
        </div>
      </div>
      <div className="task-toolbar">
        <div className="segmented organization-tabs" role="group" aria-label="Organization views">
          <Button
            aria-pressed={tab === 'people'}
            className={tab === 'people' ? 'active' : ''}
            onClick={() => setTab('people')}
          >
            <UsersRound size={15} />
            People
          </Button>
          <Button
            aria-pressed={tab === 'departments'}
            className={tab === 'departments' ? 'active' : ''}
            onClick={() => setTab('departments')}
          >
            <Building2 size={15} />
            Departments
          </Button>
          <Button
            aria-pressed={tab === 'hierarchy'}
            className={tab === 'hierarchy' ? 'active' : ''}
            onClick={() => setTab('hierarchy')}
          >
            <GitBranch size={15} />
            Reporting lines
          </Button>
          {admin && mode === 'api' && (
            <Button
              aria-pressed={tab === 'policy'}
              className={tab === 'policy' ? 'active' : ''}
              onClick={() => setTab('policy')}
            >
              <ShieldCheck size={15} />
              Connect policy
            </Button>
          )}
        </div>
        {admin && (
          <div className="people-toolbar-actions">
            {canImport && (
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                onClick={() => setImportCompany(data.company.id)}
              >
                <FileUp size={15} />
                Bulk import
              </Button>
            )}
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => setInviting(true)}
            >
              <Mail size={15} />
              Invite by email
            </Button>
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => openPeople('presets')}
            >
              <ListChecks size={15} />
              Onboarding presets
            </Button>
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => openPeople('reviews')}
            >
              <ShieldCheck size={15} />
              Review access
            </Button>
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              onClick={() =>
                tab === 'departments' ? setEditing({ kind: 'department' }) : openPeople('onboard')
              }
            >
              <Plus size={15} />
              {tab === 'departments' ? 'Add department' : 'Add person'}
            </Button>
          </div>
        )}
      </div>
      {canViewInvitations &&
        invitationRead.error &&
        (tab === 'people' || tab === 'departments' || tab === 'hierarchy') && (
          <p role="alert" className="notice">
            Invited employees could not be loaded.{' '}
            <Button onClick={() => void invitationRead.retry()}>Retry</Button>
          </p>
        )}
      {tab === 'people' && (
        <>
          <div className="filters-panel">
            <div className="filters-main">
              <div className="search-input">
                <Search size={16} />
                <Input
                  aria-label="Search people"
                  placeholder="Search name, email or employee ID…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <WorkspaceSelect
                aria-label="People department"
                value={department}
                onValueChange={(selectedValue) => setDepartment(selectedValue)}
              >
                <SelectOption value="">All departments</SelectOption>
                {data.departments.map((d) => (
                  <SelectOption key={d.id} value={d.id}>
                    {d.name}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
              <WorkspaceSelect
                aria-label="Membership status"
                value={active}
                onValueChange={(selectedValue) => setActive(selectedValue)}
              >
                <SelectOption value="all">All people</SelectOption>
                <SelectOption value="active">Active members</SelectOption>
                <SelectOption value="inactive">Inactive members</SelectOption>
                {canViewInvitations && (
                  <SelectOption value="invited">Invited employees</SelectOption>
                )}
              </WorkspaceSelect>
            </div>
          </div>
          <Card as="section" className="panel">
            <div className="table-scroll">
              <Table
                className="data-table people-table"
                paginationKey={JSON.stringify([
                  data.company.id, data.readBasis, search, department, active,
                ])}
              >
                <TableHeader>
                  <TableRow>
                    <TableHead>Person</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Reports to</TableHead>
                    <TableHead>Weekly capacity</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {people.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <Button className="person-details-button" onClick={() => setSelected(p)}>
                          <Avatar person={p} size="md" />
                          <div>
                            <strong>{p.name}</strong>
                            <span>{p.title || p.email}</span>
                            <span className="person-employee-id">
                              Employee ID: {p.employeeId || 'Not assigned'}
                            </span>
                          </div>
                        </Button>
                      </TableCell>
                      <TableCell>{departmentName(data, p.departmentId)}</TableCell>
                      <TableCell>
                        <Badge
                          className={`pill ${['founder', 'ceo', 'admin'].includes(p.role) ? 'pill-orange' : 'pill-slate'}`}
                        >
                          {roleNames[p.role]}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge className={`pill ${p.active ? 'pill-green' : 'pill-slate'}`}>
                          {p.active ? 'Active' : 'Inactive'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {reportingManagerName(p.departmentId, p.employeeId, p.role, p.managerId) ||
                          '—'}
                      </TableCell>
                      <TableCell>{p.capacityHours}h / week</TableCell>
                      <TableCell>
                        {admin ? (
                          <Button
                            className="icon-button"
                            aria-label={`Edit ${p.name}`}
                            onClick={() => setEditing({ kind: 'person', item: p })}
                          >
                            <Pencil size={15} />
                          </Button>
                        ) : (
                          <Button
                            className="icon-button"
                            aria-label={`View ${p.name}`}
                            onClick={() => setSelected(p)}
                          >
                            <ArrowRight size={15} />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {invitedPeople.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell>
                        <div className="person-details-button">
                          <Avatar name={i.employeeName || i.email} size="md" />
                          <div>
                            <strong>{i.employeeName || i.email}</strong>
                            {i.title && <span>{i.title}</span>}
                            {i.employeeName && <span>{i.email}</span>}
                            <span className="person-employee-id">
                              Employee ID: {i.employeeId || 'Not assigned'}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>{departmentName(data, i.departmentId)}</TableCell>
                      <TableCell>
                        <Badge className="pill pill-slate">
                          {pendingHeads.get(i.departmentId)?.id === i.id
                            ? 'Department head (planned)'
                            : (inviteRoleNames[i.role] ?? i.role)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge className="pill pill-orange">
                          {i.status === 'expired' ? 'Invitation expired' : 'Invited'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {reportingManagerName(i.departmentId, i.employeeId, i.role) || '—'}
                      </TableCell>
                      <TableCell>{i.capacityHours}h / week</TableCell>
                      <TableCell>
                        <Button
                          className="icon-button"
                          aria-label={`Manage invitation for ${i.employeeName || i.email}`}
                          onClick={() => setInviting(true)}
                        >
                          <ArrowRight size={15} />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {people.length === 0 && invitedPeople.length === 0 && !invitationRead.loading && (
              <EmptyState
                title="No people match this view"
                description="Change your search or department filter."
              />
            )}
          </Card>
        </>
      )}
      {tab === 'departments' && (
        <div className="department-grid">
          {data.departments.map((d) => {
            const members = data.people.filter((p) => p.departmentId === d.id);
            const invited = invitations.filter((i) => i.departmentId === d.id);
            const pendingHead = pendingHeads.get(d.id);
            const tasks = data.tasks.filter((t) => t.departmentId === d.id && isOpen(t));
            return (
              <Card as="section" className="panel department-card" key={d.id}>
                <div className="department-card-top">
                  <span
                    className="department-large-icon"
                    style={{ color: d.color, background: `${d.color}15` }}
                  >
                    <Building2 size={24} />
                  </span>
                  {admin && (
                    <Button
                      className="icon-button"
                      aria-label={`Edit ${d.name}`}
                      onClick={() => setEditing({ kind: 'department', item: d })}
                    >
                      <Pencil size={15} />
                    </Button>
                  )}
                </div>
                <h2>{d.name}</h2>
                <p>{d.description || 'A focused team with shared ownership and goals.'}</p>
                <div className="department-head">
                  <span className="muted">Department head</span>
                  <div>
                    {pendingHead ? (
                      <>
                        <Avatar name={pendingHead.employeeName || pendingHead.email} size="xs" />
                        <strong>
                          {pendingHead.employeeName || pendingHead.email} (
                          {pendingHead.status === 'expired' ? 'invitation expired' : 'invited'})
                        </strong>
                      </>
                    ) : (
                      <>
                        <Avatar person={data.people.find((p) => p.id === d.headId)} size="xs" />
                        <strong>{d.headId ? personName(data, d.headId) : 'Not assigned'}</strong>
                      </>
                    )}
                  </div>
                </div>
                <div className="department-card-stats">
                  <Button
                    onClick={() => {
                      setTab('people');
                      setDepartment(d.id);
                      setActive('all');
                      setSearch('');
                    }}
                  >
                    <b>{members.length + invited.length}</b>
                    <span>
                      People
                      <ArrowRight size={13} />
                    </span>
                  </Button>
                  <Button
                    onClick={() => onNavigate('tasks', { departmentId: d.id, status: 'open' })}
                  >
                    <b>{tasks.length}</b>
                    <span>
                      Open tasks
                      <ArrowRight size={13} />
                    </span>
                  </Button>
                </div>
                {(members.length > 0 || invited.length > 0) && (
                  <div className="department-roster">
                    <h3>Team members ({members.length + invited.length})</h3>
                    <ul>
                      {members.map((p) => (
                        <li key={p.id}>
                          <span>
                            {p.name}
                            {p.employeeId && <small>{p.employeeId}</small>}
                          </span>
                          <small>{p.active ? 'Active' : 'Inactive'}</small>
                        </li>
                      ))}
                      {invited.map((i) => (
                        <li key={i.id}>
                          <span>
                            {i.employeeName || i.email}
                            {i.employeeId && <small>{i.employeeId}</small>}
                          </span>
                          <small>{i.status === 'expired' ? 'Invitation expired' : 'Invited'}</small>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            );
          })}
          {data.departments.length === 0 && (
            <EmptyState
              title="Create your first department"
              description="Group your people and work into clear areas of ownership."
            />
          )}
        </div>
      )}
      {tab === 'policy' && admin && mode === 'api' && <ConnectPolicyPanel data={data} />}
      {tab === 'hierarchy' && (
        <div className="hierarchy">
          <div className="hierarchy-company">
            <Building2 size={22} />
            <div>
              <strong>{data.company.name}</strong>
              <span>
                {data.departments.length} departments · {data.people.length + invitations.length}{' '}
                people
              </span>
            </div>
          </div>
          <div className="leadership-strip">
            {leadership.map((p) => (
              <Button key={p.id} onClick={() => setSelected(p)}>
                <Avatar person={p} />
                <div>
                  <strong>{p.name}</strong>
                  <span>{roleNames[p.role]}</span>
                  <span>Employee ID: {p.employeeId || 'Not assigned'}</span>
                  {p.managerId && <span>Reports to {personName(data, p.managerId)}</span>}
                </div>
              </Button>
            ))}
          </div>
          <div className="hierarchy-departments">
            {hierarchyDepartments.map((d) => {
              const pendingHead = pendingHeads.get(d.id);
              const head =
                !pendingHead && d.headId ? data.people.find((p) => p.id === d.headId) : undefined;
              const members = d.members.filter((p) => p.id !== head?.id);
              const invited = d.invited.filter((i) => i.id !== pendingHead?.id);
              return (
                <Card as="section" className="panel hierarchy-department" key={d.id}>
                  <header style={{ borderTopColor: d.color }}>
                    <Building2 size={17} />
                    <h3>{d.name}</h3>
                    <span>{d.members.length + d.invited.length}</span>
                  </header>
                  {d.id && (
                    <div className="hierarchy-head">
                      <span>DEPARTMENT HEAD</span>
                      {pendingHead ? (
                        <Button
                          onClick={() => setInviting(true)}
                          aria-label={`Manage invitation for ${pendingHead.employeeName || pendingHead.email}`}
                        >
                          <Avatar name={pendingHead.employeeName || pendingHead.email} />
                          <div className="hierarchy-head-details">
                            <strong>{pendingHead.employeeName || pendingHead.email}</strong>
                            <small>Employee ID: {pendingHead.employeeId}</small>
                            <small>
                              {pendingHead.status === 'expired' ? 'Invitation expired' : 'Invited'}
                            </small>
                          </div>
                        </Button>
                      ) : head ? (
                        <Button onClick={() => setSelected(head)}>
                          <Avatar person={head} />
                          <div className="hierarchy-head-details">
                            <strong>{head.name}</strong>
                            <small>Employee ID: {head.employeeId || 'Not assigned'}</small>
                            <small>{head.active ? 'Active' : 'Inactive'}</small>
                            <small>
                              {head.managerId
                                ? `Reports to ${personName(data, head.managerId)}`
                                : 'Reporting manager not assigned'}
                            </small>
                          </div>
                        </Button>
                      ) : (
                        <p>Not assigned</p>
                      )}
                    </div>
                  )}
                  <div className="hierarchy-members">
                    {members.map((p) => (
                      <Button key={p.id} onClick={() => setSelected(p)}>
                        <Avatar person={p} size="xs" />
                        <div>
                          <strong>{p.name}</strong>
                          <span>
                            {p.title || roleNames[p.role]} · {p.active ? 'Active' : 'Inactive'}
                          </span>
                          <small>Employee ID: {p.employeeId || 'Not assigned'}</small>
                          <small>
                            {reportingManagerName(p.departmentId, p.employeeId, p.role, p.managerId)
                              ? `Reports to ${reportingManagerName(p.departmentId, p.employeeId, p.role, p.managerId)}`
                              : 'Reporting manager not assigned'}
                          </small>
                        </div>
                      </Button>
                    ))}
                    {invited.map((i) => (
                      <Button
                        key={i.id}
                        onClick={() => setInviting(true)}
                        aria-label={`Manage invitation for ${i.employeeName || i.email}`}
                      >
                        <Avatar name={i.employeeName || i.email} size="xs" />
                        <div>
                          <strong>{i.employeeName || i.email}</strong>
                          <span>
                            {i.title || inviteRoleNames[i.role] || i.role} ·{' '}
                            {i.status === 'expired' ? 'Invitation expired' : 'Invited'}
                          </span>
                          <small>Employee ID: {i.employeeId || 'Not assigned'}</small>
                          <small>
                            {reportingManagerName(i.departmentId, i.employeeId, i.role)
                              ? `Reports to ${reportingManagerName(i.departmentId, i.employeeId, i.role)}`
                              : 'Reporting manager not assigned'}
                          </small>
                        </div>
                      </Button>
                    ))}
                    {members.length === 0 && invited.length === 0 && !head && !pendingHead && (
                      <p className="muted small">No members assigned.</p>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}
      {canImport && importCompany === data.company.id && (
        <PeopleBulkImport
          key={importCompany}
          onClose={() => {
            setImportCompany('');
            void invitationRead.retry();
          }}
        />
      )}
      {inviting && (
        <Modal
          open
          wide
          onClose={() => {
            setInviting(false);
            if (canViewInvitations) void invitationRead.retry();
          }}
          title="Invite by email"
          description="Send an invitation; the person joins only after accepting it."
        >
          <InvitePeoplePanel />
        </Modal>
      )}
      {selected && (
        <Modal
          open
          onClose={() => setSelected(null)}
          title={selected.name}
          description={selected.title || roleNames[selected.role]}
        >
          <div className="entity-form person-profile">
            <div className="person-profile-top">
              <Avatar person={selected} size="lg" />
              <div>
                <Badge className="pill pill-slate">{roleNames[selected.role]}</Badge>
                <p>
                  <Mail size={14} />
                  {selected.email}
                </p>
              </div>
            </div>
            <dl className="profile-facts">
              <div>
                <dt>Employee ID</dt>
                <dd>{selected.employeeId || 'Not assigned'}</dd>
              </div>
              <div>
                <dt>Department</dt>
                <dd>{departmentName(data, selected.departmentId)}</dd>
              </div>
              <div>
                <dt>Reports to</dt>
                <dd>
                  {reportingManagerName(
                    selected.departmentId,
                    selected.employeeId,
                    selected.role,
                    selected.managerId,
                  ) || 'No manager assigned'}
                </dd>
              </div>
              <div>
                <dt>Planning capacity</dt>
                <dd>{selected.capacityHours}h / week</dd>
              </div>
              <div>
                <dt>Direct reports</dt>
                <dd>{data.people.filter((p) => p.active && p.managerId === selected.id).length}</dd>
              </div>
              <div>
                <dt>Membership</dt>
                <dd>{selected.active ? 'Active' : 'Inactive'}</dd>
              </div>
            </dl>
            {admin && (
              <div className="people-profile-access">
                {mode === 'api' &&
                  selected.active &&
                  grantableRoles(data.me.role).includes(selected.role) && (
                    <PersonPasswordReset
                      key={`${data.company.id}:${selected.id}`}
                      person={selected}
                      companyId={data.company.id}
                      disabled={authorizing}
                    />
                  )}
                <div className="people-profile-departure">
                  <div>
                    <strong>Company departure</strong>
                    <span>Transfer live responsibilities before this person leaves.</span>
                  </div>
                  <Button
                    className="button button-secondary button-small"
                    onClick={() => {
                      openPeople('departure', selected.id, (id) =>
                        onNavigate('projects', { projectId: id }),
                      );
                      setSelected(null);
                    }}
                  >
                    Review company departure
                  </Button>
                </div>
                <DirectCompanyRevocation userId={selected.id} />
              </div>
            )}
            <div className="form-actions">
              {admin && (
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  onClick={() => {
                    setEditing({ kind: 'person', item: selected });
                    setSelected(null);
                  }}
                >
                  <Pencil size={15} />
                  Edit person
                </Button>
              )}
              <Button
                variant="default"
                size="workspace"
                className="button button-primary"
                onClick={() => {
                  onNavigate('tasks', { ownerId: selected.id });
                  setSelected(null);
                }}
              >
                View assigned work
                <ArrowRight size={15} />
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {editing && (
        <EntityForm
          kind={editing.kind}
          item={editing.item}
          pendingHeadInvitations={
            editing.kind === 'department' && editing.item && invitationRead.ready
              ? invitations.filter((i) => i.departmentId === editing.item?.id)
              : undefined
          }
          onClose={() => {
            setEditing(null);
            if (canViewInvitations) void invitationRead.retry();
          }}
        />
      )}
    </div>
  );
}
