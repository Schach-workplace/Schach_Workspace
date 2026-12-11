// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { signOutConfirmation } from '../../../shared/auth/confirmation';
import { ConfirmationProvider, useConfirmation } from './ConfirmationDialog';

afterEach(cleanup);

function SignOut({ signOut }: { signOut: () => void }) {
  const confirm = useConfirmation();
  return (
    <button
      onClick={async () => {
        if (await confirm(signOutConfirmation)) signOut();
      }}
    >
      Request sign out
    </button>
  );
}

it('focuses Cancel, dismisses without running the action, and cancels on a scope change', async () => {
  const signOut = vi.fn();
  const actor = userEvent.setup();
  const view = (scope: string) => (
    <ConfirmationProvider scope={scope}>
      <SignOut signOut={signOut} />
    </ConfirmationProvider>
  );
  const { rerender } = render(view('old'));
  const trigger = screen.getByRole('button', { name: 'Request sign out' });
  await actor.click(trigger);
  await screen.findByRole('alertdialog', { name: 'Sign out of Workspace?' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  await actor.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(signOut).not.toHaveBeenCalled();

  await actor.click(trigger);
  await screen.findByRole('alertdialog');
  rerender(view('new'));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(signOut).not.toHaveBeenCalled();

  await actor.click(trigger);
  await actor.click(screen.getByRole('button', { name: /^Sign out$/ }));
  expect(signOut).toHaveBeenCalledOnce();
});
