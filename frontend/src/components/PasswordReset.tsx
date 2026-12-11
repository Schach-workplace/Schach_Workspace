import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { request } from '../data/api';
import { ErrorMessage } from './UI';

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
        <form onSubmit={submit}>
          <ErrorMessage error={error} />
          <label className="field">
            <span className="field-label">Email address</span>
            <input
              type="email"
              autoComplete="username"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
            />
          </label>
          <button
            className="button button-primary login-submit login-submit-centered"
            disabled={busy}
            type="submit"
          >
            {busy ? <LoaderCircle size={17} className="spin" /> : 'Email me a reset link'}
          </button>
        </form>
      )}
      <button type="button" className="button button-secondary login-back" onClick={onBack}>
        <ArrowLeft size={16} />
        Back to sign in
      </button>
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
        <button type="button" className="button button-primary login-submit" onClick={onDone}>
          Go to sign in
        </button>
      </>
    );
  if (done)
    return (
      <>
        <h2>Password changed</h2>
        <p role="status">{done}</p>
        <button type="button" className="button button-primary login-submit" onClick={onDone}>
          Go to sign in
        </button>
      </>
    );
  return (
    <>
      <h2>Choose a new password</h2>
      <p>Use at least 12 characters. Changing it signs you out on every device.</p>
      <form onSubmit={submit}>
        <ErrorMessage error={error} />
        <label className="field">
          <span className="field-label">New password</span>
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={256}
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">Repeat new password</span>
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={256}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </label>
        <button className="button button-primary login-submit" disabled={busy} type="submit">
          {busy ? <LoaderCircle size={17} className="spin" /> : 'Change password'}
        </button>
      </form>
    </>
  );
}
