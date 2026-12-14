import { FieldSet } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import type { MembershipDefaults, PeopleContext } from '../data/people';
import { Field } from './UI';
const roleLabels: Record<string, string> = {
  founder: 'Founder',
  ceo: 'CEO',
  admin: 'Company admin',
  finance: 'Finance',
  head: 'Department head',
  manager: 'Manager',
  member: 'Member',
  viewer: 'Viewer',
};
export default function PeopleMembershipFields({
  value,
  onChange,
  context,
  disabled = false,
}: {
  value: MembershipDefaults;
  onChange: (next: MembershipDefaults) => void;
  context?: PeopleContext;
  disabled?: boolean;
}) {
  const set = (key: keyof MembershipDefaults, v: string | number) =>
    onChange({ ...value, [key]: v });
  return (
    <FieldSet className="form-grid plain-fieldset people-membership">
      <Field label="Company role">
        <NativeSelect
          disabled={disabled}
          value={value.role}
          onChange={(e) => set('role', e.target.value)}
        >
          {disabled || !context ? (
            <NativeSelectOption value={value.role}>Checking selected role…</NativeSelectOption>
          ) : (
            context.roles.map((r) => (
              <NativeSelectOption key={r} value={r}>
                {roleLabels[r] ?? r}
              </NativeSelectOption>
            ))
          )}
        </NativeSelect>
      </Field>
      <Field label="Department">
        <NativeSelect
          disabled={disabled}
          value={value.departmentId}
          onChange={(e) => set('departmentId', e.target.value)}
        >
          {disabled || !context ? (
            <NativeSelectOption value={value.departmentId}>
              Checking selected department…
            </NativeSelectOption>
          ) : (
            <>
              <NativeSelectOption value="">No department</NativeSelectOption>
              {context?.departments.map((d) => (
                <NativeSelectOption key={d.id} value={d.id}>
                  {d.name}
                </NativeSelectOption>
              ))}
            </>
          )}
        </NativeSelect>
      </Field>
      <Field label="Reporting manager">
        <NativeSelect
          disabled={disabled}
          value={value.managerId}
          onChange={(e) => set('managerId', e.target.value)}
        >
          {disabled || !context ? (
            <NativeSelectOption value={value.managerId}>
              Checking selected manager…
            </NativeSelectOption>
          ) : (
            <>
              <NativeSelectOption value="">No manager</NativeSelectOption>
              {context?.people
                .filter((p) => p.active)
                .map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.name} · {p.role}
                  </NativeSelectOption>
                ))}
            </>
          )}
        </NativeSelect>
      </Field>
      <Field label="Title">
        <Input value={value.title} maxLength={160} onChange={(e) => set('title', e.target.value)} />
      </Field>
      <Field label="Weekly capacity">
        <Input
          type="number"
          min={0}
          max={168}
          value={value.capacityHours}
          onChange={(e) => set('capacityHours', Number(e.target.value))}
        />
      </Field>
    </FieldSet>
  );
}
