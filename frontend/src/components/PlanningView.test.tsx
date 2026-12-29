// @vitest-environment happy-dom
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { it, expect, afterEach, vi } from 'vitest';
import { useState } from 'react';
import PlanningView from './PlanningView';
import sample from '../data/sample.json';
const busy = vi.hoisted(() => ({ report: (_: boolean) => {} }));
vi.mock('../store', () => ({ useWorkspace: () => ({ data: sample.workspaces[0], mode: 'api' }) }));
vi.mock('./IntelligenceLauncher', () => ({ default: () => null }));
vi.mock('./ScheduleReview', () => ({
  default: ({ onBusyChange }: { onBusyChange?: (b: boolean) => void }) => {
    busy.report = (b) => onBusyChange?.(b);
    return <p>Schedule review body</p>;
  },
}));
const capacityWeeks: unknown[] = [];
const seeded: Record<string, unknown> = {
  drill: { category: 'scheduled' },
  selected: ['t-001'],
  review: true,
};
vi.mock('../data/executionInput', () => ({
  useExecutionInput: (_form: string, key: string, initial: unknown) =>
    useState(() =>
      key in seeded ? seeded[key] : typeof initial === 'function' ? initial() : initial,
    ),
}));
const task = sample.workspaces[0].tasks[0];
vi.mock('../data/planning', () => ({
  usePlanningRead: (path: string) => ({
    ready: true,
    denied: false,
    data: path.includes('summary')
      ? {
          methodDescription: 'Method.',
          projectionBasis: 'basis',
          coverage: {
            uniqueSelectedRemainingHours: 8,
            weeklyExposureHours: 8,
            undated: 0,
            invalidInterval: 0,
            recordedZeroEstimate: 0,
            missingOwner: 0,
            invalidNumeric: 0,
          },
          weeks: capacityWeeks,
        }
      : path.includes('schedule-seed')
        ? { tasks: [task], context: {} }
        : path.includes('/planning/tasks')
          ? {
              tasks: [
                {
                  id: 't-001',
                  title: 'Planned work',
                  remainingHours: 8,
                  ownerId: '',
                  state: 'scheduled',
                  version: 1,
                },
              ],
            }
          : { warnings: [] },
  }),
}));
afterEach(cleanup);
it('cannot dismiss the inspect/schedule modal while a schedule submission is in flight', () => {
  render(<PlanningView onTask={() => {}} />);
  const dialog = screen.getByRole('dialog', { name: 'Inspect planning work' });
  expect(screen.getByText('Schedule review body')).toBeTruthy();
  act(() => busy.report(true));
  fireEvent.keyDown(dialog, { key: 'Escape' });
  fireEvent.click(screen.getByLabelText('Close dialog'));
  expect(screen.getByRole('dialog', { name: 'Inspect planning work' })).toBeTruthy();
  act(() => busy.report(false));
  fireEvent.click(screen.getByLabelText('Close dialog'));
  expect(screen.queryByRole('dialog', { name: 'Inspect planning work' })).toBeNull();
});

it('searches 200 people across weeks before paging and loads the next rows on scroll', () => {
  const people = Array.from({ length: 200 }, (_, n) => ({
    id: 'p-' + n, name: 'Person ' + (n + 1), recordedCapacity: 40,
    capacityState: 'recorded_positive', remainingHours: 20, utilization: 50,
    drill: { category: 'scheduled', personId: 'p-' + n },
  }));
  const week = { from: '2026-12-21', to: '2026-12-27', remainingHours: 4000, people };
  capacityWeeks.push(week, { ...week, from: '2026-12-28', to: '2027-01-03',
    people: [{ ...people[199], utilization: 110, remainingHours: 44 }] });
  let nearEnd = () => {};
  vi.stubGlobal('IntersectionObserver', class {
    constructor(notify: IntersectionObserverCallback) {
      nearEnd = () => notify([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    observe() {}
    disconnect() {}
  });
  try {
    render(<PlanningView onTask={() => {}} />);
    const visible = () => document.querySelectorAll('.planning-matrix tbody tr').length;
    expect(visible()).toBe(25);
    act(() => nearEnd());
    expect(visible()).toBe(50);
    fireEvent.click(screen.getByText('Show 25 more'));
    expect(visible()).toBe(75);
    const input = screen.getByLabelText('Search workload');
    fireEvent.change(input, { target: { value: 'PERSON 200' } });
    expect(visible()).toBe(1);
    expect(screen.getByText('Person 200')).toBeTruthy();
    expect(document.querySelectorAll('.planning-matrix tbody button')).toHaveLength(2);
    fireEvent.change(input, { target: { value: 'not present' } });
    expect(screen.getByText('No people match these filters.')).toBeTruthy();
    fireEvent.click(screen.getByText('Clear list filters'));
    expect(visible()).toBe(25);
  } finally {
    capacityWeeks.length = 0;
    vi.unstubAllGlobals();
  }
});
