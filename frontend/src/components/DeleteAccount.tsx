// The person deletes the own account. Google Play asks for this on a website too, for people without the app.
import { Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { request } from '../data/api';
import { useWorkspace } from '../store';
import PasswordField from './PasswordField';
import { ErrorMessage, Modal } from './UI';

export default function DeleteAccount() {
  const store = useWorkspace();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function close() {
    if (busy) return;
    setOpen(false);
    setPassword('');
    setError('');
  }
  async function remove(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await request('/auth/account/delete', {
        method: 'POST',
        body: { password, expectedUserId: store.session?.user.id },
      });
      // The server knows this person no more. This clears the browser and opens Sign in
      await store.logout();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Your account was not deleted. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card as="section" className="panel settings-section" aria-label="Privacy and your account">
      <div className="section-header">
        <div>
          <h2>Privacy and your account</h2>
          <p>
            <a href="/privacy.html" target="_blank" rel="noreferrer">
              Privacy policy
            </a>
            {' · '}
            <a href="/terms.html" target="_blank" rel="noreferrer">
              Terms of use
            </a>
          </p>
        </div>
        <Button
          variant="secondary"
          size="workspace"
          className="button button-secondary"
          onClick={() => setOpen(true)}
        >
          <Trash2 size={14} />
          Delete my account
        </Button>
      </div>
      <Modal
        open={open}
        onClose={close}
        title="Delete your account?"
        description="Your name, email, password, saved messages and settings are deleted. Tasks, expenses, files and messages belong to your company. They stay and show “Former member”. You cannot undo this."
      >
        <FieldGroup as="form" className="entity-form" onSubmit={remove}>
          <PasswordField
            label="Password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <ErrorMessage error={error} />
          <div className="form-actions">
            <Button
              type="button"
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              disabled={busy}
              onClick={close}
            >
              Keep my account
            </Button>
            <Button
              type="submit"
              variant="destructive"
              size="workspace"
              className="button button-danger"
              disabled={busy || !password}
            >
              {busy ? 'Deleting…' : 'Delete my account'}
            </Button>
          </div>
        </FieldGroup>
      </Modal>
    </Card>
  );
}
