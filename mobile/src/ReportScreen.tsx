import IntelligenceLauncher from "./IntelligenceLauncher";
import { useExecutionRead } from "./execution";
import { companyDate } from "./workDates";
import { useRef, useState } from "react";
import { FlatList, Text, View } from "react-native";
import { router } from "expo-router";
import { Page, useWorkspace, type WorkTask } from "./Workspace";
import {
  ScreenHeading,
  FilterBar,
  Surface,
  RecordCard,
  EmptyState,
  mobileUI,
} from "./MobileUI";
import { Action } from "./ConnectUI";
import HistoricalReports from "./HistoricalReports";
import SavedReports from "./SavedReports";
import { copy as copyStyle } from "./copy";
import { ReportChoice, ReportField } from "./ReportControls";
import { ExecutionStatus } from "./ExecutionControls";
import { confirmAction } from "./confirmAction";
import NativeMedia from "./Media";
import type { ExecutionProject } from "./execution";
import { client } from "./client";
export default function ReportScreen({
  id = "",
  kind = "snapshot",
}: {
  id?: string;
  kind?: string;
}) {
  const [basis, setBasis] = useState(id ? "history" : "current");
  const [snapshot, setSnapshot] = useState(id && kind !== "job" ? id : "");
  return (
    <Page scroll={false} safeBottom>
      <Action title="‹ Back" onPress={() => router.back()} />
      <ScreenHeading title="Reports" />
      <FilterBar
        label="Report basis"
        value={basis}
        options={[
          { value: "current", label: "Current state" },
          { value: "history", label: "Historical reports" },
          { value: "saved", label: "Saved reports" },
        ]}
        onChange={setBasis}
      />
      {basis === "history" ? (
        <HistoricalReports
          key={snapshot || id || "new"}
          initialId={snapshot}
          initialJob={kind === "job" ? id : ""}
        />
      ) : basis === "saved" ? (
        <SavedReports
          onOpen={(sid) => {
            setSnapshot(sid);
            setBasis("history");
          }}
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
  const [page, setPage] = useState({ scope: "", cursors: [] as string[] });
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
  const q = useExecutionRead<TaskSummary>(
    base + "/summary?" + params,
    valid,
    undefined,
    {
      refreshOnWorkspaceUpdate: false,
    },
  );
  const snapshot = q.ready ? (q.data?.snapshot ?? "") : "";
  const scope = [w.company, snapshot, tab].join(":");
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
  const stats = q.ready && !rows.denied ? q.data?.summary : undefined;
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
      ListHeaderComponent={
        <View style={copyStyle.stack}>
          <Surface>
            <Text style={mobileUI.sectionTitle}>Current visibility</Text>
            <Text style={mobileUI.secondary}>
              Current-state report · {timezone} · later task changes can change
              these values.
            </Text>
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
              options={w.work?.people ?? []}
              onChange={setOwner}
            />
            <ReportChoice
              label="Report department"
              value={departmentId}
              options={w.work?.departments ?? []}
              onChange={setDepartment}
            />
            <ReportChoice
              label="Report project"
              value={projectId}
              options={projects.data?.projects ?? []}
              onChange={setProject}
            />
            {!valid && (
              <Text accessibilityRole="alert">
                Choose a valid start and end date in order.
              </Text>
            )}
          </Surface>
          <ExecutionStatus query={q} />
          {!!stats && (
            <Surface>
              <Text style={mobileUI.sectionTitle}>Delivery summary</Text>
              <Text>
                Commitments {stats.cohort} · Accepted {stats.accepted} · Overdue{" "}
                {stats.overdue}
              </Text>
              <Text>
                Blocked {stats.blocked} · Changed deadlines {stats.changed}
              </Text>
              <Text style={mobileUI.sectionTitle}>Accepted work over time</Text>
              {(stats.buckets ?? []).map((bucket) => (
                <Text key={bucket.start}>
                  {bucket.start} to {bucket.end} · {bucket.count} accepted
                </Text>
              ))}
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
            <Text accessibilityRole="progressbar">
              Loading authorized tasks…
            </Text>
          )}
          {!!rows.error && (
            <>
              <Text accessibilityRole="alert">{rows.error}</Text>
              <Action title="Refresh current report" onPress={refresh} />
            </>
          )}
          {!!stats && rows.ready && (
            <Action
              title="Export current report CSV"
              disabled={exporting}
              onPress={() => void exportReport()}
            />
          )}
          {!!exportError && (
            <Text accessibilityRole="alert">{exportError}</Text>
          )}
          <IntelligenceLauncher
            operation="report_explanation"
            sourceRead={{ ready: !!stats, denied: !!q.denied || !!rows.denied }}
            choices={
              stats
                ? [
                    {
                      label: "Current report facts",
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
        </View>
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
          <View style={copyStyle.stack}>
            {!!cursors.length && (
              <Action
                title="Previous page"
                onPress={() =>
                  setPage({ scope, cursors: cursors.slice(0, -1) })
                }
              />
            )}
            {rows.data?.hasMore && !!rows.data.cursor && (
              <Action
                title="Next page"
                onPress={() =>
                  setPage({ scope, cursors: [...cursors, rows.data!.cursor] })
                }
              />
            )}
          </View>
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
