import { WorkspaceSelect, SelectOption, SelectOptGroup } from '@/components/ui/workspace-select';
const commonTimezones = [
  'UTC',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Australia/Sydney',
];

// Some browsers still enumerate Asia/Calcutta instead of Asia/Kolkata.
// Existing values and the workspace default get their own options below.
const browserTimezones = (Intl.supportedValuesOf?.('timeZone') ?? []).filter(
  (timezone) => timezone !== 'Asia/Calcutta',
);

export default function CommitmentTimezoneSelect({
  value,
  workspaceTimezone,
  onChange,
}: {
  value: string;
  workspaceTimezone: string;
  onChange: (timezone: string) => void;
}) {
  const selected = value || workspaceTimezone;
  const primary = new Set([workspaceTimezone, selected, ...commonTimezones].filter(Boolean));
  const other = browserTimezones.filter((timezone) => !primary.has(timezone));

  return (
    <WorkspaceSelect
      required
      value={selected}
      onValueChange={(selectedValue) => onChange(selectedValue)}
    >
      {[...primary].map((timezone) => (
        <SelectOption key={timezone} value={timezone}>
          {timezone}
        </SelectOption>
      ))}
      {other.length > 0 && (
        <SelectOptGroup label="Other timezones">
          {other.map((timezone) => (
            <SelectOption key={timezone} value={timezone}>
              {timezone}
            </SelectOption>
          ))}
        </SelectOptGroup>
      )}
    </WorkspaceSelect>
  );
}
