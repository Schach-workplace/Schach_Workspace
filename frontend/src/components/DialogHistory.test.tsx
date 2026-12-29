// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DialogHistoryProvider, useDialogBack, useNavigateWorkspaceHash } from './DialogHistory';
import { Modal } from './UI';

beforeEach(() => {
  window.history.replaceState(null, '', '#calendar');
  window.history.pushState({ page: 'tasks' }, '', '#tasks');
});
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.workspaceRouter;
});

function Panels() {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigateHash = useNavigateWorkspaceHash();
  useDialogBack(outer, () => setOuter(false));

  return (
    <>
      <button onClick={() => setOuter(true)}>Open drawer</button>
      {outer && (
        <section aria-label="Open drawer">
          <button onClick={() => setInner(true)}>Open dialog</button>
          <button onClick={() => setOuter(false)}>Close drawer</button>
          <button
            onClick={() => {
              navigateHash('inbox');
              setOuter(false);
            }}
          >
            Go to Inbox
          </button>
        </section>
      )}
      <Modal open={inner} title="Nested dialog" onClose={() => !busy && setInner(false)}>
        <button onClick={() => setBusy((value) => !value)}>Toggle pending operation</button>
      </Modal>
    </>
  );
}

function openDrawer() {
  render(
    <DialogHistoryProvider>
      <Panels />
    </DialogHistoryProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open drawer' }));
}

it('dismisses nested dialogs one at a time before returning to the previous page', async () => {
  openDrawer();
  fireEvent.click(screen.getByRole('button', { name: 'Open dialog' }));
  expect(screen.getByRole('dialog', { name: 'Nested dialog' })).toBeTruthy();

  window.history.back();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('region', { name: 'Open drawer' })).toBeTruthy();
  expect(window.location.hash).toBe('#tasks');

  window.history.back();
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Open drawer' })).toBeNull());
  expect(window.location.hash).toBe('#tasks');
  expect(window.history.state).toEqual({ page: 'tasks' });

  window.history.back();
  await waitFor(() => expect(window.location.hash).toBe('#calendar'));
});

it('keeps the page and history protection when a busy dialog declines to close', async () => {
  openDrawer();
  fireEvent.click(screen.getByRole('button', { name: 'Open dialog' }));
  fireEvent.click(screen.getByRole('button', { name: 'Toggle pending operation' }));

  window.history.back();
  await waitFor(() => expect(window.history.state.workspaceDialog).toBe(true));
  expect(screen.getByRole('dialog', { name: 'Nested dialog' })).toBeTruthy();
  expect(window.location.hash).toBe('#tasks');

  fireEvent.click(screen.getByRole('button', { name: 'Toggle pending operation' }));
  window.history.back();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(window.location.hash).toBe('#tasks');
});

it('retires the temporary history entry after using the close button', async () => {
  openDrawer();
  fireEvent.click(screen.getByRole('button', { name: 'Close drawer' }));
  await waitFor(() => expect(window.history.state).toEqual({ page: 'tasks' }));

  window.history.back();
  await waitFor(() => expect(window.location.hash).toBe('#calendar'));
});

it('uses the dialog entry for a page opened from the drawer', async () => {
  openDrawer();
  fireEvent.click(screen.getByRole('button', { name: 'Go to Inbox' }));
  expect(window.location.hash).toBe('#inbox');

  window.history.back();
  await waitFor(() => expect(window.location.hash).toBe('#tasks'));
  window.history.back();
  await waitFor(() => expect(window.location.hash).toBe('#calendar'));
});

it('uses the dialog entry for a canonical route and restores the scoped page on Back', async () => {
  document.documentElement.dataset.workspaceRouter = 'path';
  window.history.replaceState(null, '', '/w/team-a/calendar');
  window.history.pushState(null, '', '/w/team-a/tasks');
  openDrawer();

  fireEvent.click(screen.getByRole('button', { name: 'Go to Inbox' }));
  expect(window.location.pathname).toBe('/w/team-a/inbox');
  expect(window.location.hash).toBe('');
  window.history.back();
  await waitFor(() => expect(window.location.pathname).toBe('/w/team-a/tasks'));
  window.history.back();
  await waitFor(() => expect(window.location.pathname).toBe('/w/team-a/calendar'));
});
