import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Pencil } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, request } from '../data/api';
import { useWorkspace } from '../store';
import PasswordField from './PasswordField';
import { ErrorMessage, Modal, SaveButton } from './UI';

interface EmailChangeStatus {
  enabled: boolean;
  mailAvailable: boolean;
  pendingEmail?: string;
}

export default function AccountEmailSettings() {
  const store = useWorkspace();
  const userId = store.session?.user.id;
  const [status, setStatus] = useState<EmailChangeStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (store.mode !== 'api') return;
    const abort = new AbortController();
    request<EmailChangeStatus>('/auth/email', { signal: abort.signal })
      .then((next) => {
        if (!abort.signal.aborted) setStatus(next);
      })
      .catch(() => {
        if (!abort.signal.aborted) setStatus(null);
      });
    return () => abort.abort();
  }, [store.mode, userId]);

  function close() {
    if (busy) return;
    setOpen(false);
    setError('');
    setPassword('');
    setCode('');
  }

  function reportError(e: unknown) {
    const message = e instanceof Error ? e.message : 'Unable to change your email.';
    if (e instanceof ApiError && e.code === 'email_change_disabled') {
      setStatus(null);
      setOpen(false);
      setPassword('');
      setCode('');
      store.notify(message);
    } else setError(message);
  }

  async function sendCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await request<{ pendingEmail: string }>('/auth/email/request', {
        method: 'POST',
        body: { email, currentPassword: password, expectedUserId: userId, companyId: store.companyId },
      });
      setStatus((previous) => previous && { ...previous, pendingEmail: result.pendingEmail });
      setPassword('');
      setCode('');
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (!/^[0-9]{6}$/.test(code)) {
      setError('Enter the six-digit verification code.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await request('/auth/email/confirm', {
        method: 'POST',
        body: { code, expectedUserId: userId },
      });
      setStatus((previous) => previous && { ...previous, pendingEmail: undefined });
      setOpen(false);
      setCode('');
      setEmail('');
      const refreshed = await Promise.allSettled([store.refreshSession(), store.refresh()]);
      store.notify(
        refreshed.some((result) => result.status === 'rejected')
          ? 'Email updated. Refresh your workspace to load the new address.'
          : 'Email updated. You can sign in with your new email or employee ID.',
      );
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!status?.enabled) return null;
  const pendingEmail = status.pendingEmail;
  return (
    <>
      <Button
        variant="secondary"
        size="workspace"
        className="button button-secondary"
        disabled={!status.mailAvailable && !pendingEmail}
        title={
          !status.mailAvailable && !pendingEmail ? 'Email verification is unavailable' : undefined
        }
        onClick={() => {
          setError('');
          setEmail(pendingEmail ?? '');
          setOpen(true);
        }}
      >
        <Pencil size={14} />
        {pendingEmail ? 'Verify new email' : 'Edit email'}
      </Button>
      <Modal
        open={open}
        onClose={close}
        title={pendingEmail ? 'Verify new email' : 'Change email address'}
        description={
          pendingEmail
            ? `Enter the six-digit verification code sent to ${pendingEmail}. It expires in 15 minutes.`
            : 'Confirm your current password to receive a six-digit verification code at your new email address.'
        }
      >
        <FieldGroup as="form" className="entity-form" onSubmit={pendingEmail ? verify : sendCode}>
          <ErrorMessage error={error} />
          {pendingEmail ? (
            <>
              <Label className="field">
                <span className="field-label">Verification code</span>
                <Input
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  maxLength={6}
                  value={code}
                  onChange={(event) =>
                    setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))
                  }
                  onPaste={(event) => {
                    const pasted = event.clipboardData.getData('text').trim();
                    if (/^[0-9]{6}$/.test(pasted)) {
                      event.preventDefault();
                      setCode(pasted);
                    }
                  }}
                  disabled={busy}
                />
              </Label>
              <p className="muted">
                Your other sessions will be signed out after you change your email.
              </p>
            </>
          ) : (
            <>
              <Label className="field">
                <span className="field-label">New email address</span>
                <Input
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={busy}
                />
              </Label>
              <PasswordField
                label="Current password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={busy}
              />
            </>
          )}
          <div className="form-actions">
            {pendingEmail && (
              <Button
                type="button"
                variant="secondary"
                className="button button-secondary"
                disabled={busy}
                onClick={() => {
                  setEmail(pendingEmail);
                  setStatus({ ...status, pendingEmail: undefined });
                  setCode('');
                  setError('');
                }}
              >
                Request a new code
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              className="button button-secondary"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </Button>
            <SaveButton saving={busy}>
              {pendingEmail ? 'Verify and update email' : 'Send verification code'}
            </SaveButton>
          </div>
        </FieldGroup>
      </Modal>
    </>
  );
}
