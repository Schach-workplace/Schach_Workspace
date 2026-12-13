import { describe, expect, it } from 'vitest';
import { describeActivity } from '../../../shared/taskActivity';

describe('task audit display', () => {
  it('shows the confirmed status transition from a legacy full form save', () => {
    expect(
      describeActivity(
        'task_updated',
        'Changed dependencies, description, dueAt, dueDate, dueTimezone, estimatedHours, ownerId, parentId, priority, progress, projectId, recurrence, requiresApproval, reviewerId, startDate, status, tags, title. Status: todo → in_review.',
      ),
    ).toEqual({ label: 'updated the task', detail: 'Status changed from To do to In review.' });
  });

  it('describes submitted legacy fields without treating them as confirmed changes', () => {
    expect(describeActivity('task_updated', 'Changed ownerId, requiresApproval.').detail).toBe(
      'Fields included in the save — accountable owner, independent approval requirement.',
    );
    expect(describeActivity('task_updated', 'Saved with no field changes.').detail).toBe(
      'Saved with no field changes.',
    );
  });

  it('formats old deadline changes, including a cleared deadline and a time change on the same day', () => {
    expect(
      describeActivity(
        'task_updated',
        'Changed dueDate. Deadline: 2026-12-18 → . Reason: Confirmed with the reviewer.',
      ).detail,
    ).toBe(
      'Deadline changed from 18 Dec 2026 to No deadline. Deadline change reason — Confirmed with the reviewer.',
    );
    expect(
      describeActivity(
        'task_updated',
        'Changed dueAt, dueTimezone. Deadline: 2026-12-18 → 2026-12-18. Reason: Agreed a time.',
      ).detail,
    ).toBe('Deadline details updated. Deadline change reason — Agreed a time.');
  });

  it('formats task creation, logged time and demo snapshots', () => {
    expect(
      describeActivity('task_created', 'QAR-0004: Prepare handoff; original deadline 2026-12-18.'),
    ).toEqual({
      label: 'created the task',
      detail: 'QAR-0004: Prepare handoff. Original deadline — 18 Dec 2026.',
    });
    expect(
      describeActivity('time_logged', 'Logged 1.00 hours on 2026-12-11. Checked records.'),
    ).toEqual({
      label: 'logged time',
      detail: 'Logged 1 hour on 11 Dec 2026. Checked records.',
    });
    expect(describeActivity('task_updated', 'todo → todo · 40% progress').detail).toBe(
      'Saved task details. Progress was 40%.',
    );
  });

  it.each([
    ['review_approve', 'accepted the work'],
    ['review_request_changes', 'requested changes'],
    ['owner_nudged', 'asked for an update'],
    ['comment_added', 'added a comment'],
    ['schedule_applied', 'applied the reviewed schedule'],
  ])('keeps written notes intact for %s', (action, label) => {
    const detail = 'Changed status. Status: todo → in_review.';
    expect(describeActivity(action, detail)).toEqual({ label, detail });
  });
});
