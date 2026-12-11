import { deadlineCandidates } from '../data/deadlines';
import CommitmentTimezoneSelect from './CommitmentTimezoneSelect';

export interface CommitmentDraft {
  dueDate: string;
  deadlineMode: 'all_day' | 'timed';
  wallTime: string;
  dueTimezone: string;
  fold: string;
}

export function commitmentInstant(draft: CommitmentDraft) {
  if (draft.deadlineMode === 'all_day') return '';
  const candidates = deadlineCandidates(draft.dueDate + 'T' + draft.wallTime, draft.dueTimezone);
  if (candidates.length === 1) return candidates[0];
  if (candidates.includes(draft.fold)) return draft.fold;
  throw new Error(
    candidates.length === 0
      ? 'Choose a valid local time and IANA timezone.'
      : 'Choose the offset for this repeated local time.',
  );
}

export default function CommitmentFields({
  value,
  workspaceTimezone,
  onChange,
}: {
  value: CommitmentDraft;
  workspaceTimezone: string;
  onChange: (next: CommitmentDraft) => void;
}) {
  const candidates =
    value.deadlineMode === 'timed'
      ? deadlineCandidates(value.dueDate + 'T' + value.wallTime, value.dueTimezone)
      : [];
  const set = (patch: Partial<CommitmentDraft>) => onChange({ ...value, ...patch, fold: '' });

  return (
    <fieldset>
      <legend>Commitment deadline</legend>
      <label>
        Deadline type
        <select
          value={value.deadlineMode}
          onChange={(event) =>
            set({ deadlineMode: event.target.value as CommitmentDraft['deadlineMode'] })
          }
        >
          <option value="all_day">All day</option>
          <option value="timed">At a specific time</option>
        </select>
      </label>
      <label>
        Due date
        <input
          type="date"
          required
          value={value.dueDate}
          onChange={(event) => set({ dueDate: event.target.value })}
        />
      </label>
      {value.deadlineMode === 'timed' && (
        <>
          <label>
            Due time
            <input
              type="time"
              required
              value={value.wallTime}
              onChange={(event) => set({ wallTime: event.target.value })}
            />
          </label>
          <label>
            Commitment timezone
            <CommitmentTimezoneSelect
              value={value.dueTimezone}
              workspaceTimezone={workspaceTimezone}
              onChange={(dueTimezone) => set({ dueTimezone })}
            />
          </label>
          {candidates.length === 0 && value.dueDate && (
            <p role="alert">
              Choose a valid local time and timezone. This time may fall in a daylight-saving gap.
            </p>
          )}
          {candidates.length > 1 && (
            <label>
              Repeated time: choose offset
              <select
                value={value.fold}
                onChange={(event) => onChange({ ...value, fold: event.target.value })}
              >
                <option value="">Select an instant</option>
                {candidates.map((candidate) => (
                  <option key={candidate} value={candidate}>
                    {candidate}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
    </fieldset>
  );
}
