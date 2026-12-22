import { useState } from "react";
import { StyleSheet } from "react-native";
import { Pressable, Text, TextInput, Box } from "./GluestackUI";
import { Action } from "./ConnectUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import { EmptyState, FilterBar, ScreenHeading, StatusNotice } from "./MobileUI";
import { overviewAvailable } from "./overviewModel";

export type ModulePath =
  | "/(tabs)/chats"
  | "/(tabs)/my-work"
  | "/(tabs)/work"
  | "/(tabs)/project-list"
  | "/(tabs)/inbox"
  | "/calls"
  | "/overview"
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
  group: (typeof groups)[number];
}
const groups = ["Workspace", "Organisation", "Tools", "Personal"] as const;
const workEntries: Entry[] = [
  {
    title: "Chat",
    description: "Direct messages, groups and company channels",
    path: "/(tabs)/chats",
    group: "Workspace",
  },
  {
    title: "Overview",
    description: "Company delivery and work needing attention",
    path: "/overview",
    group: "Workspace",
  },
  {
    title: "My tasks",
    description: "Tasks you own or review",
    path: "/(tabs)/my-work",
    group: "Workspace",
  },
  {
    title: "All tasks",
    description: "Search and filter the tasks you can access",
    path: "/(tabs)/work",
    group: "Workspace",
  },
  {
    title: "Projects",
    description: "Initiatives, milestones and related tasks",
    path: "/(tabs)/project-list",
    group: "Workspace",
  },
  {
    title: "Team requests",
    description: "Request work from another team or review requests to yours",
    path: "/team-requests",
    group: "Workspace",
  },
  {
    title: "Calendar",
    description: "Deadlines and your upcoming agenda",
    path: "/calendar",
    group: "Workspace",
  },
  {
    title: "Workload",
    description: "Recorded capacity and upcoming commitments",
    path: "/workload",
    group: "Organisation",
  },
  {
    title: "Goals",
    description: "Measured outcomes and supporting evidence",
    path: "/goals",
    group: "Organisation",
  },
  {
    title: "Finance",
    description: "Expenses, budgets and financial decisions",
    path: "/finance",
    group: "Organisation",
  },
  {
    title: "Reports",
    description: "Delivery trends, saved reports and exports",
    path: "/reports",
    group: "Organisation",
  },
  {
    title: "People",
    description: "Company members, onboarding and access",
    path: "/people",
    group: "Organisation",
  },
  {
    title: "Inbox",
    description: "Notifications, actions and chat updates",
    path: "/(tabs)/inbox",
    group: "Tools",
  },
  {
    title: "Company settings",
    description: "Company details, branding, financial year and workflow",
    path: "/company-settings",
    group: "Tools",
  },
  {
    title: "Calls",
    description: "Start or join an audio or video call",
    path: "/calls",
    group: "Tools",
  },
  {
    title: "Planning",
    description: "Review schedules, dependencies and conflicts",
    path: "/planning",
    group: "Tools",
  },
  {
    title: "Knowledge",
    description: "Reviewed guidance, lessons and selected-source citations",
    path: "/knowledge",
    group: "Tools",
  },
  {
    title: "Development",
    description: "Career competencies, learning plans and mentor feedback",
    path: "/growth",
    group: "Tools",
  },
  {
    title: "Requests to review",
    description: "Review incoming work and expense requests",
    path: "/requests",
    group: "Tools",
  },
];
const personalEntries: Entry[] = [
  {
    title: "Local assistance history",
    description: "Your selected-source assistance jobs",
    path: "/intelligence/[id]",
    group: "Personal",
  },
  {
    title: "Account",
    description: "Sign-in security, devices and preferences",
    path: "/account",
    group: "Personal",
  },
];
const aliases: Partial<Record<Entry["path"], string>> = {
  "/(tabs)/chats": "connect conversations messaging",
  "/(tabs)/my-work": "my work assignments",
  "/people": "department directory invite employee staff",
  "/calendar": "meeting schedule",
  "/requests": "request intake",
  "/growth": "growth training",
  "/account": "profile password notifications security preferences",
  "/finance": "receipt claim reimbursement",
  "/intelligence/[id]": "AI assistant history",
};
const primaryTabs = new Set(["/(tabs)/chats", "/(tabs)/work", "/(tabs)/inbox"]);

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
  const [category, setCategory] = useState<Entry["group"] | "All">("All");
  const [categories, setCategories] = useState(false);
  const [focused, setFocused] = useState(false);
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const activeCategory = workReady ? category : "All";
  const available = [
    ...(workReady
      ? workEntries.filter(
          (e) =>
            (e.path !== "/finance" || role !== "viewer") &&
            (e.path !== "/overview" || (!!role && overviewAvailable(role))),
        )
      : []),
    ...personalEntries,
  ];
  const entries = available.filter((e) => {
    if (!terms.length && activeCategory === "All" && primaryTabs.has(e.path)) return false;
    const text = `${e.title} ${e.description} ${e.group} ${aliases[e.path] ?? ""}`.toLocaleLowerCase();
    return (activeCategory === "All" || activeCategory === e.group) &&
      terms.every((term) => text.includes(term));
  });
  return (
    <Box style={s.directory}>
      <ScreenHeading title="More" action={workReady && (
        <Action title={activeCategory === "All" ? "Categories" : activeCategory}
          expanded={categories} variant="tertiary" onPress={() => setCategories(!categories)} />
      )} />
      <Box style={s.searchBlock}>
        <Text style={s.groupTitle}>Search modules</Text>
        <Box style={s.searchRow}>
          <TextInput
            testID="more-module-search"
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
        </Box>
      </Box>
      {workReady && categories && (
        <FilterBar
          tabs
          label="Module categories"
          options={(["All", ...groups] as const).map((value) => ({
            value,
            label: value,
          }))}
          value={activeCategory}
          onChange={setCategory}
        />
      )}
      {!workReady && (
        <StatusNotice>
          Company tools appear when current company access is available.
        </StatusNotice>
      )}
      {entries.length === 0 ? (
        <EmptyState
          title="No matching modules"
          description="Try a different search or choose another category."
          action={activeCategory !== "All" && (
            <Action
              title="Clear module filters"
              onPress={() => {
                setQuery("");
                setCategory("All");
              }}
            />
          )}
        />
      ) : (
        groups
          .filter((group) => entries.some((entry) => entry.group === group))
          .map((group) => (
            <Box key={group} style={s.group}>
              {(activeCategory === "All" || terms.length > 0) && (
                <Text accessibilityRole="header" style={s.groupTitle}>
                  {group}
                </Text>
              )}
              <Box style={s.card}>
                {entries
                  .filter((e) => e.group === group)
                  .map((entry, index) => (
                    <Pressable
                      key={entry.path}
                      testID={`module-${entry.path.split("/").pop()}`}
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
                      <Box style={s.rowBody}>
                        <Text style={s.rowTitle}>{entry.title}</Text>
                        <Text style={s.description}>{entry.description}</Text>
                      </Box>
                      <Text style={s.chevron} accessible={false}>
                        ›
                      </Text>
                    </Pressable>
                  ))}
              </Box>
            </Box>
          ))
      )}
    </Box>
  );
}
const s = StyleSheet.create({
  directory: { gap: space.md },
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
  group: { gap: space.sm },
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
    minHeight: 68,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowBody: { flex: 1, minWidth: 0, gap: space.xs },
  rowTitle: { fontSize: typeScale.body, fontWeight: "600", color: colors.text },
  chevron: { fontSize: 26, color: colors.secondary },
  pressed: { backgroundColor: colors.accentSoft },
});
