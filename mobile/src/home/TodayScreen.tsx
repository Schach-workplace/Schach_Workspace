import { useEffect, useMemo, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet } from "react-native";
import { router } from "expo-router";
import { Action } from "../ConnectUI";
import { Box, Text } from "../GluestackUI";
import { EmptyState, RecordCard, SectionHeading, mobileUI } from "../MobileUI";
import { colors, leading, space, typeScale } from "../mobileTheme";
import { taskDueLabel } from "../workDates";
import { workFocusReasons } from "../workFocus";
import { taskStatus } from "../taskPresentation";
import type { WorkData, WorkTask } from "../Workspace";
import WorkspaceNextAction from "../WorkspaceNextAction";
import { dailyWork } from "./dailyWorkModel";

export default function TodayScreen({ work, refreshing, onRefresh }: {
  work: WorkData;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(tick);
  }, []);
  const { mine, reviews, issues, claims, zone, view } = useMemo(() => dailyWork(work, now), [work, now]);
  const company = work.company.id;
  const viewer = work.me.role === "viewer";
  const claim = claims[0];
  const next = claim ? undefined : reviews[0] ?? mine[0];
  const date = new Intl.DateTimeFormat("en-IN", {
    weekday: "long", day: "numeric", month: "long", timeZone: zone,
  }).format(now);
  function context(task: WorkTask) {
    const reasons = workFocusReasons(task, work.me.id, zone, now)
      .filter(r => r !== "Your open work" && r !== "Awaiting review");
    return [...reasons, taskDueLabel(task, zone)].join(" · ");
  }
  function group(title: string, tasks: WorkTask[], path: "/(tabs)/my-work" | "/overview") {
    const rows = tasks.filter(t => t !== next);
    if (!rows.length) return null;
    return (
      <Box>
        <SectionHeading title={title} />
        {rows.slice(0, 3).map(task => (
          <RecordCard key={task.id} title={task.title} label={task.title}
            status={taskStatus(task.status).label} statusTone={taskStatus(task.status).tone}
            detail={context(task)} reference={task.code} onPress={() => router.push({
              pathname: "/task/[id]", params: { company, id: task.id },
            })} />
        ))}
        {rows.length > 3 && <Action title={path === "/overview" ? "See overview" : "See my tasks"}
          variant="tertiary" onPress={() => router.push({ pathname: path, params: { company } })} />}
      </Box>
    );
  }
  return (
    <ScrollView contentContainerStyle={s.body} testID="workspace-today"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      <Box style={s.heading}>
        <Box style={s.day}>
          <Text style={mobileUI.eyebrow}>{date}</Text>
          <Text accessibilityRole="header" style={s.today}>Today</Text>
        </Box>
        {!viewer && view !== "finance" && (
          <Action title="New task" onPress={() => router.push({
            pathname: "/(tabs)/work", params: { company, create: "1" },
          })} />
        )}
      </Box>
      {viewer && <Text style={mobileUI.secondary}>Read-only access</Text>}
      {next || claim ? (
        <WorkspaceNextAction company={company} task={next} claim={claim} review={next?.status === "in_review"}
          detail={next ? context(next) : "Check the amount and supporting documents."} />
      ) : !issues.length && (
        <EmptyState title={viewer ? "No blocked or overdue tasks" : "Nothing needs your attention"}
          description="Check your calendar for upcoming meetings and deadlines." />
      )}
      <Box style={s.links}>
        {view === "finance" && <Action title={claims.length ? `Finance (${claims.length} submitted)` : "Finance"}
          onPress={() => router.push({ pathname: "/finance", params: { company } })} />}
        {view === "overview" && <Action title="Overview" onPress={() => router.push({
          pathname: "/overview", params: { company },
        })} />}
        <Action title="Projects" onPress={() => router.push({ pathname: "/(tabs)/project-list", params: { company } })} />
        <Action title="Calendar" onPress={() => router.push({ pathname: "/calendar", params: { company } })} />
        {view === "overview" && <Action title="Workload" onPress={() => router.push({
          pathname: "/workload", params: { company },
        })} />}
      </Box>
      {group("Waiting for your review", reviews, "/(tabs)/my-work")}
      {group(next && mine.includes(next) ? "More of my work" : "My work", mine, "/(tabs)/my-work")}
      {group("Blocked or overdue", issues, "/overview")}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  body: { paddingVertical: space.xl, gap: space.md },
  heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  day: { flexGrow: 1, gap: space.xs },
  today: { fontSize: typeScale.display, lineHeight: leading.display, color: colors.text, fontWeight: "700" },
  links: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
