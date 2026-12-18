import { Button } from '@/components/ui/button';
import { useState } from 'react';
import { request } from '../data/api';
import type { Person } from '../types';
import { useConfirmation } from './ConfirmationDialog';
import { usePasswordResetAvailable } from './PasswordReset';
import { ErrorMessage } from './UI';

export default function PersonPasswordReset({
  person,
  companyId,
  disabled,
}: {
  person: Person;
  companyId: string;
  disabled?: boolean;
}) {
  const confirm = useConfirmation();
  const available = usePasswordResetAvailable(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function sendReset() {
    if (busy || disabled || !available) return;
    setBusy(true);
    setError('');
    try {
      if (
        !(await confirm({
          title: 'Send password reset link?',
          description: `Send a single-use sign-in link to ${person.email}. ${person.name} can choose a new password from the email. Completing the reset signs them out on all devices.`,
          confirmLabel: 'Send reset link',
        }))
      )
        return;
      const result = await request<{ message: string }>(
        `/companies/${encodeURIComponent(companyId)}/people/${encodeURIComponent(person.id)}/password-reset`,
        { method: 'POST', body: {} },
      );
      setMessage(result.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to send a password reset link.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Password reset">
      <div className="people-profile-departure">
        <div>
          <strong>Password reset</strong>
          <span>
            {available
              ? 'Email the employee a link to set a new password and sign in again.'
              : 'Email delivery is required to send a reset link.'}
          </span>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="workspace"
          className="button button-secondary button-small"
          disabled={busy || disabled || !available}
          onClick={() => void sendReset()}
        >
          {busy ? 'Sending…' : message ? 'Send another link' : 'Send reset link'}
        </Button>
      </div>
      {message && (
        <p className="muted" role="status">
          {message}
        </p>
      )}
      <ErrorMessage error={error} />
    </section>
  );
}
