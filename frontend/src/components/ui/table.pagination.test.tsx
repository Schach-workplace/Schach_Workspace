// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Table, TableBody, TableCell, TableHead, TableRow } from './table';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('appends a bounded batch on scroll and keeps rows in their date groups', () => {
  let nearEnd = (_visible: boolean) => {};
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(notify: IntersectionObserverCallback) {
        nearEnd = (isIntersecting) =>
          notify(
            [{ isIntersecting } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
      }
      observe() {}
      disconnect() {}
    },
  );
  const table = (paginationKey: string) => (
    <Table paginationKey={paginationKey} pageSize={3}>
      {['Today', 'Yesterday', '22 Dec 2026'].map((group) => (
        <TableBody
          key={group}
          heading={
            <TableRow>
              <TableHead scope="rowgroup">{group}</TableHead>
            </TableRow>
          }
        >
          {[1, 2].map((row) => (
            <TableRow key={row}>
              <TableCell>
                {group} task {row}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      ))}
    </Table>
  );
  const { rerender } = render(table('unfiltered'));
  expect(screen.getAllByRole('cell')).toHaveLength(3);
  expect(screen.queryByRole('rowheader', { name: '22 Dec 2026' })).toBeNull();
  act(() => nearEnd(false));
  expect(screen.getAllByRole('cell')).toHaveLength(3);
  act(() => {
    nearEnd(true);
    nearEnd(true);
  });
  expect(screen.getAllByRole('cell')).toHaveLength(6);
  expect(screen.getAllByRole('rowheader').map((el) => el.textContent)).toEqual([
    'Today',
    'Yesterday',
    '22 Dec 2026',
  ]);
  rerender(table('filtered'));
  expect(screen.getAllByRole('cell')).toHaveLength(3);
});
