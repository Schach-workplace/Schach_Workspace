import { FieldSet, FieldLegend } from '@/components/ui/field';
import { Label } from '@/components/ui/label';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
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
        <WorkspaceSelect
          value={value.deadlineMode}
          onValueChange={(selectedValue) =>
            set({ deadlineMode: selectedValue as CommitmentDraft['deadlineMode'] })
          }
        >
          <SelectOption value="all_day">All day</SelectOption>
          <SelectOption value="timed">At a specific time</SelectOption>
        </WorkspaceSelect>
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
              <WorkspaceSelect
                value={value.fold}
                onValueChange={(selectedValue) => onChange({ ...value, fold: selectedValue })}
              >
                <SelectOption value="">Select an instant</SelectOption>
                {candidates.map((candidate) => (
                  <SelectOption key={candidate} value={candidate}>
                    {candidate}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </Label>
          )}
        </>
      )}
    </FieldSet>
  );
}
