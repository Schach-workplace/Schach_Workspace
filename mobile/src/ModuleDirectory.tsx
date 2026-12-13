import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Action } from "./ConnectUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import { EmptyState, ScreenHeading, StatusNotice } from "./MobileUI";
import { overviewAvailable } from "./overviewModel";

export type ModulePath =
  | "/overview"
  | "/projects"
  | "/calendar"
  | "/workload"
  | "/planning"
  | "/goals"
  | "/growth"
  | "/knowledge"
  | "/reports"
  | "/finance"
  | "/requests"
  | "/team-requests"
  | "/company-settings"
  | "/people"
  | "/intelligence/[id]";
interface Entry {
  title: string;
  description: string;
  path: ModulePath | "/account";
  group: string;
}
const workEntries: Entry[] = [
  {
    title: "Knowledge",
    description: "Reviewed guidance, lessons and selected-source citations",
    path: "/knowledge",
    group: "Learn & grow",
  },
  {
    title: "Development",
    description: "Career competencies, learning plans and mentor feedback",
    path: "/growth",
    group: "Learn & grow",
  },
  {
    title: "Overview",
    description: "Company delivery and work needing attention",
    path: "/overview",
    group: "Plan & deliver",
  },
  {
    title: "Projects",
    description: "Initiatives, milestones and related tasks",
    path: "/projects",
    group: "Plan & deliver",
  },
  {
    title: "Calendar",
    description: "Deadlines and your upcoming agenda",
    path: "/calendar",
    group: "Plan & deliver",
  },
  {
    title: "Workload",
    description: "Recorded capacity and upcoming commitments",
    path: "/workload",
    group: "Plan & deliver",
  },
  {
    title: "Planning",
    description: "Review schedules, dependencies and conflicts",
    path: "/planning",
    group: "Plan & deliver",
  },
  {
    title: "Goals",
    description: "Measured outcomes and supporting evidence",
    path: "/goals",
    group: "Measure & manage",
  },
  {
    title: "Reports",
    description: "Delivery trends, saved reports and exports",
    path: "/reports",
    group: "Measure & manage",
  },
  {
    title: "Finance",
    description: "Expenses, budgets and financial decisions",
    path: "/finance",
    group: "Measure & manage",
  },
  {
    title: "Team requests",
    description: "Ask another team for work; set timelines for yours",
    path: "/team-requests",
    group: "Measure & manage",
  },
  {
    title: "Requests",
    description: "Review incoming work and expense requests",
    path: "/requests",
    group: "Measure & manage",
  },
  {
    title: "People",
    description: "Company members, onboarding and access",
    path: "/people",
    group: "Measure & manage",
  },
  {
    title: "Company settings",
    description: "Company details, branding, financial year and workflow",
    path: "/company-settings",
    group: "Your workspace",
  },
];
const personalEntries: Entry[] = [
  {
    title: "Local assistance history",
    description: "Your selected-source assistance jobs",
    path: "/intelligence/[id]",
    group: "Your workspace",
  },
  {
    title: "Account",
    description: "Sign-in security, devices and preferences",
    path: "/account",
    group: "Your workspace",
  },
];
const groups = [
  "Plan & deliver",
  "Measure & manage",
  "Learn & grow",
  "Your workspace",
];
export default function ModuleDirectory({
  workReady,
  role,
  onOpen,
  onAccount,
}: {
  workReady: boolean;
  role?: string;
  onOpen: (path: ModulePath) => void;
  onAccount: () => void;
}) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const term = query.trim().toLocaleLowerCase();
  const entries = [
    ...(workReady
      ? workEntries.filter(
          (e) =>
            (e.path !== "/finance" || role !== "viewer") &&
            (e.path !== "/overview" || (!!role && overviewAvailable(role))),
        )
      : []),
    ...personalEntries,
  ].filter((e) =>
    `${e.title} ${e.description} ${e.group}`.toLocaleLowerCase().includes(term),
  );
  return (
    <View style={s.directory}>
      <ScreenHeading title="Explore your workspace" />
      <View style={s.searchBlock}>
        <Text style={s.groupTitle}>Find a module</Text>
        <View style={s.searchRow}>
          <TextInput
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Search modules"
            placeholder="Search by name or activity"
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            returnKeyType="search"
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={[s.search, focused && s.focus]}
          />
          {!!query && (
            <Action title="Clear search" onPress={() => setQuery("")} />
          )}
        </View>
      </View>
      {!workReady && (
        <StatusNotice>
          Company tools appear when current company access is available.
        </StatusNotice>
      )}
      {entries.length === 0 ? (
        <EmptyState
          title="No matching modules"
          description="Try another word or clear your search."
        />
      ) : (
        groups
          .filter((group) => entries.some((entry) => entry.group === group))
          .map((group) => (
            <View key={group} style={s.group}>
              <Text accessibilityRole="header" style={s.groupTitle}>
                {group}
              </Text>
              <View style={s.card}>
                {entries
                  .filter((e) => e.group === group)
                  .map((entry, index) => (
                    <Pressable
                      key={entry.path}
                      accessibilityRole="button"
                      accessibilityLabel={entry.title}
                      accessibilityHint={entry.description}
                      onPress={() =>
                        entry.path === "/account"
                          ? onAccount()
                          : onOpen(entry.path)
                      }
                      style={({ pressed }) => [
                        s.row,
                        index > 0 && s.divider,
                        pressed && s.pressed,
                      ]}
                    >
                      <View style={s.rowBody}>
                        <Text style={s.rowTitle}>{entry.title}</Text>
                        <Text style={s.description}>{entry.description}</Text>
                      </View>
                      <Text style={s.chevron} accessible={false}>
                        ›
                      </Text>
                    </Pressable>
                  ))}
              </View>
            </View>
          ))
      )}
    </View>
  );
}
const s = StyleSheet.create({
  directory: { gap: space.lg },
  searchBlock: { gap: space.sm },
  searchRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
  },
  description: {
    fontSize: typeScale.support,
    color: colors.secondary,
    lineHeight: leading.support,
  },
  search: {
    minHeight: metrics.input,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 180,
    minWidth: 0,
    backgroundColor: colors.surface,
    padding: 14,
    borderRadius: metrics.radius,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    color: colors.text,
    fontSize: typeScale.body,
  },
  focus: { borderColor: colors.focus },
  group: { gap: 10 },
  groupTitle: {
    fontSize: typeScale.support,
    color: colors.secondary,
    fontWeight: "700",
  },
  card: {
    borderRadius: metrics.panelRadius,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  row: {
    minHeight: 76,
    padding: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowBody: { flex: 1, minWidth: 0, gap: space.xs },
  rowTitle: { fontSize: typeScale.body, fontWeight: "600", color: colors.text },
  chevron: { fontSize: 26, color: colors.secondary },
  pressed: { backgroundColor: colors.accentSoft },
});
