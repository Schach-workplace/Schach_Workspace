// @vitest-environment happy-dom
// T052: an external channel link opens the guest page, loaded on demand; any
// other address opens the workspace without loading the guest page.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ external: 0 }));

vi.mock('./App', () => ({ default: () => <p>workspace app</p> }));
vi.mock('./store', () => ({
  WorkspaceProvider: ({ children }: { children: import('react').ReactNode }) => <>{children}</>,
}));
vi.mock('./communication/ExternalChannelPage', () => {
  loaded.external += 1;
  return { default: () => <p>external channel page</p> };
});

import Root from './Root';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

describe('Root', () => {
  it('opens the workspace without loading the external page', async () => {
    window.location.hash = '#/chat';
    render(<Root />);
    expect(await screen.findByText('workspace app')).toBeTruthy();
    expect(loaded.external).toBe(0);
  });

  it('loads the external page lazily for an invitation link', async () => {
    window.location.hash = '#/external?invite=xgi_x';
    render(<Root />);
    expect(await screen.findByText('external channel page')).toBeTruthy();
    expect(screen.queryByText('workspace app')).toBeNull();
    expect(loaded.external).toBe(1);
  });
});
