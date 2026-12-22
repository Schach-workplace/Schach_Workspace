import type { ReactNode } from "react";
import { StyleSheet, type ViewProps } from "react-native";
import { Alert, Box, Pressable, Text } from "./GluestackUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";

// Presentation only. Callers own authorization, data selection and mutations.
export function ScreenHeading({
  title,
  description,
  action,
  eyebrow,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <Box testID="screen-heading" style={mobileUI.headingBlock}>
      {!!eyebrow && <Text style={mobileUI.eyebrow}>{eyebrow}</Text>}
      <Box style={mobileUI.headingRow}>
        <Text accessibilityRole="header" style={mobileUI.heading}>
          {title}
        </Text>
        {action}
      </Box>
      {!!description && <Text tone="muted" style={mobileUI.secondary}>{description}</Text>}
    </Box>
  );
}
export function Surface({
  children,
  onLayout,
}: {
  children: ReactNode;
  onLayout?: ViewProps["onLayout"];
}) {
  return (
    <Box style={mobileUI.surface} onLayout={onLayout}>
      {children}
    </Box>
  );
}
export function SectionHeading({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <Box style={mobileUI.sectionHeading}>
      <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
        {title}
      </Text>
      {!!description && <Text style={mobileUI.secondary}>{description}</Text>}
    </Box>
  );
}
export function FilterBar<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  tabs = false,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  tabs?: boolean;
}) {
  return (
    <Box style={mobileUI.filterBlock}>
      {!tabs && <Text style={mobileUI.filterLabel}>{label}</Text>}
      <Box
        style={mobileUI.filters}
        accessibilityRole={tabs ? "tablist" : undefined}
        accessibilityLabel={tabs ? label : undefined}
      >
        {options.map((o) => (
          <Pressable
            key={o.value}
            accessibilityRole={tabs ? "tab" : "button"}
            accessibilityLabel={o.label}
            accessibilityState={{ selected: o.value === value, disabled }}
            disabled={disabled}
            onPress={() => onChange(o.value)}
            style={({ pressed }) => [
              mobileUI.filter,
              o.value === value && mobileUI.activeFilter,
              pressed && mobileUI.pressed,
              disabled && mobileUI.disabledFilter,
            ]}
          >
            <Text
              style={[
                mobileUI.filterText,
                o.value === value && mobileUI.activeFilterText,
              ]}
            >
              {o.label}
            </Text>
          </Pressable>
        ))}
      </Box>
    </Box>
  );
}
export function RecordCard({
  title,
  label,
  detail,
  status,
  onPress,
  trailing,
  statusTone,
  reference,
  accessibilityHint,
}: {
  title: string;
  label: string;
  detail?: string;
  status?: string;
  trailing?: string;
  statusTone?: StatusTone;
  reference?: string;
  accessibilityHint?: string;
  onPress: () => void;
}) {
  const badge = status && (statusTone ? (
    <StatusBadge label={status} tone={statusTone} />
  ) : (
    <Text style={mobileUI.eyebrow}>{status.replaceAll("_", " ")}</Text>
  ));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={
        accessibilityHint ??
        [status?.replaceAll("_", " "), reference, detail, trailing].filter(Boolean).join(". ")
      }
      onPress={onPress}
      style={({ pressed }) => [mobileUI.record, pressed && mobileUI.pressed]}
    >
      <Box style={mobileUI.recordBody}>
        {reference ? (
          <Box style={mobileUI.recordTop}>
            {badge || null}
            <Text style={mobileUI.recordReference}>{reference}</Text>
          </Box>
        ) : badge || null}
        <Text style={mobileUI.recordTitle}>{title}</Text>
        {!!detail && <Text style={mobileUI.secondary}>{detail}</Text>}
        {!!trailing && <Text style={mobileUI.amount}>{trailing}</Text>}
      </Box>
      <Text accessible={false} style={mobileUI.chevron}>
        ›
      </Text>
    </Pressable>
  );
}
type StatusTone = "neutral" | "accent" | "success" | "error" | "warning" | "info";
const badgeColors = {
  warning: { background: colors.warningSurface, text: colors.warning },
  info: { background: colors.infoSurface, text: colors.focus },
  neutral: { background: colors.surfaceMuted, text: colors.secondary },
  accent: { background: colors.accentSoft, text: colors.accent },
  success: { background: colors.successSurface, text: colors.success },
  error: { background: colors.errorSurface, text: colors.error },
} as const;

