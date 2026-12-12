import {
  RecordCard,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  mobileUI,
} from "./MobileUI";
import { useRef, useState, useEffect } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { Page, useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { colors, space } from "./mobileTheme";
import {
  overview,
  overviewAvailable,
  percent,
  type OverviewSource,
} from "./overviewModel";
// Read-only mobile Overview. It summarizes the current bootstrap and scoped
// task pages already loaded by the workspace (the same /bootstrap + /tasks
// reads the browser Overview uses) and never writes.
export default function OverviewScreen() {
  const w = useWorkspace();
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
    const max = Math.max(2, ...v.pulse.map((d) => d.accepted));
    return (
      <>
        <View style={ui.row}>
          {v.cards.map((c) => (
            <View
              key={c.title}
              style={[
                ui.bubble,
                { minWidth: 0, flexBasis: 150, flexGrow: 1, maxWidth: "100%" },
              ]}
              accessible
              accessibilityLabel={`${c.title}: ${c.value}. ${c.detail}`}
            >
              <Text style={ui.subtitle}>{c.title}</Text>
              <Text style={ui.title}>{c.value}</Text>
              <Text style={ui.metadata}>{c.detail}</Text>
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
                person(t.ownerId) + (t.dueDate ? " · due " + t.dueDate : "")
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
              style={ui.row}
              accessible
              accessibilityLabel={`${d.day}: ${d.accepted} accepted`}
            >
              <Text style={[ui.metadata, { width: 92 }]}>{d.day}</Text>
              <View
                style={{
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: colors.accent,
                  width: `${Math.max(2, (d.accepted / max) * 45)}%`,
                }}
              />
              <Text style={ui.metadata}>{String(d.accepted)}</Text>
            </View>
          ))}
        </View>
        <View style={mobileUI.surface}>
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Across departments
          </Text>
          {v.departments.map((d) => (
            <View key={d.id} style={mobileUI.record}>
              <View style={{ flex: 1 }}>
                <Text style={ui.body}>{d.name}</Text>
                <Text style={ui.metadata}>
                  {d.open} open · {d.overdue} overdue · {d.accepted}/{d.total}{" "}
                  accepted
                </Text>
              </View>
            </View>
          ))}
          {v.departments.length === 0 && (
            <Text style={ui.subtitle}>No departments are visible yet.</Text>
          )}
        </View>
        <View style={mobileUI.surface}>
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Project health
          </Text>
          {v.projects.map((p) => (
            <View key={p.id} style={mobileUI.record}>
              <View style={{ flex: 1 }}>
                <Text style={ui.body}>{p.name}</Text>
                <Text style={ui.metadata}>
                  {p.risk ? `${p.risk} need attention` : "No overdue work"} ·{" "}
                  {p.accepted}/{p.total} accepted (
                  {percent(p.accepted, p.total)}%)
                </Text>
              </View>
            </View>
          ))}
          {v.projects.length === 0 && (
            <Text style={ui.subtitle}>No active projects.</Text>
          )}
        </View>
        <View style={mobileUI.surface}>
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Latest activity
          </Text>
          {v.activities.map((a) => (
            <View key={a.id} style={mobileUI.record}>
              <View style={{ flex: 1 }}>
                <Text style={ui.body}>
                  {person(a.userId)} {a.action.replace(/_/g, " ")}
                </Text>
                {!!a.detail && <Text style={ui.metadata}>{a.detail}</Text>}
                <Text style={ui.metadata}>{a.createdAt.slice(0, 10)}</Text>
              </View>
            </View>
          ))}
          {v.activities.length === 0 && (
            <Text style={ui.subtitle}>No recent activity is visible.</Text>
          )}
        </View>
      </>
    );
  };
  return (
    <Page scroll={false}>
      <ScreenHeading
        title="Overview"
        description="Delivery health, tasks that need attention, and recent activity."
      />
      {!!error && (
        <StatusNotice
          tone="error"
          action={
            <Action title="Retry overview" onPress={() => void refresh()} />
          }
        >
          {error}
        </StatusNotice>
      )}
      <ScrollView
        contentContainerStyle={{ paddingVertical: space.md, gap: space.sm }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
          />
        }
      >
        {body()}
      </ScrollView>
    </Page>
  );
}
