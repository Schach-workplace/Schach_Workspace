import IntelligenceLauncher from "./IntelligenceLauncher";
import { useExecutionRead } from "./execution";
import { companyDate, formatWorkDate } from "./workDates";
import { useRef, useState } from "react";
import { FlatList, StyleSheet } from "react-native";
import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { Page, useWorkspace, type WorkTask } from "./Workspace";
import {
  ScreenHeading,
  SectionHeading,
  FilterBar,
  Surface,
  RecordCard,
  EmptyState,
  StatusNotice,
  mobileUI,
} from "./MobileUI";
import { Action, ui } from "./ConnectUI";
import HistoricalReports from "./HistoricalReports";
import SavedReports from "./SavedReports";
import { copy as copyStyle } from "./copy";
import { ReportChoice, ReportField } from "./ReportControls";
import { ExecutionStatus } from "./ExecutionControls";
import { confirmAction } from "./confirmAction";
import type { ExecutionProject } from "./execution";
import { client } from "./client";
import { colors, space, typeScale } from "./mobileTheme";
import ReportQuestionsPanel from "./ReportQuestionsPanel";
import { supportedQuestionOptions } from "./reportQuestions";
import { useReportQuestionCapabilities } from "./useReportQuestionCapabilities";
import { notAvailableText } from "./features/shell/accessRule";
export default function ReportScreen({
  id = "",
  kind = "snapshot",
}: {
  id?: string;
  kind?: string;
}) {
  const { recordEpoch } = useWorkspace();
  const { capabilities, scope } = useReportQuestionCapabilities();
  const [basis, setBasis] = useState(id ? "history" : "current");
  const [snapshot, setSnapshot] = useState(id && kind !== "job" ? id : "");
  const askEnabled =
    capabilities?.enabled && supportedQuestionOptions(capabilities).length > 0;
  const activeBasis = basis === "ask" && !askEnabled ? "current" : basis;
  return (
    <Page scroll={false} safeBottom>
      <ScreenHeading title="Reports" />
      <FilterBar
        label="Report basis"
        tabs
        value={activeBasis}
        options={[
          { value: "current", label: "Current state" },
          { value: "history", label: "Historical reports" },
          { value: "saved", label: "Saved reports" },
          ...(askEnabled ? [{ value: "ask", label: "Ask about tasks" }] : []),
        ]}
        onChange={setBasis}
      />
      {activeBasis === "history" ? (
        <HistoricalReports
          key={snapshot || id || "new"}
          initialId={snapshot}
          initialJob={kind === "job" ? id : ""}
        />
      ) : activeBasis === "saved" ? (
        <SavedReports
          onOpen={(sid) => {
            setSnapshot(sid);
            setBasis("history");
          }}
        />
      ) : activeBasis === "ask" && capabilities ? (
        <ReportQuestionsPanel
          key={JSON.stringify([scope, recordEpoch])}
          capabilities={capabilities}
        />
      ) : (
        <CurrentTaskReport />
      )}
    </Page>
  );
}

interface TaskSummary {
  snapshot: string;
  timezone: string;
  summary: {
    cohort: number;
    accepted: number;
    overdue: number;
    changed: number;
    blocked: number;
    buckets: { start: string; end: string; count: number }[];
  };
}

