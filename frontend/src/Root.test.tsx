// @vitest-environment happy-dom
// T037 fix 1 and T052: a meeting link opens the meeting guest page and an
// external channel link the external guest page, each loaded on demand; any
// other address opens the workspace without loading either page.
import { act, cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ guest: 0, external: 0 }));

vi.mock('./App', () => ({ default: () => <p>workspace app</p> }));
vi.mock('./store', () => ({
  WorkspaceProvider: ({ children }: { children: import('react').ReactNode }) => <>{children}</>,
}));
vi.mock('./communication/GuestMeeting', () => {
  loaded.guest += 1;
  return {
    default: function GuestMeetingMock() {
      const [link] = useState(() => window.location.hash);
      return <p data-link={link}>guest meeting page</p>;
    },
  };
});
vi.mock('./communication/ExternalChannelPage', () => {
  loaded.external += 1;
  return { default: () => <p>external channel page</p> };
});

import Root from './Root';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.workspaceRouter;
  window.history.replaceState(null, '', '/');
});

describe('Root', () => {
  it('opens the workspace without loading either guest page', async () => {
    window.location.hash = '#/chat';
    render(<Root />);
    expect(await screen.findByText('workspace app')).toBeTruthy();
    expect(loaded.guest).toBe(0);
    expect(loaded.external).toBe(0);
  });

  it('loads the guest page lazily for a meeting link', async () => {
    window.location.hash = '#/meet?invite=cmg_x';
    render(<Root />);
    expect(await screen.findByText('guest meeting page')).toBeTruthy();
    expect(screen.queryByText('workspace app')).toBeNull();
    expect(screen.queryByText('external channel page')).toBeNull();
    expect(loaded.guest).toBe(1);
    expect(loaded.external).toBe(0);
  });

  it('opens a replacement guest link in the same browser tab', async () => {
    const link = (digit: string) => `#/meet?invite=cmg_${digit.repeat(64)}`;
    window.history.replaceState(null, '', link('1'));
    render(<Root />);
    expect((await screen.findByText('guest meeting page')).getAttribute('data-link')).toBe(link('1'));

    act(() => {
      window.history.replaceState(null, '', link('2'));
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(screen.getByText('guest meeting page').getAttribute('data-link')).toBe(link('2'));
  });

  it('loads the external page lazily for an invitation link', async () => {
    window.location.hash = '#/external?invite=xgi_x';
    render(<Root />);
    expect(await screen.findByText('external channel page')).toBeTruthy();
    expect(screen.queryByText('workspace app')).toBeNull();
    expect(screen.queryByText('guest meeting page')).toBeNull();
    expect(loaded.external).toBe(1);
  });

  it('opens a canonical guest route without mounting the workspace', async () => {
    document.documentElement.dataset.workspaceRouter = 'path';
    window.history.replaceState(null, '', '/meet');
    render(<Root />);
    expect(await screen.findByText('guest meeting page')).toBeTruthy();
    expect(screen.queryByText('workspace app')).toBeNull();
  });
});
