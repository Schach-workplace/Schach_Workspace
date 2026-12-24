import { useState } from "react";
import { Action, ui } from "./ConnectUI";
import { Box, Text, TextInput } from "./GluestackUI";
import { space } from "./mobileTheme";

export { useAdminAction } from "./useAdminAction";

export function AdminField({ label, value, onChange, disabled, numeric, multiline }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  numeric?: boolean;
  multiline?: boolean;
}) {
  return <Box style={{ gap: space.xs }}>
    <Text style={ui.name}>{label}</Text>
    <TextInput accessibilityLabel={label} style={ui.input} editable={!disabled}
      value={value} onChangeText={onChange} multiline={multiline}
      keyboardType={numeric ? "number-pad" : "default"} />
  </Box>;
}

export function AdminChoice<T extends string>({ label, value, onChange, options, disabled }: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const selected = options.find(option => option.value === value);
  const matches = options.filter(option => option.label.toLowerCase().includes(filter.trim().toLowerCase()));
  return <Box style={{ gap: space.xs }}>
    <Text style={ui.name}>{label}</Text>
    <Action title={selected?.label ?? "Choose"} accessibilityLabel={label + ", " + (selected?.label ?? "Choose")}
      expanded={open} disabled={disabled} onPress={() => { setOpen(!open); setFilter(""); }} />
    {open && <>
      {options.length > 10 && <AdminField label={"Search " + label.toLowerCase()} value={filter} onChange={setFilter} disabled={disabled} />}
      {!matches.length && <Text style={ui.subtitle}>No available choices.</Text>}
      {matches.map(item => <Action key={item.value} title={item.label} selected={item.value === value}
        disabled={disabled} onPress={() => { if (item.value !== value) onChange(item.value); setOpen(false); }} />)}
    </>}
  </Box>;
}

export function AdminError({ message }: { message: string }) {
  return message ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={ui.subtitle}>{message}</Text> : null;
}