function CurrentTaskReport() {
  const w = useWorkspace();
  const timezone = w.work?.company.timezone ?? "UTC";
  const date = companyDate(new Date(), timezone);
  const [from, setFrom] = useState(date.slice(0, 7) + "-01");
  const [to, setTo] = useState(date);
  const [ownerId, setOwner] = useState("");
  const [departmentId, setDepartment] = useState("");
  const [projectId, setProject] = useState("");
  const [tab, setTab] = useState("commitments");
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState<{
    scope: string;
    cursors: string[];
    report?: TaskSummary;
  }>({ scope: "", cursors: [] });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const pendingExport = useRef(false);
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(from) &&
    /^\d{4}-\d{2}-\d{2}$/.test(to) &&
    from <= to;
  const params = new URLSearchParams({ from, to });
  if (ownerId) params.set("ownerId", ownerId);
  if (departmentId) params.set("departmentId", departmentId);
  if (projectId) params.set("projectId", projectId);
  const base = "/reports/tasks";
  const projects = useExecutionRead<{ projects: ExecutionProject[] }>(
    "/projects",
  );
  const q = useExecutionRead<TaskSummary>(base + "/summary?" + params, valid);
  const scope = [
    w.company,
    w.session?.user.id,
    w.work?.readBasis,
    w.policyEpoch,
    w.recordEpoch,
    params.toString(),
    tab,
  ].join(":");
  // A cursor stays attached to one snapshot while summary reads recheck access.
  const report = q.ready
    ? ((page.scope === scope ? page.report : undefined) ?? q.data)
    : undefined;
  const snapshot = report?.snapshot ?? "";
  const cursors = page.scope === scope ? page.cursors : [];
  const rowParams = new URLSearchParams(params);
  rowParams.set("snapshot", snapshot);
  rowParams.set("tab", tab);
  const csvQuery = rowParams.toString();
  rowParams.set("limit", "100");
  const cursor = cursors.at(-1);
  if (cursor) rowParams.set("cursor", cursor);
  const rows = useExecutionRead<{
    tasks: WorkTask[];
    cursor: string;
    hasMore: boolean;
  }>(base + "/rows?" + rowParams, !!snapshot, undefined, {
    paginate: false,
    refreshOnWorkspaceUpdate: false,
  });
  const factsReady = !!snapshot && !rows.denied;
  const stats = factsReady ? report?.summary : undefined;
  const activeFilters = [ownerId, departmentId, projectId].filter(Boolean).length;
  const refresh = () => {
    setPage({ scope: "", cursors: [] });
    q.retry();
  };

  async function exportReport() {
    if (pendingExport.current || !snapshot) return;
    pendingExport.current = true;
    const generation = client.generation;
    setExporting(true);
    setExportError("");
    try {
      const confirmed = await confirmAction({
        title: "Export this report?",
        description:
          "The CSV includes authorized task records for these filters. Shared copies remain outside Workspace.",
        confirmLabel: "Export CSV",
      });
      if (!confirmed || generation !== client.generation) return;
      const { default: NativeMedia } = await import("./Media");
      if (generation !== client.generation) return;
      await NativeMedia.downloadPath(
        `/companies/${w.company}${base}/export?${csvQuery}`,
        `workspace-report-${Date.now()}.csv`,
      );
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      pendingExport.current = false;
      setExporting(false);
    }
  }

  return (
    <FlatList
      data={w.foreground && rows.ready ? (rows.data?.tasks ?? []) : []}
      keyExtractor={(task) => task.id}
      contentContainerStyle={mobileUI.listContent}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
      ListHeaderComponent={
        <Box style={copyStyle.stack}>
          <Surface>
            <SectionHeading
              title="Current visibility"
              description="Current-state report · later task changes can change these values."
            />
            <Text style={mobileUI.secondary}>
              {formatWorkDate(from) || "Start date"} to {formatWorkDate(to) || "End date"} · {timezone}
            </Text>
            <Action
              title={
                showFilters
                  ? "Hide report filters"
                  : activeFilters
                    ? `Report dates and filters (${activeFilters} active)`
                    : "Report dates and filters"
              }
              expanded={showFilters}
              onPress={() => setShowFilters((value) => !value)}
            />
            {showFilters && (
              <Box style={copyStyle.stack}>
                <ReportField
                  label="Report start date"
                  calendar="date"
                  timezone={timezone}
                  value={from}
                  onChange={setFrom}
                />
                <ReportField
                  label="Report end date"
                  calendar="date"
                  timezone={timezone}
                  value={to}
                  onChange={setTo}
                />
                <ReportChoice
                  label="Report owner"
                  value={ownerId}
                  options={[
                    { id: "", name: "All owners" },
                    ...(w.work?.people ?? []),
                  ]}
                  onChange={setOwner}
                />
                <ReportChoice
                  label="Report department"
                  value={departmentId}
                  options={[
                    { id: "", name: "All departments" },
                    ...(w.work?.departments ?? []),
                  ]}
                  onChange={setDepartment}
                />
                <ReportChoice
                  label="Report project"
                  value={projectId}
                  options={[
                    { id: "", name: "All projects" },
                    ...(projects.data?.projects ?? []),
                  ]}
                  onChange={setProject}
                />
              </Box>
            )}
            {!valid && (
              <StatusNotice tone="error">
                Choose a valid start and end date in order.
              </StatusNotice>
            )}
          </Surface>
          <ExecutionStatus query={q} />
          {!!stats && (
            <Surface>
              <SectionHeading title="Delivery summary" />
              {([
                ["Commitments", stats.cohort],
                ["Accepted", stats.accepted],
                ["Overdue", stats.overdue],
                ["Blocked", stats.blocked],
                ["Changed deadlines", stats.changed],
              ] as const).map(([label, count]) => (
                <Box key={label} style={reportStyles.metric}>
                  <Text style={copyStyle.text}>{label}</Text>
                  <Text style={reportStyles.count}>{count}</Text>
                </Box>
              ))}
              <SectionHeading title="Accepted work over time" />
              {stats.buckets?.length ? (
                stats.buckets.map((bucket) => {
                  const start = formatWorkDate(bucket.start, timezone);
                  const end = formatWorkDate(bucket.end, timezone);
                  const period = bucket.start === bucket.end ? start : `${start} to ${end}`;
                  const count = `${bucket.count} ${bucket.count === 1 ? "task" : "tasks"} accepted`;
                  return (
                    <Box
                      key={bucket.start}
                      accessible
                      accessibilityLabel={`${period}, ${count}`}
                      style={reportStyles.metric}
                    >
                      <Text style={copyStyle.text}>{period}</Text>
                      <Text style={reportStyles.count}>{count}</Text>
                    </Box>
                  );
                })
              ) : (
                <Text style={mobileUI.secondary}>
                  No accepted work in this period.
                </Text>
              )}
            </Surface>
          )}
          <FilterBar
            label="Report detail"
            value={tab}
            onChange={setTab}
            options={[
              { value: "commitments", label: "Commitments" },
              { value: "accepted", label: "Accepted in period" },
              { value: "exceptions", label: "Exceptions" },
            ]}
          />
          {rows.loading && (
            <Text accessibilityRole="progressbar" style={ui.subtitle}>
              Loading authorized tasks…
            </Text>
          )}
          {!!rows.error && (
            <>
              <StatusNotice tone="error">
                {rows.denied ? notAvailableText : rows.error}
              </StatusNotice>
              <Action title="Refresh current report" onPress={refresh} />
            </>
          )}
          {!!stats && rows.ready && (
            <Action
              title="Export current report CSV"
              busy={exporting}
              disabled={exporting}
              onPress={() => void exportReport()}
            />
          )}
          {!!exportError && <StatusNotice tone="error">{exportError}</StatusNotice>}
          <IntelligenceLauncher
            operation="report_explanation"
            sourceRead={{
              ready: factsReady,
              denied: !!q.denied || !!rows.denied,
            }}
            choices={
              factsReady
                ? [
                    {
                      label:
                        !ownerId &&
                        !departmentId &&
                        !projectId &&
                        from === date.slice(0, 7) + "-01" &&
                        to === date
                          ? "Current month report facts"
                          : "Current report facts",
                      source: {
                        kind: "report_current",
                        id: snapshot,
                        selectedFieldSet: "metrics",
                      },
                    },
                  ]
                : []
            }
          />
        </Box>
      }
      ListEmptyComponent={
        rows.ready ? (
          <EmptyState
            title="No tasks match this report view"
            description="Change filters or choose a different detail view."
          />
        ) : undefined
      }
      ListFooterComponent={
        rows.ready ? (
          <Box style={copyStyle.stack}>
            {!!cursors.length && (
              <Action
                title="Previous page"
                onPress={() =>
                  setPage({ scope, report, cursors: cursors.slice(0, -1) })
                }
              />
            )}
            {rows.data?.hasMore && !!rows.data.cursor && (
              <Action
                title="Next page"
                onPress={() =>
                  setPage({
                    scope,
                    report,
                    cursors: [...cursors, rows.data!.cursor],
                  })
                }
              />
            )}
          </Box>
        ) : undefined
      }
      renderItem={({ item: task }) => (
        <RecordCard
          title={task.title}
          status={task.status}
          label={task.title + " · " + task.status}
          onPress={() =>
            router.push({
              pathname: "/task/[id]",
              params: { id: task.id, company: w.company },
            })
          }
        />
      )}
    />
  );
}

const reportStyles = StyleSheet.create({
  metric: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingBottom: space.sm,
    gap: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  count: {
    fontSize: typeScale.title,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    color: colors.text,
  },
});
