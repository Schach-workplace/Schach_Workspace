import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import * as Dialog from '@/components/ui/dialog';
import { useState, type FormEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { newPasswordProblem, passwordRequirement } from '../../../shared/auth/password';
import { request } from '../data/api';
import { useWorkspace } from '../store';
import PasswordField from './PasswordField';
import { ErrorMessage } from './UI';

export default function InitialPasswordDialog({ userId }: { userId: string }) {
  const store = useWorkspace();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (!saved) {
      const problem = newPasswordProblem(password);
      if (problem) return setError(problem);
      if (password === current)
        return setError('Choose a password different from your temporary password.');
      if (password !== confirm) return setError('The two passwords do not match.');
    }
    setBusy(true);
    try {
      if (!saved) {
        await request('/auth/password', {
          method: 'POST',
          body: { currentPassword: current, newPassword: password, expectedUserId: userId },
        });
        setSaved(true);
        setCurrent('');
        setPassword('');
        setConfirm('');
      }
      const session = await store.refreshSession();
      if (!session || session.user.id !== userId || session.passwordChangeRequired) {
        throw new Error(
          'Your password was saved. Continue to refresh your session or sign in again.',
        );
      }
      store.notify('Your personal password is ready.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to change your password.');
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError('');
    try {
      await store.logout();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to sign out.');
      setBusy(false);
    }
  }

  return (
    <div className="app-loading">
      <img className="brand-symbol workspace-mark" src="/workspace-mark.svg" alt="Workspace" />
      <Dialog.Dialog open>
        <Dialog.DialogPortal>
          <Dialog.DialogOverlay className="dialog-overlay" />
          <Dialog.DialogSurface
            className="dialog-content"
            onEscapeKeyDown={(event) => event.preventDefault()}
            onInteractOutside={(event) => event.preventDefault()}
          >
            <div className="dialog-header">
              <div>
                <Dialog.DialogTitle>Set a new password</Dialog.DialogTitle>
                <Dialog.DialogDescription>
                  Choose a personal password to secure your employee account and continue to
                  Workspace.
                </Dialog.DialogDescription>
              </div>
            </div>
            <FieldGroup as="form" className="entity-form" onSubmit={submit}>
              <ErrorMessage error={error} />
              {saved ? (
                <p role="status">Your new password has been saved.</p>
              ) : (
                <>
                  <PasswordField
                    label="Temporary password"
                    autoComplete="current-password"
                    required
                    value={current}
                    onChange={(event) => setCurrent(event.target.value)}
                    disabled={busy}
                  />
                  <PasswordField
                    label="New password"
                    hint={passwordRequirement}
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    disabled={busy}
                  />
                  <PasswordField
                    label="Repeat new password"
                    autoComplete="new-password"
                    required
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    disabled={busy}
                  />
                </>
              )}
              <div className="form-actions flex-wrap">
                <Button
                  type="button"
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={signOut}
                >
                  Sign out
                </Button>
                <Button
                  type="submit"
                  size="workspace"
                  className="button button-primary"
                  disabled={busy}
                >
                  {busy && <LoaderCircle size={16} className="spin" aria-hidden />}
                  {saved ? 'Continue' : 'Set password and continue'}
                </Button>
              </div>
            </FieldGroup>
          </Dialog.DialogSurface>
        </Dialog.DialogPortal>
      </Dialog.Dialog>
    </div>
  );
}