export function StatusBadge({ label, tone }: { label: string; tone: StatusTone }) {
  const palette = badgeColors[tone];
  return (
    <Text style={[
      mobileUI.statusBadge,
      { color: palette.text, backgroundColor: palette.background },
    ]}>
      {label}
    </Text>
  );
}
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Box style={mobileUI.empty}>
      <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
        {title}
      </Text>
      <Text style={mobileUI.secondary}>{description}</Text>
      {action}
    </Box>
  );
}
export function StatusNotice({
  children,
  tone = "neutral",
  action,
}: {
  children: ReactNode;
  tone?: "neutral" | "error" | "success";
  action?: ReactNode;
}) {
  return (
    <Alert
      role="none"
      style={[
        mobileUI.notice,
        tone === "error" && mobileUI.errorNotice,
        tone === "success" && mobileUI.successNotice,
      ]}
    >
      <Alert.Text
        accessibilityRole={tone === "error" ? "alert" : undefined}
        accessibilityLiveRegion={tone === "error" ? "assertive" : "polite"}
        style={[
          mobileUI.noticeText,
          tone === "error" && mobileUI.errorText,
          tone === "success" && mobileUI.successText,
        ]}
      >
        {children}
      </Alert.Text>
      {action}
    </Alert>
  );
}
export const mobileUI = StyleSheet.create({
  headingBlock: {
    flexShrink: 0,
    minWidth: 0,
    maxWidth: "100%",
    gap: space.sm,
    paddingTop: space.sm,
    paddingBottom: space.sm,
  },
  headingRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  heading: {
    fontSize: typeScale.heading,
    fontWeight: "700",
    color: colors.text,
    lineHeight: leading.heading,
    letterSpacing: -0.6,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "100%",
  },
  eyebrow: {
    fontSize: typeScale.meta,
    fontWeight: "700",
    color: colors.accent,
    lineHeight: 20,
  },
  secondary: {
    fontSize: typeScale.body,
    color: colors.secondary,
    lineHeight: leading.body,
    flexShrink: 1,
  },
  surface: {
    backgroundColor: colors.surface,
    borderRadius: metrics.panelRadius,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 12,
    marginVertical: 6,
  },
  sectionHeading: { gap: 4, paddingTop: 16, paddingBottom: 8 },
  sectionTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: colors.text,
    lineHeight: 26,
  },
  filterBlock: { gap: space.xs, paddingVertical: space.xs },
  filterLabel: {
    fontSize: typeScale.meta,
    fontWeight: "600",
    color: colors.secondary,
  },
  filters: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    paddingVertical: space.xs,
  },
  filter: {
    minHeight: metrics.touch,
    minWidth: metrics.touch,
    maxWidth: "100%",
    flexShrink: 1,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    justifyContent: "center",
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    backgroundColor: colors.surface,
  },
  activeFilter: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  filterText: {
    fontSize: typeScale.support,
    color: colors.secondary,
    fontWeight: "600",
    flexShrink: 1,
  },
  activeFilterText: { color: colors.accent },
  disabledFilter: { backgroundColor: colors.surfaceMuted },
  record: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: metrics.radius,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginVertical: 6,
    minHeight: metrics.touch,
  },
  recordBody: { flex: 1, minWidth: 0, gap: 6 },
  recordTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  recordReference: { flexShrink: 1, color: colors.secondary, fontSize: typeScale.meta, lineHeight: leading.meta, fontVariant: ["tabular-nums"] },
  statusBadge: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: space.sm,
    fontSize: typeScale.meta,
    lineHeight: leading.meta,
    fontWeight: "600",
    overflow: "hidden",
  },
  recordTitle: {
    fontSize: typeScale.record,
    color: colors.text,
    fontWeight: "600",
    lineHeight: 25,
  },
  amount: {
    fontSize: typeScale.title,
    color: colors.text,
    fontWeight: "700",
    lineHeight: 30,
    fontVariant: ["tabular-nums"],
  },
  chevron: { fontSize: 28, color: colors.secondary },
  empty: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: metrics.panelRadius,
    padding: 24,
    gap: 8,
    marginVertical: 16,
  },
  listContent: { paddingBottom: 24 },
  tools: { gap: 8 },
  pressed: { backgroundColor: colors.accentSoft },
  notice: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: metrics.radius,
    padding: space.lg,
    gap: space.sm,
  },
  noticeText: {
    fontSize: typeScale.support,
    lineHeight: leading.support,
    color: colors.secondary,
  },
  errorNotice: { backgroundColor: colors.errorSurface },
  errorText: { color: colors.error },
  successNotice: { backgroundColor: colors.successSurface },
  successText: { color: colors.success },
});
