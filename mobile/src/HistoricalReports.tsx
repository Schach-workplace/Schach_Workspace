import IntelligenceLauncher from "./IntelligenceLauncher";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, FlatList } from "react-native";
import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { ReportField, ReportChoice } from "./ReportControls";
import { useRamInput } from "./ramInput";
import { useExecutionRead, useExecutionMutation } from "./execution";
import { client } from "./client";
import { ReportTransfer } from "./reportClient";
import {
  metricLabels,
  metricValue,
  validHistoricalRequest,
  type HistoricalRequest,
  type HistoricalSnapshot,
  type HistoricalRows,
  type ExportJob,
  type ReportArtifact,
  type ReportComparison,
} from "../../shared/reports/types";
import { companyDate } from "./workDates";
import { copy as copyStyle } from "./copy";
import { EmptyState, SectionHeading, StatusNotice, Surface } from "./MobileUI";
import { notAvailableText } from "./features/shell/accessRule";

const exportStatus: Record<ExportJob["state"], string> = {
  queued: "Waiting for export",
  running: "Preparing the CSV",
  ready: "CSV ready to share",
  failed: "The export could not finish. Queue a new export to try again.",
  cancelled: "Export cancelled",
  expired: "This export has expired. Queue a new export for a fresh copy.",
};

