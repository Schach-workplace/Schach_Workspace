import { describe, expect, it, vi } from 'vitest';
import { createMeetingDecisionStore, decisionsForScope, meetingDecisionScope } from '../../../shared/communication/meetingDecisions';

describe('meeting decision lifecycle', () => {
  it('keeps accepted actions after their panel closes, suppresses duplicates and surfaces failed decisions', async () => {
    const store = createMeetingDecisionStore();
    const scope = meetingDecisionScope(['account', 'company', 'meeting', 'date']);
    const observe = store.subscribe(vi.fn());
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const current = () => true;
    const running = Array.from({ length: 4 }, (_, i) => store.run(scope, String(i), current, () => wait));
    const send = vi.fn(async () => { throw new Error('The decision could not be confirmed.'); });
    const queued = store.run(scope, 'next', current, send);
    expect(await store.run(scope, 'next', current, send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    observe();
    release();
    await Promise.all(running);
    expect(await queued).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    const result = decisionsForScope(store.snapshot(), scope);
    expect(result.pending.size).toBe(0);
    expect(result.errors.next).toBe('The decision could not be confirmed.');
    expect(decisionsForScope(store.snapshot(), meetingDecisionScope(['other account'])).errors.next).toBeUndefined();
    expect(await store.run(scope, 'next', current, async () => {})).toBe(true);
    expect(decisionsForScope(store.snapshot(), scope).errors.next).toBeUndefined();
  });

  it('checks the current account before each queued dispatch', async () => {
    const store = createMeetingDecisionStore();
    const send = vi.fn(async () => {});
    expect(await store.run('meeting:', 'guest', () => false, send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(decisionsForScope(store.snapshot(), 'meeting:').errors.guest).toMatch(/access changed/);
  });
});
