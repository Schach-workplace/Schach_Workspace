import { FieldGroup } from '@/components/ui/field';
import { AccessLink } from './AccessLink';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { request } from '../data/api';
import { ErrorMessage } from './UI';
import PasswordField from './PasswordField';
import { newPasswordProblem, passwordRequirement } from '../../../shared/auth/password';

/** Reset token from a `#/reset-password?token=…` link, or '' when absent. */
export function resetTokenFromHash(hash = window.location.hash): string {
  const [page, query = ''] = hash.replace(/^#\/?/, '').split('?');
  if (page !== 'reset-password') return '';
  const token = new URLSearchParams(query).get('token') ?? '';
  return /^[0-9a-f]{64}$/.test(token) ? token : '';
}

export function isResetPasswordHash(hash = window.location.hash) {
  return hash.replace(/^#\/?/, '').split('?')[0] === 'reset-password';
}

/** Whether this server can email reset links (SMTP configured). */
export function usePasswordResetAvailable(enabled: boolean) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    request<{ available: boolean }>('/auth/password-reset')
      .then((r) => live && setAvailable(!!r.available))
      .catch(() => live && setAvailable(false));
    return () => {
      live = false;
    };
  }, [enabled]);
  return available;
}

export function RequestPasswordReset({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await request<{ message: string }>('/auth/password-reset/request', {
        method: 'POST',
        body: { email },
      });
      setSent(result.message || 'If an account uses this email, a reset link is on its way.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to request a reset link.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h2 className="login-intro-heading">Reset your password</h2>
      <p>Enter the email you sign in with. We will send a link to choose a new password.</p>
      {sent ? (
        <p role="status" className="login-reset-sent">
          {sent}
        </p>
      ) : (
        <FieldGroup as="form" onSubmit={submit}>
          <ErrorMessage error={error} />
          <Label className="field">
            <span className="field-label">Email address</span>
            <Input
              type="email"
              autoComplete="username"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
            />
          </Label>
          <Button
            className="button button-primary login-submit login-submit-centered"
            disabled={busy}
            type="submit"
          >
            {busy ? <LoaderCircle size={17} className="spin" /> : 'Email me a reset link'}
          </Button>
        </FieldGroup>
      )}
      <Button type="button" className="button button-secondary login-back" onClick={onBack}>
        <ArrowLeft size={16} />
        Back to sign in
      </Button>
    </>
  );
}

export function ConfirmPasswordReset({ onDone }: { onDone: () => void }) {
  const [token] = useState(() => resetTokenFromHash());
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  async function submit(event: FormEvent) {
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
      const result = await request<{ message: string }>('/auth/password-reset/confirm', {
        method: 'POST',
        body: { token, password },
      });
      setDone(result.message || 'Password changed. Sign in with your new password.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to change the password.');
    } finally {
      setBusy(false);
    }
  }
  if (!token)
    return (
      <>
        <h2>This reset link is not valid</h2>
        <p>
          Open the most recent link from your email, or request a new one from the sign-in page.
        </p>
        <Button type="button" className="button button-primary login-submit" onClick={onDone}>
          Go to sign in
        </Button>
      </>
    );
  if (done)
    return (
      <>
        <h2>Password changed</h2>
        <p role="status">{done}</p>
        <Button type="button" className="button button-primary login-submit" onClick={onDone}>
          Go to sign in
        </Button>
      </>
    );
  return (
    <>
      <h2>Choose a new password</h2>
      <p>Changing it signs you out on every device.</p>
      <AccessLink route="reset-password" token={token} />
      <FieldGroup as="form" onSubmit={submit}>
        <ErrorMessage error={error} />
        <PasswordField
          label="New password"
          hint={passwordRequirement}
          autoComplete="new-password"
          required
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <PasswordField
          label="Repeat new password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <Button className="button button-primary login-submit" disabled={busy} type="submit">
          {busy ? <LoaderCircle size={17} className="spin" /> : 'Change password'}
        </Button>
      </FieldGroup>
    </>
  );
}
