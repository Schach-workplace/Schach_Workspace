import {
  RecordCard,
  ScreenHeading,
  SectionHeading,
  StatusBadge,
  StatusNotice,
  mobileUI,
} from "./MobileUI";
import { useRef, useState, useEffect } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { router } from "expo-router";
import { Page, useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import {
  overview,
  overviewAvailable,
  percent,
  type OverviewSource,
} from "./overviewModel";
import { formatWorkDate } from "./workDates";
import { describeActivity } from "../../shared/taskActivity";

const pulseDate = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });

// Read-only mobile Overview. It summarizes the current bootstrap and scoped
// task pages already loaded by the workspace (the same /bootstrap + /tasks
// reads the browser Overview uses) and never writes.
export default function OverviewScreen() {
  const w = useWorkspace();
  const { width, fontScale } = useWindowDimensions();
  const readableWidth = (Math.min(width, metrics.maxContent) - 2 * metrics.gutter) / fontScale;
  const columns = readableWidth >= 680 ? 4 : readableWidth >= 300 ? 2 : 1;
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function refresh() {
    setRefreshing(true);
    setError("");
    try {
      await w.refresh("all");
    } catch (e) {
      if (alive.current)
        setError((e as Error).message || "Unable to refresh the overview.");
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }
  const source = w.work as unknown as OverviewSource | null;
  const body = () => {
    if (!source)
      return (
        <Text style={ui.subtitle} accessibilityRole="progressbar">
          Loading the current company overview…
        </Text>
      );
    if (!overviewAvailable(source.me.role))
      return (
        <View style={mobileUI.surface}>
          <Text style={ui.body}>
            The company overview is available to leadership roles. Your own
            commitments are in Work.
          </Text>
        </View>
      );
    const v = overview(source);
    const person = (id: string) =>
      source.people.find((p) => p.id === id)?.name ?? "Company member";
    const max = Math.max(1, ...v.pulse.map((d) => d.accepted));
    const tones = {
      open: { ink: colors.accent, surface: colors.accentSoft },
      overdue: v.focus.overdue.length ? { ink: colors.error, surface: colors.errorSurface } : undefined,
      review: v.focus.review.length ? { ink: colors.warning, surface: colors.accentSoft } : undefined,
      "on-time": v.cards[3].progress === 100 ? { ink: colors.success, surface: colors.successSurface } : undefined,
    };
    return (
      <>
        <View style={styles.kpis}>
          {Array.from({ length: v.cards.length / columns }, (_, row) => (
            <View key={row} style={styles.kpiRow} testID="overview-kpi-row">
              {v.cards.slice(row * columns, (row + 1) * columns).map((card) => {
                const tone = tones[card.id];
                return (
                  <View
                    key={card.id}
                    style={[styles.kpi, tone && { backgroundColor: tone.surface }]}
                    accessible
                    accessibilityLabel={`${card.title}: ${card.value === "—" ? "No data" : card.value}. ${card.detail}`}
                  >
                    <View style={styles.kpiHeading}>
                      <Text style={styles.kpiLabel}>{card.title}</Text>
                      <View style={[styles.kpiMarker, { backgroundColor: tone?.ink ?? colors.controlBorder }]} />
                    </View>
                    <Text style={[styles.kpiValue, tone && { color: tone.ink }]}>{card.value}</Text>
                    <Text style={styles.kpiDetail}>{card.detail}</Text>
                    {card.id === "on-time" && card.progress !== undefined && (
                      <View style={[styles.track, styles.kpiTrack]}>
                        <View style={[styles.fill, { width: `${card.progress}%`, backgroundColor: tone?.ink ?? colors.accent }]} />
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          ))}
        </View>
        <View style={mobileUI.surface}>
          <SectionHeading
            title="Needs attention"
            description={
              v.attention.length
                ? `${v.attention.length} ${v.attention.length === 1 ? "task needs" : "tasks need"} a decision, support or a new plan.`
                : undefined
            }
          />
          {v.attention.slice(0, 8).map((t) => (
            <RecordCard
              key={t.id}
              title={t.title}
              label={`Open task ${t.title}`}
              status={t.status}
              detail={
                person(t.ownerId) + (t.dueDate ? " · due " + formatWorkDate(t.dueDate) : "")
              }
              onPress={() =>
                router.push({
                  pathname: "/task/[id]",
                  params: { id: t.id, company: w.company },
                })
              }
            />
          ))}
          {v.attention.length === 0 && (
            <Text style={ui.subtitle}>Nothing needs attention right now.</Text>
          )}
        </View>
        <View style={mobileUI.surface}>
          <SectionHeading
            title="Delivery pulse"
            description="Accepted work over the last 7 days"
          />
          {v.pulse.map((d) => (
            <View
              key={d.day}
              style={styles.pulseRow}
              accessible
              accessibilityLabel={`${formatWorkDate(d.day)}: ${d.accepted} accepted`}
            >
              <Text style={styles.pulseDate}>{pulseDate.format(new Date(`${d.day}T12:00:00Z`))}</Text>
              <View style={[styles.track, styles.pulseTrack]}>
                {d.accepted > 0 && (
                  <View style={[styles.fill, { width: `${(d.accepted / max) * 100}%` }]} />
                )}
              </View>
              <Text style={styles.pulseCount}>{d.accepted}</Text>
            </View>
          ))}
        </View>
        <View style={mobileUI.surface} testID="overview-departments">
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Across departments
          </Text>
          <View>
            {v.departments.map((d) => (
              <View key={d.id} style={styles.summaryRow} accessible
                accessibilityLabel={`${d.name}. ${d.open} open, ${d.overdue} overdue, ${d.accepted} of ${d.total} accepted.`}
              >
                <Text style={styles.rowTitle}>{d.name}</Text>
                <View style={styles.badges}>
                  <StatusBadge label={`${d.open} open`} tone="neutral" />
                  <StatusBadge label={`${d.overdue} overdue`} tone={d.overdue ? "error" : "neutral"} />
                  <StatusBadge label={`${d.accepted}/${d.total} accepted`} tone="neutral" />
                </View>
              </View>
            ))}
            {v.departments.length === 0 && (
              <Text style={ui.subtitle}>No departments are visible yet.</Text>
            )}
          </View>
        </View>
        <View style={mobileUI.surface} testID="overview-projects">
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Project health
          </Text>
          <View>
            {v.projects.map((p) => {
              const name = p.name.trim();
              const progress = percent(p.accepted, p.total);
              const risk = `${p.risk} ${p.risk === 1 ? "task needs" : "tasks need"} attention`;
              const status = p.risk ? risk : p.total ? "No flagged work" : "No tasks yet";
              const accepted = `${p.accepted} of ${p.total} accepted`;
              return (
                <View key={p.id} style={styles.summaryRow} accessible
                  accessibilityLabel={`${name}. ${status}.${p.total ? ` ${accepted}, ${progress} percent.` : ""}`}
                >
                  <View style={styles.projectHeading}>
                    <Text style={[styles.rowTitle, styles.projectTitle]}>{name}</Text>
                    <StatusBadge label={status} tone={p.risk ? "error" : p.total ? "success" : "neutral"} />
                  </View>
                  {p.total > 0 && (
                    <>
                      <View style={styles.projectMeta}>
                        <Text style={styles.kpiDetail}>{accepted}</Text>
                        <Text style={styles.projectPercent}>{progress}%</Text>
                      </View>
                      <View style={[styles.track, styles.projectTrack]}>
                        <View style={[styles.fill, { width: `${progress}%` }, progress === 100 && styles.completeFill]} />
                      </View>
                    </>
                  )}
                </View>
              );
            })}
            {v.projects.length === 0 && (
              <Text style={ui.subtitle}>No active projects.</Text>
            )}
          </View>
        </View>
        <View style={mobileUI.surface} testID="overview-activity">
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Latest activity
          </Text>
          <View>
            {v.activities.map((a, index) => {
              const { label, detail } = describeActivity(a.action, a.detail);
              const displayDetail = detail.trim();
              const repeatsAction = displayDetail.replace(/\.$/, "").toLowerCase() === label.toLowerCase();
              const hasLaterRow = index < v.activities.length - 1;
              return (
                <View key={a.id} style={styles.activityRow}>
                  <View style={styles.activityRail} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                    <View style={styles.activityDot} />
                    {hasLaterRow && <View style={styles.activityStem} />}
                  </View>
                  <View style={[styles.activityEntry, hasLaterRow && styles.activitySpacing]}>
                    <Text style={styles.rowTitle}>{`${person(a.userId)} ${label}`}</Text>
                    <Text style={styles.kpiDetail}>{formatWorkDate(a.createdAt, source.company.timezone)}</Text>
                    {!!displayDetail && !repeatsAction && <Text style={mobileUI.secondary}>{displayDetail}</Text>}
                  </View>
                </View>
              );
            })}
            {v.activities.length === 0 && (
              <Text style={ui.subtitle}>No recent activity is visible.</Text>
            )}
          </View>
        </View>
      </>
    );
  };
  return (
    <Page scroll={false}>
      <ScrollView
        testID="overview-scroll"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
          />
        }
      >
        <ScreenHeading
          title="Overview"
          description="Delivery health and work that needs attention."
        />
        {!!error && (
          <StatusNotice
            tone="error"
            action={<Action title="Retry overview" onPress={() => void refresh()} />}
          >
            {error}
          </StatusNotice>
        )}
        {body()}
      </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: space.xl, gap: space.md },
  kpis: { gap: space.md },
  kpiRow: { flexDirection: "row", gap: space.md },
  kpi: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
    padding: space.lg,
    borderRadius: metrics.panelRadius,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  kpiHeading: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  kpiLabel: { flex: 1, color: colors.text, fontSize: typeScale.support, lineHeight: leading.support, fontWeight: "700" },
  kpiMarker: { width: 8, height: 8, marginTop: 6, borderRadius: 4 },
  kpiValue: { color: colors.text, fontSize: typeScale.display, fontWeight: "700", fontVariant: ["tabular-nums"] },
  kpiDetail: { color: colors.secondary, fontSize: typeScale.meta, lineHeight: leading.meta },
  track: { borderRadius: space.xs, backgroundColor: colors.surfaceMuted, overflow: "hidden" },
  kpiTrack: { height: 5, marginTop: space.xs, backgroundColor: colors.border },
  fill: { height: "100%", borderRadius: space.xs, backgroundColor: colors.accent },
  pulseRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 22 },
  pulseDate: { flexBasis: 56, flexShrink: 1, fontSize: typeScale.meta, color: colors.secondary },
  pulseTrack: { flex: 1, minWidth: 0, height: 8 },
  pulseCount: { minWidth: space.xl, flexShrink: 1, fontSize: typeScale.meta, fontVariant: ["tabular-nums"], fontWeight: "600", color: colors.text, textAlign: "right" },
  summaryRow: { borderTopWidth: 1, borderColor: colors.border, paddingVertical: space.md, gap: space.sm },
  rowTitle: { color: colors.text, fontSize: typeScale.body, lineHeight: leading.body, fontWeight: "700" },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  projectHeading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  projectTitle: { flexGrow: 1, flexBasis: 144, maxWidth: "100%" },
  projectMeta: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: space.xs },
  projectPercent: { color: colors.text, fontSize: typeScale.meta, lineHeight: leading.meta, fontWeight: "700", fontVariant: ["tabular-nums"] },
  projectTrack: { height: 6 },
  completeFill: { backgroundColor: colors.success },
  activityRow: { flexDirection: "row", gap: space.md },
  activityRail: { width: 10, paddingTop: space.sm, alignItems: "center" },
  activityDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  activityStem: { width: 1, flex: 1, backgroundColor: colors.border },
  activityEntry: { flex: 1, minWidth: 0, gap: space.xs },
  activitySpacing: { paddingBottom: space.lg },
});
