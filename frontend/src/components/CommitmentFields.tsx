import { FieldSet, FieldLegend } from '@/components/ui/field';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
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
    <FieldSet>
      <FieldLegend>Commitment deadline</FieldLegend>
      <Label>
        Deadline type
        <NativeSelect
          value={value.deadlineMode}
          onChange={(event) =>
            set({ deadlineMode: event.target.value as CommitmentDraft['deadlineMode'] })
          }
        >
          <NativeSelectOption value="all_day">All day</NativeSelectOption>
          <NativeSelectOption value="timed">At a specific time</NativeSelectOption>
        </NativeSelect>
      </Label>
      <Label>
        Due date
        <Input
          type="date"
          required
          value={value.dueDate}
          onChange={(event) => set({ dueDate: event.target.value })}
        />
      </Label>
      {value.deadlineMode === 'timed' && (
        <>
          <Label>
            Due time
            <Input
              type="time"
              required
              value={value.wallTime}
              onChange={(event) => set({ wallTime: event.target.value })}
            />
          </Label>
          <Label>
            Commitment timezone
            <CommitmentTimezoneSelect
              value={value.dueTimezone}
              workspaceTimezone={workspaceTimezone}
              onChange={(dueTimezone) => set({ dueTimezone })}
            />
          </Label>
          {candidates.length === 0 && value.dueDate && (
            <p role="alert">
              Choose a valid local time and timezone. This time may fall in a daylight-saving gap.
            </p>
          )}
          {candidates.length > 1 && (
            <Label>
              Repeated time: choose offset
              <NativeSelect
                value={value.fold}
                onChange={(event) => onChange({ ...value, fold: event.target.value })}
              >
                <NativeSelectOption value="">Select an instant</NativeSelectOption>
                {candidates.map((candidate) => (
                  <NativeSelectOption key={candidate} value={candidate}>
                    {candidate}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Label>
          )}
        </>
      )}
    </FieldSet>
  );
}
