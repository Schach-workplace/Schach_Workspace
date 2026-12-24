import {
  EmptyState,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { useState } from "react";
import { RefreshControl, ScrollView } from "react-native";
import { Text, Box } from "./GluestackUI";
import { Page } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { useWorkload, weekOf, type WorkloadFilters } from "./features/workload/useWorkload";
import { companyDate, formatWorkDate, shiftDate } from "./workDates";
// The Workload page of before. It opens from the filter icon of the new page until
// WorkloadFilters is drawn (M11-T27.4). Week, filters and reading are in useWorkload.
const hours = (n: number) => (Math.round(n * 10) / 10).toString() + "h";
const utilization = (u: number | null) =>
  u === null ? "utilization unavailable" : u + "% utilization";
export default function WorkloadScreen() {
  const [weeks, setWeeks] = useState(2);
  const [pulled, setPulled] = useState(false);
  const [choosing, setChoosing] = useState<"" | "owner" | "department">("");
  const workload = useWorkload(weeks);
  const { zone, from, to, setFrom, owners, departments, owner, department, view } = workload;
  const choose = (next: Partial<WorkloadFilters>) => {
    workload.choose(next);
    setChoosing("");
  };
  const people = view?.weeks.flatMap((x) => x.people) ?? [];
  const content = () => {
    if (workload.denied)
      return (
        <StatusNotice tone="error">
          {"Access denied: your current role cannot view workload for this scope. " +
            (workload.error ?? "")}
        </StatusNotice>
      );
    if (workload.error)
      return (
        <StatusNotice
          tone="error"
          action={<Action title="Retry workload" onPress={workload.reload} />}
        >
          {workload.error}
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
          <Box key={week.from} style={mobileUI.surface}>
            <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
              {`Week ${formatWorkDate(week.selectedFrom)} – ${formatWorkDate(week.selectedTo)}${week.partial ? " (partial)" : ""}`}
            </Text>
            <Text style={ui.subtitle}>
              {`${hours(week.remainingHours)} remaining · ${hours(week.positiveCapacityHours)} capacity · ${utilization(week.utilization)}`}
            </Text>
            {week.people.map((person) => {
              const capacity =
                person.capacityState === "recorded_positive"
                  ? hours(person.recordedCapacity) + " capacity"
                  : person.capacityState === "recorded_zero"
                    ? "zero recorded capacity"
                    : "capacity not recorded";
              const values = [
                hours(person.remainingHours) + " remaining",
                capacity,
                utilization(person.utilization),
              ];
              return (
                <Box
                  key={person.id}
                  style={mobileUI.record}
                  accessible
                  accessibilityLabel={[person.name, ...values].join(", ")}
                >
                  <Box style={{ flex: 1 }}>
                    <Text style={ui.body}>{person.name}</Text>
                    <Text style={ui.metadata}>{values.join(" · ")}</Text>
                  </Box>
                </Box>
              );
            })}
            {week.people.length === 0 && (
              <Text style={ui.subtitle}>No people with visible work.</Text>
            )}
          </Box>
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
        showsVerticalScrollIndicator={false}
        contentContainerStyle={mobileUI.listContent}
        refreshControl={
          <RefreshControl
            refreshing={pulled && workload.loading}
            onRefresh={() => {
              setPulled(true);
              workload.reload();
            }}
          />
        }
      >
        <ScreenHeading
          title="Workload"
          description="Compare available hours with assigned work."
        />
        <Surface>
          <SectionHeading
            title="Date range"
            description={`${formatWorkDate(from)} – ${formatWorkDate(to)} · ${zone}`}
          />
          <Box style={ui.row}>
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
          </Box>
        </Surface>
        <Surface>
          <SectionHeading title="Scope" />
          <Box style={ui.row}>
            <Action
              title={"Owner: " + (owner?.name ?? "Everyone")}
              selected={!!owner}
              expanded={choosing === "owner"}
              onPress={() => setChoosing(choosing === "owner" ? "" : "owner")}
            />
            <Action
              title={"Department: " + (department?.name ?? "All departments")}
              selected={!!department}
              expanded={choosing === "department"}
              onPress={() =>
                setChoosing(choosing === "department" ? "" : "department")
              }
            />
          </Box>
          {choosing === "owner" && (
            <Box style={[ui.row, { flexWrap: "wrap" }]}>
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
            </Box>
          )}
          {choosing === "department" && (
            <Box style={[ui.row, { flexWrap: "wrap" }]}>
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
            </Box>
          )}
          {(owner || department) && (
            <Box style={ui.row}>
              <Text style={ui.metadata}>
                {"Filtered: " +
                  [
                    owner && "owner " + owner.name,
                    department && "department " + department.name,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
              </Text>
              <Action
                title="Clear filters"
                onPress={() => {
                  workload.clearFilters();
                  setChoosing("");
                }}
              />
            </Box>
          )}
        </Surface>
        {content()}
      </ScrollView>
    </Page>
  );
}
