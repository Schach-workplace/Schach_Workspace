// @vitest-environment happy-dom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const live = vi.hoisted(() => ({ permissions: undefined as unknown, enabled: true, pending: false, toggle: vi.fn() }));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => live.permissions,
  useTrackToggle: () => ({ enabled: live.enabled, pending: live.pending, toggle: live.toggle }),
}));

import { CallMediaButtons, CallMore } from './CallDock';

afterEach(() => {
  cleanup();
  Object.assign(live, { permissions: undefined, enabled: true, pending: false });
  live.toggle.mockClear();
});

it('says in words if the microphone and the camera are on, and what a press does', () => {
  const { rerender } = render(<CallMediaButtons microphone camera />);
  expect(screen.queryByRole('button')).toBeNull();
  live.permissions = {};
  rerender(<CallMediaButtons microphone camera />);
  fireEvent.click(screen.getByRole('button', { name: 'Mic on, turn off' }));
  expect(live.toggle).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Video on, turn off' })).toBeTruthy();
  live.enabled = false;
  live.pending = true;
  rerender(<CallMediaButtons microphone camera={false} />);
  // A second press while the device still starts does nothing
  fireEvent.click(screen.getByRole('button', { name: 'Mic off, turn on' }));
  expect(live.toggle).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: /^Video/ })).toBeNull();
});

const Icon = () => null;
function Example({ run, stop }: { run: () => void; stop: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p>Outside</p>
      <CallMore id="more" label="More meeting tools" open={open} onOpen={setOpen}
        tools={[{ key: 'notes', label: 'My notes', Icon, run }]}
        end={{ key: 'end', label: 'End meeting for everyone', Icon, danger: true, run: stop }}>
        <button type="button">Record call</button>
      </CallMore>
    </>
  );
}

it('opens the tools, closes them with Escape or a press outside, and gives the focus back', () => {
  const run = vi.fn(), stop = vi.fn();
  render(<Example run={run} stop={stop} />);
  const more = screen.getByRole('button', { name: 'More meeting tools' });
  expect(screen.queryByRole('button', { name: 'My notes' })).toBeNull();
  fireEvent.click(more);
  expect(more.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'My notes' }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(more.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(more);
  fireEvent.click(more);
  fireEvent.pointerDown(screen.getByText('Outside'));
  expect(screen.queryByRole('button', { name: 'My notes' })).toBeNull();
  // A recording asks its own question here: the tools stay open for it
  fireEvent.click(more);
  fireEvent.click(screen.getByRole('button', { name: 'Record call' }));
  expect(more.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'My notes' }));
  expect(run).toHaveBeenCalledTimes(1);
  expect(more.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(more);
  expect(stop).not.toHaveBeenCalled();
});
