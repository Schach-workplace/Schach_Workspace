import { capacityValid, type CapacityDraft } from "./peopleCapacity";
import PeopleProjection from "./PeopleProjection";
import { useState } from "react";
import { FlatList } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import {
  sessionEffectCopy,
  type MembershipDefaults,
  type PeopleContext,
  type SessionEffect as Effect,
} from "./people";
import { copy as copyStyle } from "./copy";
import { colors, leading, space, typeScale } from "./mobileTheme";
export function PeopleField({
  label,
  value,
  onChange,
  disabled = false,
  numeric = false,
  multiline = false,
  email = false,
  identifier = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  numeric?: boolean;
  multiline?: boolean;
  email?: boolean;
  identifier?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Box style={{ gap: space.xs, paddingVertical: space.xs }}>
      <Text
        style={{
          color: colors.text,
          fontSize: typeScale.support,
          lineHeight: leading.support,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
      <TextInput
        placeholderTextColor={colors.secondary}
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        keyboardType={
          numeric ? "decimal-pad" : email ? "email-address" : "default"
        }
        autoCapitalize={email || identifier ? "none" : "sentences"}
        autoComplete={email ? "email" : undefined}
        autoCorrect={email || identifier ? false : undefined}
        multiline={multiline}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          ui.input,
          { marginVertical: 0 },
          focused && { borderColor: colors.focus },
          disabled && { backgroundColor: colors.surfaceMuted },
        ]}
      />
    </Box>
  );
}
export function PeopleChoice({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: { id: string; name: string }[];
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [triggerHeight, setTriggerHeight] = useState(0);
  return (
    <>
      <Box
        onLayout={(e) => {
          if (!disabled) setTriggerHeight(e.nativeEvent.layout.height);
        }}
        style={
          disabled && triggerHeight > 0
            ? { height: triggerHeight, overflow: "hidden" }
            : undefined
        }
      >
        <Action
          title={
            label +
            ": " +
            ((!disabled
              ? options.find((x) => x.id === value)?.name
              : undefined) ??
              (disabled ? "Checking" : "Choose a current option"))
          }
          disabled={disabled}
          expanded={open}
          onPress={() => {
            setQuery("");
            setOpen(true);
          }}
        />
      </Box>
      {open && (
        <Sheet title={label} scroll={false} onClose={() => setOpen(false)}>
          <PeopleField
            label={"Find " + label.toLowerCase()}
            value={query}
            onChange={setQuery}
          />
          <Box style={copyStyle.stack}>
            <PeopleProjection current={!disabled}>
              <FlatList
                data={options.filter((o) =>
                  o.name.toLowerCase().includes(query.toLowerCase()),
                )}
                keyExtractor={(o) => o.id}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item }) => (
                  <Action
                    disabled={disabled}
                    title={item.name}
                    selected={item.id === value}
                    onPress={() => {
                      onChange(item.id);
                      setOpen(false);
                    }}
                  />
                )}
              />
            </PeopleProjection>
            {disabled && (
              <Text
                accessibilityLiveRegion="polite"
                style={{ position: "absolute", top: 0, left: 0, right: 0 }}
              >
                Checking current options…
              </Text>
            )}
          </Box>
        </Sheet>
      )}
    </>
  );
}
export function PeopleMembershipFields({
  value,
  onChange,
  context,
  disabled = false,
  authoredDisabled = false,
}: {
  value: MembershipDefaults & CapacityDraft;
  onChange: (v: MembershipDefaults & CapacityDraft) => void;
  context?: PeopleContext;
  disabled?: boolean;
  authoredDisabled?: boolean;
}) {
  const set = (k: keyof MembershipDefaults, v: string | number) =>
    onChange({ ...value, [k]: v });
  return (
    <Box style={copyStyle.stack}>
      <PeopleChoice
        label="Company role"
        value={value.role}
        options={context?.roles.map((r) => ({ id: r, name: r })) ?? []}
        onChange={(v) => set("role", v)}
        disabled={disabled}
      />
      <PeopleChoice
        label="Department"
        value={value.departmentId}
        options={
          context
            ? [{ id: "", name: "No department" }, ...context.departments]
            : []
        }
        onChange={(v) => set("departmentId", v)}
        disabled={disabled}
      />
      <PeopleChoice
        label="Reporting manager"
        value={value.managerId}
        options={
          context
            ? [
                { id: "", name: "No manager" },
                ...context.people.filter((p) => p.active).map((p) => ({
                  id: p.id, name: [p.name, p.employeeId || p.email].filter(Boolean).join(" · "),
                })),
              ]
            : []
        }
        onChange={(v) => set("managerId", v)}
        disabled={disabled}
      />
      <PeopleField
        disabled={authoredDisabled}
        label="Title"
        value={value.title}
        onChange={(v) => set("title", v)}
      />
      <PeopleField
        disabled={authoredDisabled}
        label="Weekly capacity"
        value={value.capacityInput ?? String(value.capacityHours)}
        onChange={(capacityInput) =>
          onChange({
            ...value,
            capacityInput,
            capacityHours: capacityValid({ capacityInput })
              ? Number(capacityInput)
              : value.capacityHours,
          })
        }
        numeric
      />
      {!capacityValid(value) && (
        <Text style={copyStyle.text}>
          Enter complete weekly hours from 0 to 168.
        </Text>
      )}
    </Box>
  );
}
export function SessionEffect({ effect }: { effect?: Effect }) {
  return (
    <Text style={copyStyle.text}>
      {effect?.reauthenticate
        ? sessionEffectCopy
        : "This attestation does not change account sessions."}
    </Text>
  );
}

export function DiscardPeopleAttempt({
  onDiscard,
  disabled = false,
}: {
  onDiscard: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Action
        title="Discard submitted recovery request"
        disabled={disabled}
        onPress={() => setOpen(true)}
      />
      {open && (
        <Sheet
          title="Inspect current records first"
          onClose={() => setOpen(false)}
        >
          <Text style={copyStyle.text}>
            The original submission may already have succeeded. Check current
            People records before discarding its exact recovery request.
          </Text>
          <Action
            title="I inspected current records — discard recovery request"
            onPress={() => {
              onDiscard();
              setOpen(false);
            }}
          />
          <Action
            title="Keep recovery request"
            onPress={() => setOpen(false)}
          />
        </Sheet>
      )}
    </>
  );
}
