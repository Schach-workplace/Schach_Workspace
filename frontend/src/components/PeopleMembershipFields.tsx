import { FieldSet } from '@/components/ui/field';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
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
        <WorkspaceSelect
          disabled={disabled}
          value={value.role}
          onValueChange={(selectedValue) => set('role', selectedValue)}
        >
          {disabled || !context ? (
            <SelectOption value={value.role}>Checking selected role…</SelectOption>
          ) : (
            context.roles.map((r) => (
              <SelectOption key={r} value={r}>
                {roleLabels[r] ?? r}
              </SelectOption>
            ))
          )}
        </WorkspaceSelect>
      </Field>
      <Field label="Department">
        <WorkspaceSelect
          disabled={disabled}
          value={value.departmentId}
          onValueChange={(selectedValue) => set('departmentId', selectedValue)}
        >
          {disabled || !context ? (
            <SelectOption value={value.departmentId}>Checking selected department…</SelectOption>
          ) : (
            <>
              <SelectOption value="">No department</SelectOption>
              {context?.departments.map((d) => (
                <SelectOption key={d.id} value={d.id}>
                  {d.name}
                </SelectOption>
              ))}
            </>
          )}
        </WorkspaceSelect>
      </Field>
      <Field label="Reporting manager">
        <WorkspaceSelect
          disabled={disabled}
          value={value.managerId}
          onValueChange={(selectedValue) => set('managerId', selectedValue)}
        >
          {disabled || !context ? (
            <SelectOption value={value.managerId}>Checking selected manager…</SelectOption>
          ) : (
            <>
              <SelectOption value="">No manager</SelectOption>
              {context?.people
                .filter((p) => p.active)
                .map((p) => (
                  <SelectOption key={p.id} value={p.id}>
                    {p.name} · {p.role}
                  </SelectOption>
                ))}
            </>
          )}
        </WorkspaceSelect>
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
