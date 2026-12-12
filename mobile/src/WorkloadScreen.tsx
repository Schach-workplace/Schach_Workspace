import {
  EmptyState,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { Page, useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { useExecutionRead } from "./execution";
import { companyDate, formatWorkDate, shiftDate } from "./workDates";
import type { PlanningView } from "../../shared/planning/types";
// Read-only Workload: the same /planning/summary read the browser Workload
// (PlanningView) uses. It shows exactly what the server returns for the
// current role; a denial is surfaced, never worked around.
export function weekOf(date: string) {
  return shiftDate(date, -((new Date(date + "T12:00Z").getUTCDay() + 6) % 7));
}
// Same params, order and allowed values as the browser PlanningView
// (`new URLSearchParams(period)`); empty means "all authorized".
export function workloadQuery(period: {
  from: string;
  to: string;
  ownerId: string;
  departmentId: string;
}) {
  return new URLSearchParams({
    from: period.from,
    to: period.to,
    ownerId: period.ownerId,
    departmentId: period.departmentId,
  }).toString();
}
const noFilters = { ownerId: "", departmentId: "" };
const hours = (n: number) => (Math.round(n * 10) / 10).toString() + "h";
const utilization = (u: number | null) =>
  u === null ? "utilization unavailable" : u + "% utilization";
export default function WorkloadScreen() {
  const w = useWorkspace();
  const zone = w.work?.company.timezone ?? "UTC";
  const currentWeek = weekOf(companyDate(new Date(), zone));
  // Do not freeze the UTC fallback while current company data is still loading.
  // Once initialized, retain the inspected range through transient clears and
  // preserve any week the person explicitly selected before loading completed.
  const [chosenFrom, setFrom] = useState<string | null>(() =>
    w.work ? currentWeek : null,
  );
  const from = chosenFrom ?? currentWeek;
  if (chosenFrom === null && w.work) setFrom(currentWeek);
  const [weeks, setWeeks] = useState(2);
  const [pulled, setPulled] = useState(false);
  // Filters belong to one company/user/policy scope; any change resets them.
  const scope = `${w.company}:${w.session?.user.id}:${w.policyEpoch}`;
  const [filters, setFilters] = useState({ ...noFilters, scope });
  if (filters.scope !== scope) setFilters({ ...noFilters, scope });
  const [choosing, setChoosing] = useState<"" | "owner" | "department">("");
  // Choices come only from the directory the server returned for this role.
  const owners = (w.work?.people ?? []).filter((p) => p.active);
  const departments = w.work?.departments ?? [];
  const owner = owners.find((p) => p.id === filters.ownerId);
  const department = departments.find((d) => d.id === filters.departmentId);
  const choose = (next: Partial<typeof noFilters>) => {
    setFilters((f) => ({ ...f, ...next }));
    setChoosing("");
  };
  const to = shiftDate(from, weeks * 7 - 1);
  const summary = useExecutionRead<PlanningView>(
    "/planning/summary?" +
      workloadQuery({
        from,
        to,
        ownerId: owner?.id ?? "",
        departmentId: department?.id ?? "",
      }),
  );
  const view = summary.ready ? summary.data : undefined;
  const people = view?.weeks.flatMap((x) => x.people) ?? [];
  const content = () => {
    if (summary.denied)
      return (
        <StatusNotice tone="error">
          {"Access denied: your current role cannot view workload for this scope. " +
            (summary.error ?? "")}
        </StatusNotice>
      );
    if (summary.error)
      return (
        <StatusNotice
          tone="error"
          action={<Action title="Retry workload" onPress={summary.retry} />}
        >
          {summary.error}
        </StatusNotice>
      );
    if (!view)
      return (
        <Text style={ui.subtitle} accessibilityRole="progressbar">
          Loading currently authorized workload…
        </Text>
      );
    if (!view.coverage.visibleTasks && !people.length)
      return (
        <EmptyState
          title="No visible work or recorded capacity in this period."
          description="Try a different week, owner or department."
        />
      );
    return (
      <>
        <Surface>
          <SectionHeading title="Workload summary" />
          <Text style={mobileUI.sectionTitle}>
            {`${view.coverage.visibleTasks} visible tasks · ${hours(view.coverage.uniqueSelectedRemainingHours)} remaining`}
          </Text>
          <Text style={ui.subtitle}>{view.methodDescription}</Text>
          <Text style={ui.metadata}>
            {`${view.coverage.undated} undated · ${view.coverage.recordedZeroEstimate} without estimate · ${view.coverage.missingOwner} without owner`}
          </Text>
        </Surface>
        {view.weeks.map((week) => (
          <View key={week.from} style={mobileUI.surface}>
            <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
              {`Week ${formatWorkDate(week.selectedFrom)} – ${formatWorkDate(week.selectedTo)}${week.partial ? " (partial)" : ""}`}
            </Text>
            <Text style={ui.subtitle}>
              {`${hours(week.remainingHours)} remaining · ${hours(week.positiveCapacityHours)} capacity · ${utilization(week.utilization)}`}
            </Text>
            {week.people.map((p) => (
              <View
                key={p.id}
                style={mobileUI.record}
                accessible
                accessibilityLabel={`${p.name}: ${hours(p.remainingHours)} remaining, ${utilization(p.utilization)}`}
              >
                <View style={{ flex: 1 }}>
                  <Text style={ui.body}>{p.name}</Text>
                  <Text style={ui.metadata}>
                    {`${hours(p.remainingHours)} remaining · ${
                      p.capacityState === "recorded_positive"
                        ? hours(p.recordedCapacity) + " capacity"
                        : p.capacityState === "recorded_zero"
                          ? "zero recorded capacity"
                          : "capacity not recorded"
                    } · ${utilization(p.utilization)}`}
                  </Text>
                </View>
              </View>
            ))}
            {week.people.length === 0 && (
              <Text style={ui.subtitle}>No people with visible work.</Text>
            )}
          </View>
        ))}
        <Text style={ui.metadata}>
          {`Generated ${formatWorkDate(view.generatedAt, view.timezone)}`}
        </Text>
      </>
    );
  };
  return (
    <Page scroll={false} safeBottom>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={mobileUI.listContent}
        refreshControl={
          <RefreshControl
            refreshing={pulled && summary.loading}
            onRefresh={() => {
              setPulled(true);
              summary.retry();
            }}
          />
        }
      >
        <View style={ui.row}>
          <Action
            title="‹ Back"
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace("/(tabs)/more");
            }}
          />
        </View>
        <ScreenHeading
          title="Workload"
          description="Compare recorded capacity with currently visible work."
        />
        <Surface>
          <SectionHeading
            title="Date range"
            description={`${formatWorkDate(from)} – ${formatWorkDate(to)} · ${zone}`}
          />
          <View style={ui.row}>
            <Action
              title="Previous"
              onPress={() => setFrom(shiftDate(from, -7))}
            />
            <Action
              title="This week"
              onPress={() => setFrom(weekOf(companyDate(new Date(), zone)))}
            />
            <Action title="Next" onPress={() => setFrom(shiftDate(from, 7))} />
            <Action
              title={weeks === 2 ? "4 weeks" : "2 weeks"}
              onPress={() => setWeeks(weeks === 2 ? 4 : 2)}
            />
          </View>
        </Surface>
        <Surface>
          <SectionHeading title="Scope" />
          <View style={ui.row}>
            <Action
              title={"Owner: " + (owner?.name ?? "Everyone")}
              expanded={choosing === "owner"}
              onPress={() => setChoosing(choosing === "owner" ? "" : "owner")}
            />
            <Action
              title={"Department: " + (department?.name ?? "All departments")}
              expanded={choosing === "department"}
              onPress={() =>
                setChoosing(choosing === "department" ? "" : "department")
              }
            />
          </View>
          {choosing === "owner" && (
            <View style={[ui.row, { flexWrap: "wrap" }]}>
              <Action
                title="Everyone"
                selected={!owner}
                onPress={() => choose({ ownerId: "" })}
              />
              {owners.map((p) => (
                <Action
                  key={p.id}
                  title={p.name}
                  selected={owner?.id === p.id}
                  onPress={() => choose({ ownerId: p.id })}
                />
              ))}
            </View>
          )}
          {choosing === "department" && (
            <View style={[ui.row, { flexWrap: "wrap" }]}>
              <Action
                title="All departments"
                selected={!department}
                onPress={() => choose({ departmentId: "" })}
              />
              {departments.map((d) => (
                <Action
                  key={d.id}
                  title={d.name}
                  selected={department?.id === d.id}
                  onPress={() => choose({ departmentId: d.id })}
                />
              ))}
            </View>
          )}
          {(owner || department) && (
            <View style={ui.row}>
              <Text style={ui.metadata}>
                {"Filtered: " +
                  [
                    owner && "owner " + owner.name,
                    department && "department " + department.name,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
              </Text>
              <Action title="Clear filters" onPress={() => choose(noFilters)} />
            </View>
          )}
        </Surface>
        {content()}
      </ScrollView>
    </Page>
  );
}
