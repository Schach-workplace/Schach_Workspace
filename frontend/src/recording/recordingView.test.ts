import { expect, it } from 'vitest';
import { recordingView, type RecordedPerson } from './recordingView';

const person = (n: number, over: Partial<RecordedPerson> = {}): RecordedPerson => ({
  identity: `p${n}`, name: `Person ${n}`, video: false, microphone: true, speaking: false, spokeAt: 0, sharedAt: 0, ...over,
});
const people = (count: number) => Array.from({ length: count }, (_, n) => person(n));
const names = (view: ReturnType<typeof recordingView>) => view.shown.map((p) => p.identity);

it('gives everybody a place, with and without a camera', () => {
  const view = recordingView([person(0, { video: true }), person(1)]);
  expect(names(view)).toEqual(['p0', 'p1']);
  expect(view).toMatchObject({ more: 0, columns: 2, rows: 1, sharing: undefined });
});

it('has one place for one person and sixteen for sixteen', () => {
  expect(recordingView(people(1))).toMatchObject({ columns: 1, rows: 1, more: 0 });
  expect(recordingView(people(16))).toMatchObject({ columns: 4, rows: 4, more: 0 });
  expect(recordingView([])).toMatchObject({ shown: [], more: 0, rows: 1 });
});

it('says how many more there are, and keeps cameras and the last speakers', () => {
  const all = people(20);
  all[17] = person(17, { video: true });
  all[18] = person(18, { spokeAt: 5 });
  const view = recordingView(all);
  expect(view.shown).toHaveLength(15);
  expect(view.more).toBe(5);
  expect(names(view).slice(-2)).toEqual(['p17', 'p18']);
});

it('shows the newest shared screen large, with people at the side', () => {
  const all = people(6);
  all[1] = person(1, { sharedAt: 10 });
  all[4] = person(4, { sharedAt: 20, spokeAt: 9 });
  const view = recordingView(all);
  expect(view.sharing?.identity).toBe('p4');
  expect(names(view)).toEqual(['p0', 'p1', 'p4']);
  expect(view).toMatchObject({ more: 3, columns: 1, rows: 4 });
});
