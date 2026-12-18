// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import LastSeenSettings from './LastSeenSettings';

afterEach(cleanup);

it('shows last seen as always on without a preference control', () => {
  render(<LastSeenSettings />);
  expect(screen.getByRole('heading', { name: 'Last seen' })).toBeTruthy();
  expect(screen.getByText('Always on')).toBeTruthy();
  expect(screen.getByText(/people in this company can see when you were last online/)).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