export default function HistoricalReports({
  initialId = "",
  initialJob = "",
}: {
  initialId?: string;
  initialJob?: string;
}) {
  const w = useWorkspace();
  const projects = useExecutionRead<{
    projects: { id: string; name: string }[];
  }>("/projects");
  const zone = w.work?.company.timezone ?? "Asia/Kolkata";
  const now = companyDate(new Date(), zone);
  const start = new Date(now.slice(0, 7) + "-01T12:00:00Z");
  start.setUTCDate(0);
  const end = start.toISOString().slice(0, 10);
  const [request, setRequest] = useRamInput<HistoricalRequest>(
    "$report-capture",
    "request",
    {
      from: end.slice(0, 7) + "-01",
      to: end,
      reportZone: zone,
      basis: "task_history_v1",
      filters: { ownerId: "", departmentId: "", projectId: "" },
    },
  );
  const [id, setId] = useState(initialId),
    [jobId, setJob] = useState(initialJob),
    [metric, setMetric] = useState("state.cohort"),
    [membership, setMembership] = useState("contributing"),
    [cursor, setCursor] = useState(""),
    [previous, setPrevious] = useState(""),
    [comparing, setComparing] = useState(false),
    [error, setError] = useState(""),
    [sharing, setSharing] = useState(false);
  const capture = useExecutionMutation("$report-capture"),
    cancel = useExecutionMutation("$report-cancel");
  const job = useExecutionRead<{
    job: ExportJob;
    artifact: ReportArtifact | null;
  }>(`/reports/exports/${encodeURIComponent(jobId || "none")}`, !!jobId);
  const snapshotId = jobId
    ? job.ready
      ? (job.data?.job.snapshotId ?? "")
      : ""
    : id;
  const exportAction = useExecutionMutation(
    "$report-export",
    snapshotId ? [`/reports/history/snapshots/${snapshotId}`] : [],
  );
  const snap = useExecutionRead<{ snapshot: HistoricalSnapshot }>(
    `/reports/history/snapshots/${encodeURIComponent(snapshotId || "none")}`,
    !!snapshotId,
  );
  const query = new URLSearchParams({ metric, membership, limit: "100" });
  if (cursor) query.set("cursor", cursor);
  const rows = useExecutionRead<HistoricalRows>(
    `/reports/history/snapshots/${encodeURIComponent(snapshotId || "none")}/rows?${query}`,
    !!snapshotId && snap.ready,
  );
  const ready = snap.ready && rows.ready && !snap.denied && !rows.denied;
  const comparison = useExecutionRead<ReportComparison>(
    "/reports/history/compare",
    comparing && !!previous && ready,
    { leftSnapshotId: previous, rightSnapshotId: snapshotId },
  );
  const transfer = useRef(new ReportTransfer());
  const current = useRef(false);
  useLayoutEffect(() => {
    current.current = !!ready && job.ready && !!w.foreground;
  }, [ready, job.ready, w.foreground]);
  const scope = [
    w.company,
    w.session?.user.id,
    w.work?.readBasis,
    w.foreground,
    client.generation,
  ].join(":");
  useEffect(() => {
    const owned = transfer.current;
    return () => {
      void owned.cancel();
    };
  }, [scope]);
  useEffect(() => {
    if (!ready || !job.ready) void transfer.current.cancel();
  }, [ready, job.ready]);

  // Retain only neutral layout geometry. Hidden fetched sections must not
  // shrink the scroll extent and clamp the user's offset during a recheck.
  const layoutKey = [scope, jobId || id].join(":");
  const [layout, setLayout] = useState({ key: "", height: 0 });
  const holdGeometry =
    !ready &&
    w.foreground &&
    !!w.work &&
    !snap.denied &&
    !rows.denied &&
    !job.denied &&
    layout.key === layoutKey;

  const disabled = !w.foreground || !w.work || capture.busy;
  async function generate() {
    try {
      await capture.execute<{ snapshotId: string }>(
        "/reports/history/snapshots",
        capture.attempt?.payload ?? { request },
        "POST",
        (r) => {
          setPrevious(snapshotId);
          setId(r.snapshotId);
          setCursor("");
          setJob("");
          setComparing(false);
        },
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function queue() {
    try {
      await exportAction.execute<{ job: ExportJob }>(
        "/reports/exports",
        exportAction.attempt?.payload ?? { snapshotId, csvSchemaVersion: 1 },
        "POST",
        (r) => setJob(r.job.id),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const privateExport = jobId ? (
    <Surface>
      <SectionHeading title="Private export" />
      {job.loading && (
        <Text style={ui.subtitle} accessibilityRole="progressbar">
          Checking export access…
        </Text>
      )}
      {job.ready && job.data && (
        <>
          <StatusNotice
            tone={job.data.job.state === "failed" ? "error" : "neutral"}
          >
            {job.data.job.state === "ready" && !ready
              ? "CSV prepared. Checking current report access…"
              : exportStatus[job.data.job.state]}
          </StatusNotice>
          {ready && job.data.job.state === "ready" && job.data.artifact && (
            <>
              <Text style={copyStyle.text}>
                Expires {new Date(job.data.artifact.expiresAt).toLocaleString()}.
                Shared copies remain outside Workspace.
              </Text>
              <Action
                title="Download and share authorized CSV"
                primary
                busy={sharing}
                disabled={sharing}
                onPress={() =>
                  Alert.alert(
                    "Share a report copy?",
                    "The shared copy cannot be recalled when access changes. Temporary app files are deleted after sharing.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Download and share",
                        onPress: () => {
                          setSharing(true);
                          void transfer.current
                            .share(w.company, jobId, () => current.current)
                            .catch((e) => setError(e.message))
                            .finally(() => setSharing(false));
                        },
                      },
                    ],
                  )
                }
              />
              {sharing && (
                <Action
                  title="Cancel private download"
                  onPress={() => {
                    void transfer.current.cancel(true);
                  }}
                />
              )}
            </>
          )}
          <Box style={ui.row}>
            <Action title="Recheck export" onPress={job.retry} />
            {["queued", "running", "ready"].includes(job.data.job.state) && (
              <Action
                title="Cancel export and delivery"
                busy={cancel.busy}
                disabled={cancel.busy}
                onPress={() => {
                  void cancel
                    .execute(
                      `/reports/exports/${encodeURIComponent(jobId)}/cancel`,
                      {},
                      "POST",
                      () => {
                        void transfer.current.cancel();
                        job.retry();
                      },
                    )
                    .catch((e) => setError(e.message));
                }}
              />
            )}
          </Box>
        </>
      )}
    </Surface>
  ) : null;
  const header = (
    <Box style={copyStyle.stack}>
      {initialJob ? privateExport : null}
      <SectionHeading
        title="Historical reports"
        description="Choose a completed period to review commitments, acceptance and logged effort as of that period."
      />
      <ReportField
        label="Start date"
        calendar="date"
        timezone={request.reportZone}
        value={request.from}
        disabled={disabled}
        onChange={(from) => setRequest({ ...request, from })}
      />
      <ReportField
        label="End date"
        calendar="date"
        timezone={request.reportZone}
        value={request.to}
        disabled={disabled}
        onChange={(to) => setRequest({ ...request, to })}
      />
      <ReportField
        label="Report timezone"
        value={request.reportZone}
        disabled={disabled}
        onChange={(reportZone) => setRequest({ ...request, reportZone })}
      />
      {(["ownerId", "departmentId", "projectId"] as const).map(
        (field, index) => (
          <ReportChoice
            key={field}
            label={
              [
                "Historical owner",
                "Historical department",
                "Historical project",
              ][index]
            }
            value={request.filters[field]}
            authorized={
              !!w.work && w.foreground && (index !== 2 || projects.ready)
            }
            disabled={disabled}
            options={[
              { id: "", name: "All sources" },
              ...((index === 0
                ? w.work?.people.filter((p) => p.active)
                : index === 1
                  ? w.work?.departments
                  : projects.data?.projects) ?? []),
            ]}
            onChange={(value) =>
              setRequest({
                ...request,
                filters: { ...request.filters, [field]: value },
              })
            }
          />
        ),
      )}
      <Action
        title={
          capture.attempt
            ? "Retry same report generation"
            : "Generate historical report"
        }
        primary
        busy={capture.busy}
        disabled={disabled || !validHistoricalRequest(request)}
        onPress={() => void generate()}
      />
      {capture.attempt && (
        <Action
          title="Abandon report retry"
          disabled={capture.busy}
          onPress={() =>
            Alert.alert(
              "Abandon unresolved request?",
              "It may already have created a snapshot. A new generation uses a new identity.",
              [
                { text: "Keep retry", style: "cancel" },
                { text: "Abandon", onPress: capture.abandon },
              ],
            )
          }
        />
      )}
      {!!(error || capture.error || snap.error || rows.error || job.error) && (
        <StatusNotice tone="error">
          {snap.denied || rows.denied || job.denied
            ? notAvailableText
            : error || capture.error || snap.error || rows.error || job.error}
        </StatusNotice>
      )}
      {(snap.loading || rows.loading) && (
        <Text style={ui.subtitle} accessibilityRole="progressbar">
          Checking all current report sources…
        </Text>
      )}
      {(snap.denied || rows.denied) && (
        <StatusNotice tone="error">
          Report access changed. Generate a new report using current sources.
        </StatusNotice>
      )}
      {ready && snap.data && (
        <>
          <SectionHeading title="Snapshot summary" />
          <Text style={copyStyle.text}>
            Immutable snapshot · {snap.data.snapshot.request.reportZone} ·{" "}
            {snap.data.snapshot.rowCount} facts
          </Text>
          {snap.data.snapshot.summary.coverage.length > 0 && (
            <Text style={copyStyle.text}>
              Earlier history is unknown for some sources. Unavailable values
              are not perfect performance.
            </Text>
          )}
          {Object.values(snap.data.snapshot.summary.metrics).map((m) => (
            <Action
              key={m.code}
              title={`${metricLabels[m.code] ?? m.code}: ${metricValue(m)}${m.coverage.length ? " · incomplete coverage" : ""}`}
              selected={metric === m.code}
              onPress={() => {
                setMetric(m.code);
                setMembership("contributing");
                setCursor("");
              }}
            />
          ))}
          <ReportChoice
            label="Metric membership"
            value={membership}
            options={[
              { id: "contributing", name: "Contributing facts" },
              { id: "numerator", name: "Numerator facts" },
              { id: "denominator", name: "Denominator facts" },
            ]}
            onChange={(value) => {
              setMembership(value);
              setCursor("");
            }}
          />
          <Text style={ui.title}>{metricLabels[metric]}</Text>
          <Action
            title={
              exportAction.attempt
                ? "Retry same export request"
                : "Queue private CSV export"
            }
            busy={exportAction.busy}
            disabled={exportAction.busy}
            onPress={() => void queue()}
          />
          {previous && (
            <Action
              title="Compare with previous snapshot"
              onPress={() => setComparing(true)}
            />
          )}
        </>
      )}
      {ready &&
        comparison.ready &&
        comparison.data &&
        Object.entries(comparison.data.comparisons).map(([code, c]) => (
          <Text key={code}>
            {metricLabels[code]}: {metricValue(c.left)} → {metricValue(c.right)}{" "}
            ·{" "}
            {c.percentagePoints === null
              ? "Rate difference unavailable"
              : c.percentagePoints.toFixed(1) + " percentage points"}
          </Text>
        ))}
      {comparison.loading && (
        <Text style={copyStyle.text}>
          Checking both comparison source sets…
        </Text>
      )}
      {!!comparison.error && (
        <Text style={copyStyle.text}>
          {comparison.denied ? notAvailableText : comparison.error}
        </Text>
      )}
      {initialJob ? null : privateExport}
    </Box>
  );
  return (
    <FlatList
      showsVerticalScrollIndicator={false}
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={
        holdGeometry ? { minHeight: layout.height } : undefined
      }
      onContentSizeChange={(_width, height) => {
        if (ready && Number.isFinite(height))
          setLayout((previous) =>
            previous.key === layoutKey && previous.height === height
              ? previous
              : { key: layoutKey, height },
          );
      }}
      data={ready ? (rows.data?.rows ?? []) : []}
      keyExtractor={(r) => r.rowId}
      ListHeaderComponent={
        <Box style={copyStyle.stack}>
          {header}
          <IntelligenceLauncher
            label="Explain selected report facts"
            operation="report_explanation"
            choices={
              snap.ready && snapshotId
                ? [
                    {
                      label: "Selected historical report",
                      source: {
                        kind: "report_snapshot",
                        id: snapshotId,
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
        ready ? (
          <EmptyState
            title="No matching facts"
            description="Choose a different metric or membership view."
          />
        ) : undefined
      }
      renderItem={({ item: r }) => (
        <Box style={copyStyle.stack}>
          <Action
            title={`${r.state.code} · ${r.state.title || "Historical coverage"}`}
            onPress={() =>
              router.push({
                pathname: "/task/[id]",
                params: { id: r.taskId, company: w.company },
              })
            }
          />
          <Text style={copyStyle.text}>
            {r.kind} · version {r.taskVersion} ·{" "}
            {r.acceptanceKind?.replaceAll("_", " ")}{" "}
            {r.reason?.replaceAll("_", " ")} {r.entryDate}{" "}
            {r.hours ? `${r.hours} hours` : ""}{" "}
            {r.episodeIds?.length
              ? `Matching acceptance episodes: ${r.episodeIds.join(", ")}`
              : ""}
          </Text>
        </Box>
      )}
      ListFooterComponent={
        ready && rows.data?.cursor ? (
          <Action
            title="Load next 100 facts"
            onPress={() => setCursor(rows.data!.cursor)}
          />
        ) : undefined
      }
    />
  );
}
