import { FieldGroup } from '@/components/ui/field';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Kbd } from '@/components/ui/kbd';
import IntelligenceLauncher from './components/IntelligenceLauncher';
import { WorkspaceChatLauncher } from './components/ProjectChat';
import PeopleTools from './components/PeopleTools';
import AsyncView from './components/AsyncView';
import {
  DialogHistoryProvider,
  useDialogBack,
  useNavigateWorkspaceHash,
} from './components/DialogHistory';
const Connect = lazy(() => import('./communication/Connect'));
const HelpCenter = lazy(() => import('./pages/HelpCenter'));
import IncomingCallHost from './communication/IncomingCallHost';
import { WorkspaceCallHostProvider } from './communication/WorkspaceCallHost';
import { useNotificationCenter } from './communication/notifications';
import { badgeText } from '../../shared/communication/notifications';
import { lazy, useEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import * as Dialog from '@/components/ui/dialog';
import {
  ArrowRight,
  Bell,
  CircleHelp,
  Building2,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Command,
  Eye,
  EyeOff,
  FolderKanban,
  Gauge,
  LayoutDashboard,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Menu,
  MessageCircle,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Target,
  UsersRound,
  Video,
  Wallet,
  X,
  History,
  ArrowRightLeft,
} from 'lucide-react';
import { useWorkspace } from './store';
import { ApiError } from './data/api';
import { reportQuestionScope } from './data/reportQuestions';
import { ConfirmationProvider, useConfirmation } from './components/ConfirmationDialog';
import { signOutConfirmation } from '../../shared/auth/confirmation';
import { unreadNotificationCount } from '../../shared/notificationHistory';
import {
  inboxIndicator,
  mobileQuickNavigation,
  workspaceHomeView,
} from '../../shared/workspaceNavigation';
import {
  ConfirmPasswordReset,
  isResetPasswordHash,
  RequestPasswordReset,
  usePasswordResetAvailable,
} from './components/PasswordReset';
import {
  InvitationLanding,
  InvitationsBanner,
  isInvitationHash,
  NoCompanyScreen,
} from './components/Invitations';
import './styles/shell.css';
import './styles/branding.css';
import type { TaskFilters, View } from './types';
import { Avatar, cx, ErrorMessage } from './components/UI';
import { CompanyMark } from './components/CompanyLogo';
import InitialPasswordDialog from './components/InitialPasswordDialog';
import TaskDrawer from './components/TaskDrawer';
import Overview from './pages/Overview';
import TasksPage, { emptyFilters } from './pages/Tasks';
import Projects from './pages/Projects';
import { CalendarPage, WorkloadPage } from './pages/CalendarWorkload';
import { GoalsPage, ReportsPage } from './pages/GoalsReports';
import Organization, { roleNames } from './pages/Organization';
import { InboxPage, SettingsPage } from './pages/InboxSettings';
import FinancePage from './pages/Finance';
import WorkRequestsPage from './pages/WorkRequests';
import { MeetingsPage } from './pages/Meetings';

const navigation = [
  { id: 'connect' as View, label: 'Connect', icon: UsersRound, group: 'workspace' },
  { id: 'overview' as View, label: 'Overview', icon: LayoutDashboard, group: 'workspace' },
  { id: 'my-work' as View, label: 'My work', icon: Check, group: 'workspace' },
  { id: 'tasks' as View, label: 'All tasks', icon: ClipboardList, group: 'workspace' },
  { id: 'projects' as View, label: 'Projects', icon: FolderKanban, group: 'workspace' },
  { id: 'requests' as View, label: 'Requests', icon: ArrowRightLeft, group: 'workspace' },
  { id: 'meetings' as View, label: 'Meetings', icon: Video, group: 'workspace' },
  { id: 'calendar' as View, label: 'Calendar', icon: CalendarDays, group: 'workspace' },
  { id: 'workload' as View, label: 'Workload', icon: Gauge, group: 'management' },
  { id: 'goals' as View, label: 'Goals', icon: Target, group: 'management' },
  { id: 'finance' as View, label: 'Finance', icon: Wallet, group: 'management' },
  { id: 'reports' as View, label: 'Reports', icon: ChartNoAxesCombined, group: 'management' },
  { id: 'people' as View, label: 'People', icon: Building2, group: 'management' },
  { id: 'inbox' as View, label: 'Inbox', icon: Bell, group: 'tools' },
  { id: 'settings' as View, label: 'Settings', icon: Settings, group: 'tools' },
  { id: 'help' as View, label: 'Help', icon: CircleHelp, group: 'tools' },
];
const quickIcons = {
  home: LayoutDashboard,
  tasks: ClipboardList,
  projects: FolderKanban,
  connect: MessageCircle,
  more: Menu,
};
const headings: Record<View, { title: string; description: string }> = {
  connect: { title: 'Connect', description: 'Company conversations and accountable work.' },
  overview: {
    title: 'Your business, in focus.',
    description: 'The commitments, decisions and people moving your company forward.',
  },
  'my-work': {
    title: 'My work',
    description: 'Your priorities, commitments and reviews. All in one place.',
  },
  tasks: {
    title: 'All tasks',
    description: 'Clear ownership. Visible progress. Nothing lost in the follow-up.',
  },
  projects: {
    title: 'Projects',
    description: 'Bring people and work together around a shared outcome.',
  },
  requests: {
    title: 'Work requests',
    description: 'Ask another team for work and see when they will deliver it.',
  },
  meetings: {
    title: 'Meetings',
    description: 'Join, plan and look back at your meetings.',
  },
  calendar: {
    title: 'Calendar',
    description: 'See what is coming. Plan the work before the deadline.',
  },
  workload: {
    title: 'Workload',
    description: 'Balance commitments with the capacity to deliver them.',
  },
  goals: {
    title: 'Goals',
    description: "Keep your team's effort connected to measurable results.",
  },
  finance: {
    title: 'Budgets & expenses',
    description: 'Plan department budgets, review spending and keep every decision accountable.',
  },
  reports: {
    title: 'Delivery reports',
    description: 'Understand the commitments kept, changed and still in progress.',
  },
  people: {
    title: 'People & organisation',
    description: 'Know who owns the work, who leads the team and where support is needed.',
  },
  inbox: {
    title: 'Inbox',
    description: 'The updates that need you, without another status meeting.',
  },
  help: {
    title: 'Help center',
    description: 'Where everything is and how to do it, on the website and in the app.',
  },
  settings: {
    title: 'Workspace settings',
    description: 'Manage your company, your account and the way work flows.',
  },
};
// Build-time constant so the demo sign-in is dropped from production bundles.
const DEMO_BUILD = import.meta.env.VITE_DATA_MODE === 'demo';
const SIGN_IN_EMAIL_KEY = 'schach.sign-in.email';
function readSignInEmail() {
  if (DEMO_BUILD) return 'founder@schach.demo';
  try {
    return sessionStorage.getItem(SIGN_IN_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}
function rememberSignInEmail(email: string) {
  if (DEMO_BUILD) return;
  try {
    if (email) sessionStorage.setItem(SIGN_IN_EMAIL_KEY, email);
    else sessionStorage.removeItem(SIGN_IN_EMAIL_KEY);
  } catch {
    // A browser can disable session storage while leaving the form usable.
  }
}
function hashView(): View {
  const value = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  if (value === 'report') return 'reports';
  return navigation.some((n) => n.id === value) ? (value as View) : 'overview';
}

function Login({ onResetExit }: { onResetExit?: () => void } = {}) {
  const store = useWorkspace();
  const [email, setEmail] = useState(readSignInEmail);
  const [password, setPassword] = useState(DEMO_BUILD ? 'SchachDemo!2026' : '');
  const [showPassword, setShowPassword] = useState(false);
  const [verification, setVerification] = useState<'authenticator' | 'recovery' | null>(null);
  const [verificationCode, setVerificationCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [screen, setScreen] = useState<'signin' | 'forgot' | 'reset' | 'invite'>(() =>
    isResetPasswordHash() ? 'reset' : isInvitationHash() ? 'invite' : 'signin',
  );
  const resetAvailable = usePasswordResetAvailable(store.mode === 'api');
  function changeEmail(value: string) {
    setEmail(value);
    rememberSignInEmail(value);
  }
  async function backToSignIn() {
    if (isResetPasswordHash()) {
      if (store.session) {
        try {
          await store.logout();
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Unable to sign out.');
          return;
        }
      }
      history.replaceState(null, '', window.location.pathname);
      onResetExit?.();
    }
    setScreen('signin');
  }
  function changeVerification(method: typeof verification) {
    setVerification(method);
    setVerificationCode('');
    setError('');
    store.clearError();
  }
  const verificationReady =
    verification === 'authenticator' ? /^\d{6}$/.test(verificationCode) : !!verificationCode;
  async function login(event: FormEvent) {
    event.preventDefault();
    if (busy || (verification && !verificationReady)) return;
    setShowPassword(false);
    setBusy(true);
    setError('');
    try {
      await store.login(
        email,
        password,
        verification === 'authenticator' ? verificationCode : '',
        verification === 'recovery' ? verificationCode : '',
      );
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === 'mfa_required' && !verification) {
          changeVerification('authenticator');
          return;
        }
        if (verification && (e.code === 'invalid_credentials' || e.code === 'inactive_account')) {
          changeVerification(null);
          setPassword('');
        } else if (e.code === 'invalid_mfa') {
          setVerificationCode('');
        }
      }
      setError(e instanceof Error ? e.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-page">
      <section className="login-story">
        <div className="login-brand workspace-brand">
          <img src="/workspace-mark.svg" alt="" aria-hidden="true" />
          <span>Workspace</span>
        </div>
        <div className="login-story-content">
          <span className="eyebrow">YOUR TEAM. YOUR WORK. ONE PLACE.</span>
          <h1>
            Every commitment.
            <br />A clear way forward.
          </h1>
          <p>A shared view of your companies, your teams and the work that matters.</p>
          <div className="login-work-card">
            <div className="login-work-top">
              <span className="login-dot" />
              One connected workspace
              <ShieldCheck size={19} />
            </div>
            <div className="login-flow">
              <span>
                <Building2 size={20} />
                Your company
              </span>
              <ChevronRight size={16} />
              <span>
                <UsersRound size={20} />
                Your people
              </span>
              <ChevronRight size={16} />
              <span>
                <Target size={20} />
                Your goals
              </span>
            </div>
            <div className="login-work-footer">
              <span>
                <Check size={14} />
                Clear ownership
              </span>
              <span>
                <Check size={14} />
                Visible progress
              </span>
              <span>
                <Check size={14} />
                Shared accountability
              </span>
            </div>
          </div>
        </div>
        <div className="login-footer">
          WORKSPACE<span>Clarity creates momentum.</span>
        </div>
      </section>
      <section className="login-form-section">
        <div className="login-mobile-brand">
          <img
            className="brand-symbol workspace-mark"
            src="/workspace-mark.svg"
            alt=""
            aria-hidden="true"
          />
          <strong>Workspace</strong>
        </div>
        <div className="login-form-wrap">
          {store.mode === 'demo' && (
            <Badge className="pill pill-orange">Interactive demo · fictional sample data</Badge>
          )}
          {screen === 'invite' ? (
            <InvitationLanding
              onSignIn={(invited) => {
                if (invited) changeEmail(invited);
                setScreen('signin');
              }}
            />
          ) : screen === 'reset' ? (
            <>
              <ErrorMessage error={error} />
              <ConfirmPasswordReset onDone={backToSignIn} />
            </>
          ) : screen === 'forgot' ? (
            <RequestPasswordReset onBack={backToSignIn} />
          ) : verification ? (
            <>
              <h2 className="login-intro-heading">Verify your sign-in</h2>
              <p>
                {verification === 'recovery'
                  ? 'Enter one of your single-use recovery codes.'
                  : 'Enter the six-digit code from your authenticator app.'}
              </p>
              <FieldGroup as="form" onSubmit={login}>
                <ErrorMessage error={error || store.error} />
                <Label className="field">
                  <span className="field-label">
                    {verification === 'recovery' ? 'Recovery code' : 'Authenticator code'}
                  </span>
                  <Input
                    key={verification}
                    autoFocus
                    required
                    disabled={busy}
                    inputMode={verification === 'authenticator' ? 'numeric' : 'text'}
                    autoComplete={verification === 'authenticator' ? 'one-time-code' : 'off'}
                    autoCapitalize="none"
                    spellCheck={false}
                    value={verificationCode}
                    onChange={(e) =>
                      setVerificationCode(
                        verification === 'authenticator'
                          ? e.target.value.replace(/\D/g, '').slice(0, 6)
                          : e.target.value.trim().toLowerCase().slice(0, 32),
                      )
                    }
                  />
                </Label>
                <Button
                  className="button button-primary login-submit login-submit-centered"
                  disabled={busy || store.loading || !verificationReady}
                  type="submit"
                >
                  {busy ? 'Verifying…' : 'Verify and sign in'}
                </Button>
                <Button
                  type="button"
                  className="login-forgot"
                  disabled={busy}
                  onClick={() =>
                    changeVerification(
                      verification === 'authenticator' ? 'recovery' : 'authenticator',
                    )
                  }
                >
                  {verification === 'authenticator'
                    ? 'Use a recovery code'
                    : 'Use an authenticator code'}
                </Button>
                <Button
                  type="button"
                  className="button button-secondary login-back"
                  disabled={busy}
                  onClick={() => {
                    changeVerification(null);
                    setPassword('');
                  }}
                >
                  Back to sign in
                </Button>
              </FieldGroup>
            </>
          ) : (
            <>
              <h2 className="login-intro-heading">Welcome back.</h2>
              <p>Sign in to see the work moving forward.</p>
              <FieldGroup as="form" onSubmit={login}>
                <ErrorMessage error={error || store.error} />
                <Label className="field">
                  <span className="field-label">Email address or employee ID</span>
                  <Input
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={busy}
                    required
                    autoFocus
                    value={email}
                    onChange={(e) => changeEmail(e.target.value)}
                    placeholder="Email or employee ID"
                  />
                </Label>
                <div className="field">
                  <Label className="field-label" htmlFor="sign-in-password">
                    Password
                  </Label>
                  <div className="login-password-control">
                    <Input
                      id="sign-in-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      autoCapitalize="none"
                      spellCheck={false}
                      disabled={busy}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                    />
                    <Button
                      type="button"
                      className="icon-button login-password-toggle"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-controls="sign-in-password"
                      disabled={busy}
                      onClick={() => setShowPassword((visible) => !visible)}
                    >
                      {showPassword ? (
                        <EyeOff size={18} aria-hidden />
                      ) : (
                        <Eye size={18} aria-hidden />
                      )}
                    </Button>
                  </div>
                </div>
                <Button
                  className="button button-primary login-submit login-submit-centered"
                  disabled={busy || store.loading}
                  type="submit"
                >
                  {busy ? (
                    <LoaderCircle size={17} className="spin" />
                  ) : (
                    <>
                      Sign in
                      <ArrowRight size={17} className="login-sign-in-arrow" />
                    </>
                  )}
                </Button>
                {resetAvailable && (
                  <Button
                    type="button"
                    className="login-forgot"
                    disabled={busy}
                    onClick={() => {
                      setShowPassword(false);
                      setScreen('forgot');
                    }}
                  >
                    Forgot password?
                  </Button>
                )}
              </FieldGroup>
              {DEMO_BUILD ? (
                <div className="demo-accounts">
                  <h3>Explore a different perspective</h3>
                  <div>
                    {[
                      { name: 'Founder', email: 'founder@schach.demo' },
                      { name: 'CEO', email: 'ceo@schach.demo' },
                      { name: 'Department head', email: 'head@schach.demo' },
                      { name: 'Team member', email: 'member@schach.demo' },
                    ].map((account) => (
                      <Button
                        className={email === account.email ? 'active' : ''}
                        key={account.email}
                        onClick={() => {
                          setEmail(account.email);
                          setPassword('SchachDemo!2026');
                        }}
                      >
                        {account.name}
                      </Button>
                    ))}
                  </div>
                  <p>
                    Sample password: <code>SchachDemo!2026</code>
                    <br />
                    Demonstration people, tasks and business results are fictional.
                  </p>
                </div>
              ) : (
                <div className="login-account-help">
                  <LockKeyhole size={16} />
                  <p>
                    {resetAvailable
                      ? 'Need an account? Ask your company administrator to add you.'
                      : 'Need an account or password reset? Contact your company administrator.'}
                  </p>
                </div>
              )}
            </>
          )}
          <p className="login-privacy">
            <ShieldCheck size={14} />
            Company access is based on your membership and role.
          </p>
        </div>
      </section>
    </div>
  );
}

export default function App() {
  const { companyId, session, data, mode } = useWorkspace();
  if (session?.passwordChangeRequired) {
    return <InitialPasswordDialog key={session.user.id} userId={session.user.id} />;
  }
  return (
    <DialogHistoryProvider>
      <ConfirmationProvider scope={`${session?.user.id ?? ''}:${companyId}`}>
        <PeopleTools>
          <WorkspaceCallHostProvider
            company={mode === 'api' && data?.company.id === companyId ? companyId : ''}
            userId={session?.user.id ?? ''}
            accessEpoch={data?.me.memberAccessEpoch}
            people={data?.people}
          >
            <WorkspaceApp />
          </WorkspaceCallHostProvider>
        </PeopleTools>
      </ConfirmationProvider>
    </DialogHistoryProvider>
  );
}
function WorkspaceApp() {
  const store = useWorkspace();
  const confirm = useConfirmation();
  const navigateHash = useNavigateWorkspaceHash();
  const { data, session } = store;
  useEffect(() => {
    if (session) rememberSignInEmail('');
  }, [session]);
  const [view, setView] = useState<View>(hashView);
  const [resetRoute, setResetRoute] = useState(() => isResetPasswordHash());
  const connectNotifications = useNotificationCenter(
    store.companyId,
    session?.user.id ?? '',
    store.mode === 'api' && !!session && data?.company.id === store.companyId,
    view !== 'connect',
    data?.me.memberAccessEpoch,
  );
  const connectUnread = connectNotifications.summary?.badge ?? 0;
  const [filters, setFilters] = useState<TaskFilters>(emptyFilters);
  const [taskId, setTaskId] = useState('');
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<{ id: string }>).detail?.id;
      if (id) setTaskId(id);
    };
    window.addEventListener('schach-open-task', open);
    return () => window.removeEventListener('schach-open-task', open);
  }, []);
  const [expenseId, setExpenseId] = useState('');
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<{ id: string }>).detail?.id;
      if (id) setExpenseId(id);
    };
    window.addEventListener('schach-open-expense', open);
    return () => window.removeEventListener('schach-open-expense', open);
  }, []);
  const [initialProject, setInitialProject] = useState('');
  const [projectId, setProjectId] = useState('');
  const [mobileNav, setMobileNav] = useState(false);
  useDialogBack(mobileNav, () => setMobileNav(false));
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [mobileSearch, setMobileSearch] = useState(false);
  const [assistOpen, setAssistOpen] = useState(false);
  const [localError, setLocalError] = useState('');
  const signingOut = useRef(false);
  async function signOut() {
    if (signingOut.current || !(await confirm(signOutConfirmation))) return;
    signingOut.current = true;
    setLocalError('');
    try {
      await store.logout();
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Unable to sign out.');
    } finally {
      signingOut.current = false;
    }
  }
  const searchRef = useRef<HTMLInputElement>(null);
  const previousCompany = useRef('');
  useEffect(() => {
    const handler = () => {
      setView(hashView());
      setResetRoute(isResetPasswordHash());
      setMobileNav(false);
    };
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, []);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setSearch('');
        setSearchFocused(false);
        setMobileSearch(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  useEffect(() => {
    if (!data || previousCompany.current === `${data.company.id}/${data.me.id}`) return;
    const prior = previousCompany.current;
    previousCompany.current = `${data.company.id}/${data.me.id}`;
    setFilters(emptyFilters);
    setTaskId('');
    setExpenseId('');
    setProjectId('');
    if (
      prior ||
      !window.location.hash ||
      (data.me.role === 'member' && hashView() === 'overview')
    ) {
      const next =
        data.me.role === 'finance' ? 'finance' : data.me.role === 'member' ? 'my-work' : 'overview';
      setView(next);
      navigateHash(next);
    }
  }, [data?.company.id, data?.me.id, navigateHash]);
  function navigate(next: View, nextFilters?: Partial<TaskFilters>) {
    setView(next);
    navigateHash(next);
    setMobileNav(false);
    setSearchFocused(false);
    setMobileSearch(false);
    setSearch('');
    if (next === 'tasks' || next === 'my-work') setFilters({ ...emptyFilters, ...nextFilters });
    if (next === 'projects') setProjectId(nextFilters?.projectId ?? '');
    if (next === 'finance') setExpenseId('');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function openTask(id: string, project = '') {
    if (id !== 'new' && !data?.tasks.some((t) => t.id === id)) {
      store.notify('This task is no longer available in the current workspace.');
      return;
    }
    setInitialProject(project);
    setTaskId(id);
    setSearchFocused(false);
    setMobileSearch(false);
  }
  function openExpense(id: string) {
    if (!data?.expenses.some((e) => e.id === id)) {
      store.notify('This expense is no longer available in the current workspace.');
      return;
    }
    navigate('finance');
    setExpenseId(id);
  }
  async function refresh() {
    setLocalError('');
    try {
      await store.refresh();
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Unable to refresh workspace.');
    }
  }
  if (resetRoute) return <Login key="password-reset" onResetExit={() => setResetRoute(false)} />;
  if (!session && (store.loading || store.sessionCheckError))
    return (
      <div className="app-loading">
        <img
          className="brand-symbol workspace-mark"
          src="/workspace-mark.svg"
          alt=""
          aria-hidden="true"
        />
        {store.loading ? (
          <>
            <LoaderCircle className="spin" size={22} />
            <h2>Opening your workspace…</h2>
          </>
        ) : (
          <>
            <h2>Couldn’t verify your session.</h2>
            <ErrorMessage error={store.sessionCheckError ?? ''} />
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              onClick={refresh}
            >
              Try again
            </Button>
          </>
        )}
      </div>
    );
  if (!session) return <Login />;
  if (store.mode === 'api' && session.companies.length === 0)
    return <NoCompanyScreen onSignOut={signOut} signOutError={localError} />;
  if (!data)
    return (
      <div className="app-loading">
        <img
          className="brand-symbol workspace-mark"
          src="/workspace-mark.svg"
          alt=""
          aria-hidden="true"
        />
        {store.loading ? (
          <>
            <LoaderCircle className="spin" size={22} />
            <h2>Connecting the pieces…</h2>
          </>
        ) : (
          <>
            <h2>We couldn't open this workspace.</h2>
            <ErrorMessage error={localError || store.error} />
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              onClick={refresh}
            >
              Try again
            </Button>
            <Button className="text-button" onClick={() => void signOut()}>
              Sign out
            </Button>
          </>
        )}
      </div>
    );
  const unread = unreadNotificationCount(data);
  const inbox = inboxIndicator(unread);
  const role = data.me.role;
  const matches = search.trim()
    ? data.tasks
        .filter((t) => `${t.title} ${t.code}`.toLowerCase().includes(search.toLowerCase()))
        .slice(0, 5)
    : [];
  const navItems = navigation.filter(
    (n) =>
      !(role === 'member' && n.id === 'overview') &&
      !(data.financeScope === 'none' && n.id === 'finance'),
  );
  const sidebarContent = (
    <>
      <div className="sidebar-brand workspace-brand">
        <img src="/workspace-mark.svg" alt="" aria-hidden="true" />
        <span>Workspace</span>
      </div>
      <div className="workspace-switch">
        <Label>
          <CompanyMark
            company={data.company}
            className="workspace-icon"
            style={{ background: data.company.color }}
          >
            {data.company.name.slice(0, 1)}
          </CompanyMark>
          <span className="workspace-select-wrap">
            <span className="workspace-switch-label">COMPANY WORKSPACE</span>
            <WorkspaceSelect
              aria-label="Switch company"
              value={data.company.id}
              disabled={store.loading}
              onOpenChange={(open) => {
                if (open && store.mode === 'api') {
                  void store.refreshSession().catch(() => {
                    setLocalError('Unable to refresh your companies. Open the switcher to retry.');
                  });
                }
              }}
              onValueChange={async (selectedValue) => {
                try {
                  await store.switchCompany(selectedValue);
                } catch (err) {
                  setLocalError(err instanceof Error ? err.message : 'Unable to switch company.');
                }
              }}
            >
              {session.companies.map((c) => (
                <SelectOption key={c.id} value={c.id}>
                  {c.name}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </span>
          <ChevronDown size={13} className="workspace-chevron" />
        </Label>
      </div>
      <nav className="sidebar-nav" aria-label="Main navigation">
        {['workspace', 'management', 'tools'].map((group) => (
          <div className={`nav-group nav-group-${group}`} key={group}>
            {group !== 'tools' && (
              <div className="nav-group-label">
                {group === 'workspace' ? 'WORKSPACE' : 'ORGANISATION'}
              </div>
            )}
            {navItems
              .filter((n) => n.group === group)
              .map((n) => (
                <Button
                  key={n.id}
                  title={n.label}
                  className={cx('nav-item', view === n.id && 'active')}
                  onClick={() => navigate(n.id)}
                  aria-current={view === n.id ? 'page' : undefined}
                  aria-label={n.id === 'connect' && connectUnread > 0 ? `Connect, ${connectUnread} unread notifications` : undefined}
                >
                  <n.icon size={18} />
                  <span>{n.label}</span>
                  {n.id === 'connect' && connectUnread > 0 && <b className="nav-badge nav-connect-badge" aria-hidden="true">{badgeText(connectUnread)}</b>}
                  {n.id === 'inbox' && unread > 0 && <b className="nav-badge">{unread}</b>}
                  {n.id === 'my-work' &&
                    data.tasks.filter(
                      (t) =>
                        t.ownerId === data.me.id && t.status !== 'done' && t.status !== 'cancelled',
                    ).length > 0 && (
                      <b className="nav-count">
                        {
                          data.tasks.filter(
                            (t) =>
                              t.ownerId === data.me.id &&
                              t.status !== 'done' &&
                              t.status !== 'cancelled',
                          ).length
                        }
                      </b>
                    )}
                </Button>
              ))}
            {group === 'tools' && (
              <Button
                type="button"
                className="nav-item mobile-assistance"
                onClick={() => {
                  setMobileNav(false);
                  setAssistOpen(true);
                }}
              >
                <History size={18} aria-hidden="true" />
                <span>Local assistance history</span>
              </Button>
            )}
          </div>
        ))}
      </nav>
      <div className="sidebar-bottom">
        {store.mode === 'demo' && (
          <div className="sidebar-demo">
            <span className="demo-live-dot" />
            <div>
              <strong>Demo workspace</strong>
              <span>Fictional sample data</span>
            </div>
          </div>
        )}
        <div className="sidebar-user">
          <Button className="user-profile-button" onClick={() => navigate('settings')}>
            <Avatar person={data.me} />
            <span>
              <strong>{data.me.name}</strong>
              <small>{roleNames[data.me.role]}</small>
            </span>
          </Button>
          <Button
            className="icon-button signout-button"
            title="Sign out"
            aria-label="Sign out"
            onClick={() => void signOut()}
          >
            <LogOut size={16} />
          </Button>
        </div>
      </div>
    </>
  );
  return (
    <div className={cx('app-shell', collapsed && 'sidebar-collapsed', view === 'connect' && 'app-shell-connect')}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to content
      </a>
      <aside className="sidebar">{sidebarContent}</aside>
      <div className="app-main">
        <header className="topbar">
          <div className="topbar-left">
            <Button
              className="icon-button desktop-collapse"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setCollapsed(!collapsed)}
            >
              <PanelLeftClose size={18} />
            </Button>
            <Button
              type="button"
              className="mobile-menu mobile-workspace"
              aria-label="Open navigation"
              aria-describedby="mobile-workspace-identity"
              aria-haspopup="dialog"
              aria-expanded={mobileNav}
              onClick={() => setMobileNav(true)}
            >
              <CompanyMark company={data.company} className="mobile-workspace-mark">
                {data.company.name.trim().slice(0, 1).toLocaleUpperCase() || 'W'}
              </CompanyMark>
              <span className="mobile-workspace-copy" id="mobile-workspace-identity">
                <strong>{data.company.name}</strong>
                <small>{roleNames[role]}</small>
              </span>
            </Button>
            <div className="breadcrumbs">
              <span>Workspace</span>
              <ChevronRight size={12} />
              <strong>{navigation.find((n) => n.id === view)?.label}</strong>
            </div>
          </div>
          <div className="topbar-actions">
            <Button
              type="button"
              className="icon-button mobile-search-toggle"
              aria-label={mobileSearch ? 'Close search' : 'Open search'}
              aria-expanded={mobileSearch}
              aria-controls="global-search-wrap"
              onClick={() => {
                if (mobileSearch) {
                  setMobileSearch(false);
                  return;
                }
                // Render the field synchronously so focus stays inside the tap gesture
                // and touch keyboards open.
                flushSync(() => setMobileSearch(true));
                searchRef.current?.focus();
              }}
            >
              {mobileSearch ? <X size={18} /> : <Search size={18} />}
            </Button>
            <div
              id="global-search-wrap"
              className={cx('global-search-wrap', mobileSearch && 'search-open')}
            >
              <FieldGroup
                as="form"
                className="global-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  navigate('tasks', { search });
                }}
              >
                <Search size={15} />
                <Input
                  ref={searchRef}
                  aria-label="Search workspace"
                  placeholder="Search tasks…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
                />
                <Kbd>⌘ K</Kbd>
              </FieldGroup>
              {searchFocused && search.trim() && (
                <div className="global-search-results">
                  <span>Tasks in {data.company.name}</span>
                  {matches.map((t) => (
                    <Button
                      key={t.id}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => openTask(t.id)}
                    >
                      <ClipboardList size={16} />
                      <span>
                        <strong>{t.title}</strong>
                        <small>{t.code}</small>
                      </span>
                      <ArrowRight size={14} />
                    </Button>
                  ))}
                  {matches.length === 0 && <p>No matching tasks.</p>}
                  <Button
                    className="all-search-results"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => navigate('tasks', { search })}
                  >
                    Search all task details
                    <ArrowRight size={14} />
                  </Button>
                </div>
              )}
            </div>
            {store.mode === 'demo' && <span className="topbar-demo">DEMO</span>}
            {store.mode === 'api' && (
              <WorkspaceChatLauncher
                key={reportQuestionScope(store)}
                scope={reportQuestionScope(store)}
                data={data}
                currentProjectId={view === 'projects' ? projectId : undefined}
                onDestination={(destination) => {
                  if (!navItems.some((item) => item.id === destination.view)) return;
                  navigate(destination.view, { projectId: destination.projectId });
                  if (destination.view === 'finance' && destination.expenseId)
                    setExpenseId(destination.expenseId);
                  if (destination.view === 'tasks' && destination.create && role !== 'viewer')
                    openTask('new');
                }}
              />
            )}
            <Button
              type="button"
              className="icon-button help-button"
              aria-label="Help for this page"
              data-tooltip="Help for this page"
              onClick={() => navigateHash(view === 'help' ? 'help' : `help?page=${view}`)}
            >
              <CircleHelp size={18} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              className="icon-button assist-button"
              aria-label="Local assistance history"
              aria-haspopup="dialog"
              data-tooltip="Local assistance history"
              onClick={() => setAssistOpen(true)}
            >
              <History size={17} />
            </Button>
            {assistOpen && (
              <IntelligenceLauncher controlledOpen onClose={() => setAssistOpen(false)} />
            )}
            <Button
              className="icon-button refresh-button"
              disabled={store.loading}
              aria-label="Refresh workspace"
              data-tooltip="Refresh workspace"
              onClick={refresh}
            >
              <RefreshCw size={17} className={store.loading ? 'spin' : ''} />
            </Button>
            <Button
              className="icon-button notification-button"
              type="button"
              aria-label={inbox.label}
              aria-current={view === 'inbox' ? 'page' : undefined}
              data-tooltip={unread ? `Inbox · ${unread} unread` : 'Inbox'}
              onClick={() => navigate('inbox')}
            >
              <Bell size={19} aria-hidden="true" />
              {inbox.badge !== undefined && (
                <span className="notification-count" aria-hidden="true">
                  {inbox.badge}
                </span>
              )}
            </Button>
            <Button
              className="topbar-avatar"
              aria-label="My account settings"
              onClick={() => navigate('settings')}
            >
              <Avatar person={data.me} />
            </Button>
          </div>
        </header>
        <main
          id="main-content"
          className={view === 'connect' ? 'main-content main-content-connect' : 'main-content'}
          tabIndex={-1}
        >
          <InvitationsBanner />
          {view === 'connect' ? (
            <h1 className="sr-only">{headings.connect.title}</h1>
          ) : (
            <div className="page-heading">
              <div>
                <span className="page-eyebrow">
                  {view === 'overview'
                    ? `WELCOME BACK, ${data.me.name.split(' ')[0].toUpperCase()}`
                    : data.company.name.toUpperCase()}
                </span>
                <h1>{headings[view].title}</h1>
                <p>{headings[view].description}</p>
              </div>
              {['overview', 'calendar', 'my-work'].includes(view) && role !== 'viewer' && (
                <Button
                  className="button button-primary page-main-action"
                  onClick={() => openTask('new')}
                >
                  <Plus size={16} />
                  Create task
                </Button>
              )}
            </div>
          )}
          {(store.error || localError) && (
            <div className="global-error" role="alert">
              <span>{localError || store.error}</span>
              <Button
                className="icon-button"
                aria-label="Dismiss error"
                onClick={() => {
                  setLocalError('');
                  store.clearError();
                }}
              >
                <X size={16} />
              </Button>
            </div>
          )}
          {view === 'overview' && (
            <Overview
              onExpense={openExpense}
              onTask={openTask}
              onNavigate={navigate}
              onProject={(id) => {
                navigate('projects');
                setProjectId(id);
              }}
            />
          )}
          {(view === 'tasks' || view === 'my-work') && (
            <TasksPage
              key={`${data.company.id}-${view}`}
              filters={filters}
              setFilters={setFilters}
              onTask={openTask}
              mine={view === 'my-work'}
            />
          )}
          {view === 'projects' && (
            <Projects selectedId={projectId} onSelect={setProjectId} onTask={openTask} />
          )}
          {view === 'requests' && (
            <WorkRequestsPage key={`${data.company.id}:${data.readBasis ?? ''}`} onTask={openTask} />
          )}
          {view === 'calendar' && <CalendarPage onTask={openTask} />}
          {view === 'meetings' && <MeetingsPage />}
          {view === 'workload' && <WorkloadPage onTask={openTask} />}
          {view === 'goals' && <GoalsPage onTask={openTask} />}
          {view === 'reports' && <ReportsPage onTask={openTask} />}
          {view === 'connect' && (
            <AsyncView
              label="Connect"
              key={
                store.companyId +
                ':' +
                (store.session?.user.id ?? '') +
                ':' +
                data.me.memberAccessEpoch
              }
            >
              <Connect
                notificationState={connectNotifications}
                onTask={openTask}
                onProject={(id) => {
                  navigate('projects');
                  setProjectId(id);
                }}
                key={store.companyId + ':' + (store.session?.user.id ?? '')}
              />
            </AsyncView>
          )}
          {view === 'people' && <Organization onNavigate={navigate} />}
          {view === 'finance' && (
            <FinancePage key={data.company.id} initialExpenseId={expenseId} onOpenTask={openTask} />
          )}
          {view === 'inbox' && (
            <InboxPage key={`${data.company.id}:${data.me.id}:${data.readBasis ?? ''}`} onTask={openTask} onExpense={openExpense} />
          )}
          {view === 'settings' && <SettingsPage />}
          {view === 'help' && (
            <AsyncView label="Help">
              <HelpCenter pages={navItems} onOpen={navigate} />
            </AsyncView>
          )}
          {view !== 'connect' && (
            <footer className="workspace-footer">
              <span>Workspace</span>
              <span>
                {store.mode === 'demo' ? 'Fictional demo data' : 'Connected workspace'}
                <i />
                {data.company.timezone}
              </span>
            </footer>
          )}
        </main>
      </div>
      <nav className="mobile-bottom-nav" aria-label="Quick navigation">
        {mobileQuickNavigation.map(({ id, label }) => {
          const Icon = quickIcons[id];
          const destination = id === 'home' ? workspaceHomeView(role) : id;
          return (
            <Button
              key={id}
              className={view === destination ? 'active' : ''}
              aria-current={view === destination ? 'page' : undefined}
              aria-expanded={id === 'more' ? mobileNav : undefined}
              aria-label={id === 'connect' && connectUnread > 0 ? `Connect, ${connectUnread} unread notifications` : undefined}
              onClick={() => (destination === 'more' ? setMobileNav(true) : navigate(destination))}
            >
              <Icon size={20} />
              <span>{label}</span>
              {id === 'connect' && connectUnread > 0 && <b className="nav-badge mobile-connect-badge" aria-hidden="true">{badgeText(connectUnread)}</b>}
            </Button>
          );
        })}
      </nav>
      <Dialog.Dialog open={mobileNav} onOpenChange={setMobileNav}>
        <Dialog.DialogPortal>
          <Dialog.DialogOverlay className="dialog-overlay" />
          <Dialog.DialogSurface className="mobile-sidebar">
            <Dialog.DialogTitle className="sr-only">Workspace navigation</Dialog.DialogTitle>
            <Dialog.DialogDescription className="sr-only">
              Switch company or open a workspace view.
            </Dialog.DialogDescription>
            <Dialog.DialogClose
              className="icon-button mobile-sidebar-close"
              aria-label="Close navigation"
            >
              <X size={20} />
            </Dialog.DialogClose>
            {sidebarContent}
          </Dialog.DialogSurface>
        </Dialog.DialogPortal>
      </Dialog.Dialog>
      {taskId && (
        <TaskDrawer
          key={JSON.stringify([
            session.user.id,
            data.company.id,
            data.me.memberAccessEpoch,
            data.readBasis,
            taskId,
          ])}
          taskId={taskId}
          initialProject={initialProject}
          onClose={() => setTaskId('')}
        />
      )}
      {store.mode === 'api' && (
        // Rings on every route, not only inside Connect (T008.01).
        <IncomingCallHost
          key={`${data.company.id}:${session.user.id}:${data.me.memberAccessEpoch}`}
          company={data.company.id}
          userId={session.user.id}
        />
      )}
      {store.toast && (
        <div className="toast" role="status">
          <span>
            <Check size={16} />
          </span>
          {store.toast}
        </div>
      )}
    </div>
  );
}
