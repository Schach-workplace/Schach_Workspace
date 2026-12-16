// @vitest-environment happy-dom
// T037 fix 1: a meeting link opens the guest page, loaded on demand; any
// other address opens the workspace without loading the guest page.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ guest: 0 }));

vi.mock('./App', () => ({ default: () => <p>workspace app</p> }));
vi.mock('./store', () => ({ WorkspaceProvider: ({ children }: { children: import('react').ReactNode }) => <>{children}</> }));
vi.mock('./communication/GuestMeeting', () => {
  loaded.guest += 1;
  return { default: () => <p>guest meeting page</p> };
});

import Root from './Root';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

describe('Root', () => {
  it('opens the workspace without loading the guest page', async () => {
    window.location.hash = '#/chat';
    render(<Root />);
    expect(await screen.findByText('workspace app')).toBeTruthy();
    expect(loaded.guest).toBe(0);
  });

  it('loads the guest page lazily for a meeting link', async () => {
    window.location.hash = '#/meet?invite=cmg_x';
    render(<Root />);
    expect(await screen.findByText('guest meeting page')).toBeTruthy();
    expect(screen.queryByText('workspace app')).toBeNull();
    expect(loaded.guest).toBe(1);
  });
});
