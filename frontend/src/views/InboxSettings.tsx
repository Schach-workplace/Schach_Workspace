import { FieldGroup } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { lazy, Suspense, type FormEvent, useEffect, useState } from 'react';
import { fiscalMonthLabel } from '../../../shared/companySettings';
import AttentionPreferences from '../components/AttentionPreferences';
import AccountEmailSettings from '../components/AccountEmailSettings';
import AttentionInbox from '../components/AttentionInbox';
import ChatMentions from '../components/ChatMentions';
import AuthenticatorSettings from '../components/AuthenticatorSettings';
import AutomationAdmin from '../components/AutomationAdmin';
import DeleteAccount from '../components/DeleteAccount';
import MyStorage from '../components/MyStorage';
import ReportedContent from '../components/ReportedContent';
import { hasCalendarReturn } from '../calendarReturn';
import ExternalChannelsAdmin from '../components/ExternalChannelsAdmin';
import { CompanyLogoControls, CompanyMark } from '../components/CompanyLogo';
import { BrowserNotifications } from '../communication/NotificationCenter';
import { NoticeRecordings } from '../communication/CallRecordings';
import { RECORDING_EXPIRING_KIND } from '../../../shared/communication/callRecording';
import { MINUTES_READY_KIND } from '../../../shared/communication/meetingMinutes';
import {
  Bell,
  Building2,
  Check,
  CheckCheck,
  ChevronRight,
  Clock3,
  KeyRound,
  LockKeyhole,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { useWorkspace } from '../store';
import EntityForm from '../components/EntityForm';
import PasswordField from '../components/PasswordField';
import { newPasswordProblem, passwordRequirement } from '../../../shared/auth/password';
import {
  Avatar,
  canAdmin,
  dateLabel,
  EmptyState,
  ErrorMessage,
  Modal,
  relativeTime,
  SaveButton,
} from '../components/UI';
import { roleNames } from './Organization';
import { request } from '../data/api';
import type { Notification } from '../types';
import {
  notificationHistoryPath, unreadNotificationCount, type NotificationFilter,
  type NotificationPage,
} from '../../../shared/notificationHistory';
import '../styles/shell.css';

// A large part of the website, loaded when somebody opens the update
const MeetingMinutesPage = lazy(async () => {
  const { MeetingReminderDialog, viewerTimeZone } = await import('../communication/MeetingScheduler');
  return {
    default: (props: Omit<Parameters<typeof MeetingReminderDialog>[0], 'zone'>) => (
      <MeetingReminderDialog {...props} zone={viewerTimeZone('UTC')} />
    ),
  };
});
const recordingOf = (n: Notification) => n.kind === RECORDING_EXPIRING_KIND && !!n.conversationId;
const minutesOf = (n: Notification) => n.kind === MINUTES_READY_KIND && !!n.meetingId && !!n.occurrenceId;

export function InboxPage({
  onTask,
  onExpense,
}: {
  onTask: (id: string) => void;
  onExpense: (id: string) => void;
}) {
  const store = useWorkspace();
  const data = store.data!;
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [error, setError] = useState('');
  const [recordings, setRecordings] = useState<Notification | null>(null);
  const [minutes, setMinutes] = useState<Notification | null>(null);
  const [bulkRead, setBulkRead] = useState<'idle' | 'pending' | 'complete'>('idle');
  const [position, setPosition] = useState<{ snapshot: string; trail: string[] }>();
  const [revision, setRevision] = useState(0);
  const supportsHistory = store.mode === 'api' && typeof data.notificationUnread === 'number';
  const trail = position?.trail ?? [];
  const historyPath = notificationHistoryPath(filter, position && {
    snapshot: position.snapshot,
    cursor: trail.at(-1) ?? '',
  });
  const historyKey = JSON.stringify([
    data.company.id, data.me.id, data.readBasis, historyPath, revision,
    data.notificationTotal, data.notificationUnread,
  ]);
  const [history, setHistory] = useState<{
    key: string; page?: NotificationPage<Notification>; error?: string;
  }>();
  useEffect(() => {
    if (!supportsHistory) return;
    const controller = new AbortController();
    const { signal } = controller;
    void request<NotificationPage<Notification>>(
      `/companies/${encodeURIComponent(data.company.id)}${historyPath}`, { signal },
    ).then(
      (page) => {
        if (!signal.aborted) setHistory({ key: historyKey, page });
      },
      (problem) => {
        if (!signal.aborted) setHistory({ key: historyKey, error: problem.message });
      },
    );
    return () => controller.abort();
  }, [data.company.id, historyKey, historyPath, supportsHistory]);
  const loaded = history?.key === historyKey ? history : undefined;
  const snapshot = loaded?.page?.snapshot;
  const nextCursor = loaded?.page?.nextCursor;
  const unread = unreadNotificationCount(data);
  const shown = supportsHistory
    ? loaded?.page?.items ?? []
    : data.notifications.filter((n) => filter !== 'unread' || !n.read)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const chooseFilter = (value: NotificationFilter) => {
    setPosition(undefined);
    setFilter(value);
  };
  async function read(ids: string[]) {
    const all = ids.length === 0;
    if (all && supportsHistory && !snapshot) return;
    setBulkRead(all ? 'pending' : 'idle');
    setError('');
    try {
      await store.mutate('/notifications/read', { ids, ...(all && snapshot ? { through: snapshot } : {}) });
      if (all) setPosition(undefined);
      if (supportsHistory) setRevision((n) => n + 1);
      if (all) setBulkRead('complete');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update notifications.');
      if (all) setBulkRead('idle');
    }
  }
  return (
    <div className="page-content inbox-page">
      {store.mode === 'api' && store.session?.user.id && (
        <Card as="section" className="panel inbox-browser-notifications">
          <BrowserNotifications key={store.session.user.id} userId={store.session.user.id} />
        </Card>
      )}
      <AttentionInbox
        key={`attention:${store.companyId}:${store.session?.user.id}`}
        onTask={onTask}
        onExpense={onExpense}
      />
      {store.mode === 'api' && store.companyId && (
        <ChatMentions
          key={`mentions:${store.companyId}:${store.session?.user.id}`}
          company={store.companyId}
        />
      )}
      <div className="task-toolbar">
        <div className="segmented" role="group" aria-label="Update filter">
          <Button
            aria-pressed={filter === 'all'}
            className={filter === 'all' ? 'active' : ''}
            onClick={() => chooseFilter('all')}
          >
            All updates<span className="count-badge">{data.notificationTotal ?? data.notifications.length}</span>
          </Button>
          <Button
            aria-pressed={filter === 'unread'}
            className={filter === 'unread' ? 'active' : ''}
            onClick={() => chooseFilter('unread')}
          >
            Unread<span className="count-badge">{unread}</span>
          </Button>
        </div>
        <Button
          variant="secondary"
          size="workspace"
          className="button button-secondary"
          disabled={!unread || store.saving || bulkRead === 'pending' || (supportsHistory && !snapshot)}
          onClick={() => void read([])}
        >
          <CheckCheck size={15} />
          {bulkRead === 'pending' ? 'Marking all as read…' : 'Mark all read'}
        </Button>
      </div>
      <p className="inbox-read-status" role="status">
        {bulkRead === 'complete'
          ? supportsHistory ? 'Updates in the opened list were marked as read.' : !unread ? 'All updates marked as read.' : ''
          : ''}
      </p>
      <ErrorMessage error={error || loaded?.error || ''} />
      {supportsHistory && !loaded && <p role="status">Loading updates…</p>}
      {!!loaded?.error && <Button onClick={() => { setPosition(undefined); setRevision((n) => n + 1); }}>Retry updates</Button>}
      <Card className="panel notifications-list">
        {shown.map((n) => {
          const Icon = n.kind.includes('comment')
            ? MessageSquare
            : n.kind.includes('review')
              ? ShieldCheck
              : n.kind.includes('deadline') || n.kind.includes('overdue')
                ? Clock3
                : Bell;
          const bodyId = `notification-body-${n.id}`;
          const openLabel = n.expenseId
            ? `Open expense: ${n.title}`
            : n.taskId
              ? `Open task: ${n.title}`
              : recordingOf(n)
                ? `Open recordings: ${n.body}`
                : minutesOf(n)
                ? `Open minutes: ${n.body}`
                : `Mark ${n.title} as read`;
          return (
            <article className={`notification ${n.read ? 'read' : 'unread'}`} key={n.id}>
              <span
                className={`notification-icon notification-${n.kind.includes('review') ? 'purple' : n.kind.includes('overdue') ? 'red' : 'orange'}`}
              >
                <Icon size={19} />
              </span>
              <div className="notification-content">
                <div className="notification-title">
                  <strong>{n.title}</strong>
                  {!n.read && <span className="unread-dot" aria-label="Unread" />}
                </div>
                <p id={bodyId}>{n.body}</p>
                <div className="notification-actions">
                  <time>{relativeTime(n.createdAt)}</time>
                </div>
              </div>
              {(n.expenseId || n.taskId || recordingOf(n) || minutesOf(n) || !n.read) && (
                <Button
                  type="button"
                  className="notification-open"
                  aria-label={openLabel}
                  aria-describedby={bodyId}
                  onClick={() => {
                    if (!n.read) void read([n.id]);
                    if (n.expenseId) onExpense(n.expenseId);
                    else if (recordingOf(n)) setRecordings(n);
                    else if (minutesOf(n)) setMinutes(n);
                    else if (n.taskId) {
                      if (data.tasks.some((t) => t.id === n.taskId)) onTask(n.taskId);
                      else
                        store.notify(
                          'This task is no longer available in your current access scope.',
                        );
                    }
                  }}
                />
              )}
              {!n.read && (n.expenseId || n.taskId || recordingOf(n) || minutesOf(n)) && (
                <Button
                  type="button"
                  className="icon-button notification-mark-read"
                  disabled={store.saving}
                  aria-label={`Mark ${n.title} as read`}
                  onClick={() => void read([n.id])}
                >
                  <Check size={16} />
                </Button>
              )}
            </article>
          );
        })}
        {shown.length === 0 && (!supportsHistory || !!loaded?.page) && (
          <EmptyState
            icon={<Bell size={29} />}
            title={filter === 'unread' ? "You're all caught up" : 'A quieter way to stay connected'}
            description={
              filter === 'unread'
                ? 'Your unread updates have been handled. New assignments, comments and review requests will appear here.'
                : 'Assignments, comments, reviews and deadline reminders arrive in this inbox.'
            }
          />
        )}
      </Card>
      {snapshot && (trail.length > 0 || nextCursor) && (
        <div className="task-toolbar">
          {trail.length > 0 && <Button variant="secondary" disabled={store.saving} onClick={() =>
            setPosition({ snapshot, trail: trail.slice(0, -1) })}>Newer updates</Button>}
          {!!nextCursor && <Button variant="secondary" disabled={store.saving} onClick={() =>
            setPosition({ snapshot, trail: [...trail, nextCursor] })}>Older updates</Button>}
        </div>
      )}
      {/* The page of the meeting has the button "See minutes" */}
      {minutes?.meetingId && minutes.occurrenceId && (
        <Suspense fallback={<p role="status">Opening the meeting…</p>}>
        <MeetingMinutesPage
          key={minutes.id}
          company={data.company.id}
          userId={data.me.id}
          meetingId={minutes.meetingId}
          occurrenceId={minutes.occurrenceId}
          names={(id) => data.people.find((person) => person.id === id)?.name ?? 'Member'}
          onClose={() => setMinutes(null)}
        />
        </Suspense>
      )}
      {recordings?.conversationId && (
        <NoticeRecordings
          company={data.company.id}
          conversationId={recordings.conversationId}
          occurrenceId={recordings.occurrenceId}
          onClose={() => setRecordings(null)}
        />
      )}
    </div>
  );
}

export function SettingsPage() {
  const store = useWorkspace();
  const data = store.data!;
  const [tab, setTab] = useState(() => (hasCalendarReturn() ? 'workflow' : 'company'));
  const [editing, setEditing] = useState<'current' | 'new' | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [error, setError] = useState('');
  async function password(event: FormEvent) {
    event.preventDefault();
    const problem = newPasswordProblem(newPassword);
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    if (newPassword !== repeatPassword) {
      setError('Your new passwords do not match.');
      return;
    }
    try {
      await store.mutate('/auth/password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setRepeatPassword('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to change password.');
    }
  }
  return (
    <div className="page-content settings-page">
      <div className="settings-tabs" role="group" aria-label="Settings sections">
        <Button
          aria-pressed={tab === 'company'}
          className={tab === 'company' ? 'active' : ''}
          onClick={() => setTab('company')}
        >
          <Building2 size={16} />
          Company
        </Button>
        <Button
          aria-pressed={tab === 'account'}
          className={tab === 'account' ? 'active' : ''}
          onClick={() => setTab('account')}
        >
          <KeyRound size={16} />
          My account
        </Button>
        <Button
          aria-pressed={tab === 'workflow'}
          className={tab === 'workflow' ? 'active' : ''}
          onClick={() => setTab('workflow')}
        >
          <Zap size={16} />
          Workflow
        </Button>
      </div>
      <ErrorMessage error={error} />
      {tab === 'company' && (
        <>
          <Card as="section" className="panel settings-section">
            <div className="section-header">
              <div>
                <h2>Company details</h2>
                <p>Your current workspace identity, calendar and financial settings.</p>
              </div>
              {canAdmin(data) && (
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  onClick={() => setEditing('current')}
                >
                  <Pencil size={14} />
                  Edit details
                </Button>
              )}
            </div>
            <div className="company-settings-brand">
              <CompanyMark company={data.company} style={{ background: data.company.color }}>
                <Building2 size={29} />
              </CompanyMark>
              <div>
                <h2>{data.company.name}</h2>
                <p>{data.company.industry || 'Company workspace'}</p>
              </div>
            </div>
            {canAdmin(data) && store.mode === 'api' && (
              <CompanyLogoControls key={data.company.id} company={data.company} />
            )}
            <dl className="settings-facts">
              <div>
                <dt>Company identifier</dt>
                <dd>{data.company.slug}</dd>
              </div>
              <div>
                <dt>Timezone</dt>
                <dd>{data.company.timezone}</dd>
              </div>
              <div>
                <dt>Currency</dt>
                <dd>{data.company.currency}</dd>
              </div>
              <div>
                <dt>Financial year starts</dt>
                <dd>{fiscalMonthLabel(data.company.fiscalYearStartMonth)}</dd>
              </div>
              <div>
                <dt>Your role</dt>
                <dd>
                  <Badge className="pill pill-orange">{roleNames[data.me.role]}</Badge>
                </dd>
              </div>
              <div>
                <dt>Active members</dt>
                <dd>{data.people.filter((p) => p.active).length}</dd>
              </div>
            </dl>
          </Card>
          <Card as="section" className="panel settings-section">
            <div className="section-header">
              <div>
                <h2>Your companies</h2>
                <p>Membership and permissions are separate in every company.</p>
              </div>
              {store.session?.user.isPlatformAdmin && (
                <Button
                  variant="default"
                  size="workspace"
                  className="button button-primary"
                  onClick={() => setEditing('new')}
                >
                  <Plus size={15} />
                  Add company
                </Button>
              )}
            </div>
            <div className="settings-companies">
              {store.session?.companies.map((c) => (
                <Button
                  key={c.id}
                  className={c.id === data.company.id ? 'current' : ''}
                  onClick={() => {
                    if (c.id !== data.company.id)
                      store
                        .switchCompany(c.id)
                        .catch((e) =>
                          setError(e instanceof Error ? e.message : 'Unable to switch company.'),
                        );
                  }}
                >
                  <CompanyMark
                    company={c}
                    className="company-initial"
                    style={{ background: `${c.color}18`, color: c.color }}
                  >
                    {c.name.slice(0, 1)}
                  </CompanyMark>
                  <div>
                    <strong>{c.name}</strong>
                    <span>{c.industry || c.slug}</span>
                  </div>
                  {c.id === data.company.id ? (
                    <Badge className="pill pill-green">Current</Badge>
                  ) : (
                    <ChevronRight size={17} />
                  )}
                </Button>
              ))}
            </div>
          </Card>
          <Card as="section" className="panel settings-section">
            <div className="section-header">
              <div>
                <h2>Clear access boundaries</h2>
                <p>Who can see and manage work in this workspace.</p>
              </div>
              <ShieldCheck size={19} />
            </div>
            <div className="permissions-explainer">
              <div>
                <strong>Founder, CEO & company admin</strong>
                <p>Company work, organisation settings, membership and review decisions.</p>
              </div>
              <div>
                <strong>Finance</strong>
                <p>
                  Company budgets, categories, independent expense decisions and payment records.
                  Work access follows their own task assignments.
                </p>
              </div>
              <div>
                <strong>Department head & manager</strong>
                <p>
                  Heads see department work and budgets and may approve colleagues’ expenses within
                  budget. Managers see reporting-team work and their own expenses.
                </p>
              </div>
              <div>
                <strong>Member & viewer</strong>
                <p>
                  Members work on assigned, created and collaborated tasks. Viewers have read-only
                  company work access, with no finance records.
                </p>
              </div>
            </div>
          </Card>
        </>
      )}
      {tab === 'account' && (
        <>
          <Card as="section" className="panel settings-section">
            <div className="section-header">
              <div>
                <h2>Your profile</h2>
                <p>Your identity is shared; your role belongs to this company.</p>
              </div>
              {store.mode === 'api' && <AccountEmailSettings key={store.session?.user.id} />}
            </div>
            <div className="account-profile">
              <Avatar person={data.me} size="lg" />
              <div>
                <h2>{data.me.name}</h2>
                <p>{store.session?.user.email ?? data.me.email}</p>
                <Badge className="pill pill-slate">{roleNames[data.me.role]}</Badge>
              </div>
            </div>
          </Card>
          <AttentionPreferences key={store.companyId + ':' + store.session?.user.id} />
          <Card as="section" className="panel settings-section">
            <div className="section-header">
              <div>
                <h2>Change password</h2>
                <p>Your other sessions will be signed out.</p>
              </div>
              <LockKeyhole size={19} />
            </div>
            <FieldGroup as="form" className="password-form" onSubmit={password}>
              <PasswordField
                label="Current password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
              <PasswordField
                label="New password"
                hint={passwordRequirement}
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <PasswordField
                label="Repeat new password"
                required
                autoComplete="new-password"
                value={repeatPassword}
                onChange={(e) => setRepeatPassword(e.target.value)}
              />
              <div className="password-actions">
                <SaveButton saving={store.saving}>Update password</SaveButton>
              </div>
            </FieldGroup>
          </Card>
          {store.mode === 'api' && <MyStorage />}
          {store.mode === 'api' && <AuthenticatorSettings />}
          {store.mode === 'api' && <DeleteAccount />}
        </>
      )}
      {tab === 'workflow' && (
        <>
          {store.mode === 'api' && store.companyId && canAdmin(data) && (
            <ReportedContent key={`reported:${store.companyId}`} company={store.companyId} />
          )}
          {store.mode === 'api' && store.companyId && canAdmin(data) && (
            <ExternalChannelsAdmin key={`external:${store.companyId}`} company={store.companyId} />
          )}
          <Card as="section" className="panel settings-section">
            <div className="section-header">
              <div>
                <h2>Recurring work & reminders</h2>
                <p>Keep recurring commitments and deadline reminders up to date.</p>
              </div>
              <Zap size={20} />
            </div>
            <div className="workflow-description">
              <p>
                Tasks can repeat daily, weekly or monthly. Completed recurring work produces the
                next commitment once. Deadline reminders and nudges stay in the recipient's in-app
                inbox.
              </p>
              {canAdmin(data) && (
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  disabled={store.saving}
                  onClick={async () => {
                    setError('');
                    try {
                      const result = await store.mutate('/automations/run', {});
                      store.notify(
                        `Processed recurring work: ${result.created ?? 0} tasks created, ${result.reminders ?? 0} reminders.`,
                      );
                    } catch (e) {
                      setError(
                        e instanceof Error ? e.message : 'Unable to run workflow processing.',
                      );
                    }
                  }}
                >
                  <RefreshCw size={15} />
                  Process now
                </Button>
              )}
            </div>
          </Card>
          {store.mode === 'api' && store.companyId && (
            <AutomationAdmin
              key={`automation:${store.companyId}:${store.session?.user.id}`}
              company={store.companyId}
              admin={canAdmin(data)}
            />
          )}
          {store.mode === 'demo' && (
            <Card as="section" className="panel settings-section demo-settings">
              <div className="section-header">
                <div>
                  <h2>Demo workspace</h2>
                  <p>Fictional companies and people, ready for you to explore.</p>
                </div>
                <Badge className="pill pill-orange">Demo</Badge>
              </div>
              <div className="workflow-description">
                <p>
                  Your demo changes are saved in this browser. Reset to bring back the original
                  sample tasks, people and projects.
                </p>
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  onClick={() => setResetOpen(true)}
                >
                  <RefreshCw size={14} />
                  Reset sample data
                </Button>
              </div>
            </Card>
          )}
        </>
      )}
      {editing && (
        <EntityForm
          kind="company"
          item={editing === 'current' ? data.company : undefined}
          onClose={() => setEditing(null)}
        />
      )}
      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Reset the demo workspace?"
        description="This replaces your browser's demo changes with the original fictional sample data."
      >
        <div className="entity-form">
          <p className="muted">
            Tasks, comments, projects and company changes made in this demo will be reset.
          </p>
          <div className="form-actions">
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => setResetOpen(false)}
            >
              Keep my changes
            </Button>
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              disabled={store.saving}
              onClick={async () => {
                try {
                  await store.resetDemo();
                  setResetOpen(false);
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'Unable to reset demo.');
                }
              }}
            >
              Reset demo
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
