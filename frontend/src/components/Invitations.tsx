import { FieldGroup } from '@/components/ui/field';
import { AccessLink } from './AccessLink';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, LoaderCircle, Mail, RotateCw, X } from 'lucide-react';
import { request } from '../data/api';
import { useWorkspace } from '../store';
import { ErrorMessage } from './UI';
import PasswordField from './PasswordField';
import { newPasswordProblem, passwordRequirement } from '../../../shared/auth/password';
import { useConfirmation } from './ConfirmationDialog';

export interface Invitation {
  id: string;
  email: string;
  employeeId?: string;
  employeeName?: string;
  role: string;
  departmentId: string;
  title: string;
  capacityHours: number;
  invitedByName: string;
  status: 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';
  createdAt: string;
  expiresAt: string;
  companyId?: string;
  companyName?: string;
}

export const inviteRoleNames: Record<string, string> = {
  founder: 'Founder',
  ceo: 'CEO',
  admin: 'Company admin',
  finance: 'Finance',
  head: 'Department head',
  manager: 'Manager',
  member: 'Member',
  viewer: 'Viewer',
};
const rankOf: Record<string, number> = {
  founder: 7,
  ceo: 6,
  admin: 5,
  head: 4,
  manager: 3,
  finance: 3,
  member: 2,
  viewer: 1,
};
/** Roles this person may grant, mirroring the server's rank rule. */
export function grantableRoles(role: string) {
  return Object.keys(rankOf).filter(
    (r) => rankOf[r] <= (rankOf[role] ?? 0) && (r !== 'founder' || role === 'founder'),
  );
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function invitationTokenFromHash(hash = window.location.hash): string {
  const [page, query = ''] = hash.replace(/^#\/?/, '').split('?');
  if (page !== 'invitation') return '';
  const token = new URLSearchParams(query).get('token') ?? '';
  return /^[0-9a-f]{64}$/.test(token) ? token : '';
}
export const isInvitationHash = (hash = window.location.hash) =>
  hash.replace(/^#\/?/, '').split('?')[0] === 'invitation';

/** Pending invitations for the signed-in account, with accept/decline. */
export function useMyInvitations(enabled: boolean) {
  const store = useWorkspace();
  const [rows, setRows] = useState<Invitation[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const r = await request<{ invitations: Invitation[] }>('/invitations');
      setRows(r.invitations ?? []);
    } catch {
      setRows([]);
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    request<{ invitations: Invitation[] }>('/invitations')
      .then((r) => live && setRows(r.invitations ?? []))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [enabled]);
  async function answer(invitation: Invitation, accept: boolean) {
    setBusy(invitation.id);
    setError('');
    try {
      await request(`/invitations/${invitation.id}/${accept ? 'accept' : 'decline'}`, {
        method: 'POST',
      });
      if (accept) {
        await store.refreshSession();
        store.notify(`You joined ${invitation.companyName}.`);
      } else store.notify('Invitation declined.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to answer the invitation.');
      await load();
    } finally {
      setBusy('');
    }
  }
  return { rows, busy, error, answer };
}

function InvitationCards({
  rows,
  busy,
  answer,
}: {
  rows: Invitation[];
  busy: string;
  answer: (i: Invitation, accept: boolean) => void;
}) {
  return (
    <ul className="invitation-list">
      {rows.map((i) => (
        <li key={i.id} className="invitation-card">
          <div>
            <strong>{i.companyName}</strong>
            <span>
              {i.invitedByName || 'Company leadership'} invited you as{' '}
              {inviteRoleNames[i.role] ?? i.role}
              {i.title ? ` · ${i.title}` : ''}. Expires {day(i.expiresAt)}.
            </span>
          </div>
          <div className="invitation-actions">
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              disabled={!!busy}
              onClick={() => answer(i, false)}
            >
              <X size={15} />
              Decline
            </Button>
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              disabled={!!busy}
              onClick={() => answer(i, true)}
            >
              {busy === i.id ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
              Accept and join
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Shown above every page while the signed-in person has pending invitations. */
export function InvitationsBanner() {
  const store = useWorkspace();
  const { rows, busy, error, answer } = useMyInvitations(store.mode === 'api' && !!store.session);
  if (!rows.length) return null;
  return (
    <section className="invitation-banner" aria-label="Company invitations">
      <h2>
        <Mail size={16} />
        {rows.length === 1 ? 'You have an invitation' : `You have ${rows.length} invitations`}
      </h2>
      <ErrorMessage error={error} />
      <InvitationCards rows={rows} busy={busy} answer={answer} />
    </section>
  );
}

/** Full page for an account that belongs to no company yet. */
export function NoCompanyScreen({
  onSignOut,
  signOutError,
}: {
  onSignOut: () => Promise<void>;
  signOutError: string;
}) {
  const store = useWorkspace();
  const { rows, busy, error, answer } = useMyInvitations(store.mode === 'api');
  return (
    <div className="app-loading no-company">
      <img
        className="brand-symbol workspace-mark"
        src="/workspace-mark.svg"
        alt=""
        aria-hidden="true"
      />
      <h2>{rows.length ? 'Join a company' : 'No company yet'}</h2>
      <p>
        {rows.length
          ? 'Accept an invitation to open its workspace.'
          : 'This account is not part of a company. Ask your company administrator to invite you.'}
      </p>
      <ErrorMessage error={signOutError || error} />
      <InvitationCards rows={rows} busy={busy} answer={answer} />
      <Button className="text-button" onClick={() => void onSignOut()}>
        Sign out
      </Button>
    </div>
  );
}

/** Signed-out landing page for an emailed invitation link. */
export function InvitationLanding({ onSignIn }: { onSignIn: (email: string) => void }) {
  const store = useWorkspace();
  const [token] = useState(() => invitationTokenFromHash());
  const [state, setState] = useState<{
    invitation?: Invitation;
    accountExists?: boolean;
    error?: string;
  }>({});
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!token) return;
    let live = true;
    request<{ invitation: Invitation; accountExists: boolean }>('/invitations/preview', {
      method: 'POST',
      body: { token },
    })
      .then((r) => {
        if (live) {
          setState(r);
          if (r.invitation.employeeName) setName(r.invitation.employeeName);
        }
      })
      .catch((e: Error) => live && setState({ error: e.message }));
    return () => {
      live = false;
    };
  }, [token]);
  async function join(event: FormEvent) {
    event.preventDefault();
    const problem = newPasswordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const r = await request<{ email: string }>('/invitations/join', {
        method: 'POST',
        body: { token, name, password },
      });
      history.replaceState(null, '', window.location.pathname);
      await store.login(r.email, password);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to create your account.');
    } finally {
      setBusy(false);
    }
  }
  const back = () => {
    history.replaceState(null, '', window.location.pathname);
    onSignIn(state.invitation?.email ?? '');
  };
  if (!token || state.error)
    return (
      <>
        <h2>This invitation is not available</h2>
        <p>
          {state.error || 'The link is incomplete.'} Ask the person who invited you to send a new
          one.
        </p>
        <Button type="button" className="button button-primary login-submit" onClick={back}>
          Go to sign in
        </Button>
      </>
    );
  const i = state.invitation;
  if (!i)
    return (
      <p role="status">
        <LoaderCircle size={17} className="spin" /> Checking your invitation…
      </p>
    );
  const summary = `${i.invitedByName || 'Company leadership'} invited ${i.email} to join ${i.companyName} as ${inviteRoleNames[i.role] ?? i.role}.`;
  if (state.accountExists)
    return (
      <>
        <h2>Join {i.companyName}</h2>
        <AccessLink route="invitation" token={token} />
        <p>{summary} You already have an account: sign in with this email to accept or decline.</p>
        {i.employeeId && (
          <p>Employee ID: {i.employeeId}. You can use it to sign in after accepting.</p>
        )}
        <Button type="button" className="button button-primary login-submit" onClick={back}>
          Sign in to answer
        </Button>
      </>
    );
  return (
    <>
      <h2>Join {i.companyName}</h2>
      <AccessLink route="invitation" token={token} />
      <p>{summary} Create your account to accept.</p>
      <FieldGroup as="form" onSubmit={join}>
        <ErrorMessage error={error} />
        <Label className="field">
          <span className="field-label">Email address</span>
          <Input type="email" value={i.email} readOnly autoComplete="username" />
        </Label>
        {i.employeeId && (
          <Label className="field">
            <span className="field-label">Employee ID</span>
            <Input value={i.employeeId} readOnly />
          </Label>
        )}
        <Label className="field">
          <span className="field-label">Your name</span>
          <Input
            required
            maxLength={120}
            autoComplete="name"
            autoFocus
            readOnly={!!i.employeeName}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Label>
        <PasswordField
          label="Choose a password"
          hint={passwordRequirement}
          required
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <PasswordField
          label="Repeat password"
          required
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <Button className="button button-primary login-submit" disabled={busy} type="submit">
          {busy ? <LoaderCircle size={17} className="spin" /> : 'Create account and join'}
        </Button>
      </FieldGroup>
      <Button type="button" className="button button-secondary login-back" onClick={back}>
        I already have an account
      </Button>
    </>
  );
}

/** Leadership panel: invite by email and manage pending invitations. */
export function InvitePeoplePanel() {
  const store = useWorkspace();
  const confirm = useConfirmation();
  const data = store.data!;
  const roles = grantableRoles(data.me.role);
  const [rows, setRows] = useState<Invitation[]>([]);
  const [available, setAvailable] = useState(true);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(roles.includes('member') ? 'member' : (roles[0] ?? ''));
  const [departmentId, setDepartmentId] = useState('');
  const [title, setTitle] = useState('');
  const [capacity, setCapacity] = useState('40');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const company = data.company.id;
  const load = useCallback(async () => {
    const r = await request<{ invitations: Invitation[]; available: boolean }>(
      `/companies/${company}/invitations`,
    );
    setRows(r.invitations ?? []);
    setAvailable(r.available);
  }, [company]);
  useEffect(() => {
    let live = true;
    request<{ invitations: Invitation[]; available: boolean }>(`/companies/${company}/invitations`)
      .then((r) => {
        if (!live) return;
        setRows(r.invitations ?? []);
        setAvailable(r.available);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [company]);
  async function run(key: string, action: () => Promise<unknown>, done: string) {
    setBusy(key);
    setError('');
    try {
      await action();
      store.notify(done);
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update invitations.');
      return false;
    } finally {
      setBusy('');
    }
  }
  async function invite(event: FormEvent) {
    event.preventDefault();
    const sent = await run(
      'new',
      () =>
        request(`/companies/${company}/invitations`, {
          method: 'POST',
          body: { email, role, departmentId, title, capacityHours: Number(capacity) },
        }),
      `Invitation emailed to ${email.trim()}.`,
    );
    if (sent) {
      setEmail('');
      setTitle('');
    }
  }
  const pending = rows.filter((r) => r.status === 'pending' || r.status === 'expired');
  const answered = rows
    .filter((r) => r.status !== 'pending' && r.status !== 'expired')
    .slice(0, 10);
  return (
    <div className="entity-form invite-panel">
      {!available && (
        <p className="invite-unavailable" role="status">
          Email is not configured on this server yet, so invitations cannot be sent. Use Add person
          meanwhile.
        </p>
      )}
      <ErrorMessage error={error} />
      <FieldGroup as="form" onSubmit={invite} className="invite-form">
        <Label className="field">
          <span className="field-label">Email address</span>
          <Input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@company.com"
          />
        </Label>
        <Label className="field">
          <span className="field-label">Role</span>
          <WorkspaceSelect value={role} onValueChange={(selectedValue) => setRole(selectedValue)}>
            {roles.map((r) => (
              <SelectOption key={r} value={r}>
                {inviteRoleNames[r]}
              </SelectOption>
            ))}
          </WorkspaceSelect>
        </Label>
        <Label className="field">
          <span className="field-label">Department</span>
          <WorkspaceSelect
            value={departmentId}
            onValueChange={(selectedValue) => setDepartmentId(selectedValue)}
          >
            <SelectOption value="">No department</SelectOption>
            {data.departments.map((d) => (
              <SelectOption key={d.id} value={d.id}>
                {d.name}
              </SelectOption>
            ))}
          </WorkspaceSelect>
        </Label>
        <Label className="field">
          <span className="field-label">Title (optional)</span>
          <Input maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
        </Label>
        <Label className="field">
          <span className="field-label">Weekly capacity (hours)</span>
          <Input
            type="number"
            min={0}
            max={168}
            step={0.5}
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
          />
        </Label>
        <Button
          variant="default"
          size="workspace"
          className="button button-primary"
          disabled={!available || !!busy}
          type="submit"
        >
          {busy === 'new' ? <LoaderCircle size={15} className="spin" /> : <Mail size={15} />}
          Send invitation
        </Button>
      </FieldGroup>
      <p className="invite-note">
        They join only after accepting. People who already have an account accept after signing in;
        others create their account from the email. Invitations expire after 14 days.
      </p>
      <h3>Waiting for an answer</h3>
      {pending.length ? (
        <ul className="invitation-list">
          {pending.map((i) => (
            <li key={i.id} className="invitation-card">
              <div>
                <strong>{i.employeeName || i.email}</strong>
                {i.employeeName && <span>{i.email}</span>}
                {i.employeeId && <span>Employee ID: {i.employeeId}</span>}
                <span>
                  {inviteRoleNames[i.role] ?? i.role} ·{' '}
                  {i.status === 'expired' ? 'Expired' : `Expires ${day(i.expiresAt)}`} · invited by{' '}
                  {i.invitedByName}
                </span>
              </div>
              <div className="invitation-actions">
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  disabled={!available || !!busy}
                  onClick={() =>
                    run(
                      i.id,
                      () =>
                        request(`/companies/${company}/invitations/${i.id}/resend`, {
                          method: 'POST',
                        }),
                      `Invitation sent again to ${i.email}.`,
                    )
                  }
                >
                  <RotateCw size={15} />
                  Send again
                </Button>
                {i.status === 'pending' && (
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    disabled={!!busy}
                    onClick={async () => {
                      if (
                        !(await confirm({
                          title: 'Withdraw this invitation?',
                          description: `${i.email} will no longer be able to join using this invitation link.`,
                          confirmLabel: 'Withdraw invitation',
                        }))
                      )
                        return;
                      await run(
                        i.id,
                        () =>
                          request(`/companies/${company}/invitations/${i.id}/revoke`, {
                            method: 'POST',
                          }),
                        'Invitation withdrawn.',
                      );
                    }}
                  >
                    <X size={15} />
                    Withdraw
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="invite-note">No invitations are waiting.</p>
      )}
      {answered.length > 0 && (
        <>
          <h3>Recently answered</h3>
          <ul className="invitation-list compact">
            {answered.map((i) => (
              <li key={i.id} className="invitation-card">
                <div>
                  <strong>{i.email}</strong>
                  <span>
                    {inviteRoleNames[i.role] ?? i.role} ·{' '}
                    {i.status === 'accepted'
                      ? 'Joined'
                      : i.status === 'declined'
                        ? 'Declined'
                        : 'Withdrawn'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
