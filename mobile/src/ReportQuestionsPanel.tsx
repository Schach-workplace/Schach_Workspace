import { useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { ScrollView } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { router } from "expo-router";
import { Action, ui } from "./ConnectUI";
import { SectionHeading, StatusNotice, Surface, mobileUI } from "./MobileUI";
import { reportHTML } from "./printReport";
import { ReportChoice, ReportField } from "./ReportControls";
import { ReportQuestionResultView } from "./ReportQuestionResultView";
import { client, NativeApiError } from "./client";
import { confirmAction } from "./confirmAction";
import { copy } from "./copy";
import { useExecutionRead, type ExecutionProject } from "./execution";
import {
  interpretReportQuestion,
  questionIntent,
  reportQuestionCSV,
  supportedQuestionOptions,
  type DimensionFilters,
  type ReportQuestion,
  type ReportQuestionCapabilities,
  type ReportQuestionResult,
  type ReportQuestionSelection,
} from "./reportQuestions";
import { companyDate, shiftDate } from "./workDates";
import { useWorkspace } from "./Workspace";

type Draft = Required<DimensionFilters> & {
  from: string;
  to: string;
  taskRef: string;
  snapshotId: string;
};

type ReportPage = {
  query: ReportQuestion;
  result: ReportQuestionResult;
  previous: ReportQuestion[];
};
type Activity = "report" | "proposal" | "export";

function reportError(error: unknown) {
  if (error instanceof NativeApiError) {
    if ([401, 403, 404].includes(error.status))
      return "This task, report, or filter is unavailable in your workspace.";
    if (error.status === 409)
      return "This report changed. Run it again from the first page.";
    if (error.status === 422 || error.status === 400) return error.message;
  }
  return "Could not load this report. Try again.";
}

function reportDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

function findName(records: { id: string; name: string }[], name?: string) {
  if (!name) return "";
  const matches = records.filter(
    (record) => record.name.trim().toLowerCase() === name.trim().toLowerCase(),
  );
  return matches.length === 1 ? matches[0].id : "";
}

export default function ReportQuestionsPanel({
  capabilities,
}: {
  capabilities: ReportQuestionCapabilities;
}) {
  const w = useWorkspace();
  const work = w.work;
  const options = supportedQuestionOptions(capabilities);
  const timezone = work?.company.timezone ?? "UTC";
  const today = companyDate(new Date(), timezone);
  const monday = shiftDate(
    today,
    -((new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7),
  );
  const emptyDraft: Draft = {
    departmentId: "",
    ownerId: "",
    projectId: "",
    taskRef: "",
    snapshotId: "",
    from: monday,
    to: today,
  };
  const [selection, setSelection] = useState<ReportQuestionSelection>(
    options[0]?.value ?? "pending",
  );
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [wording, setWording] = useState("");
  const [matchedWording, setMatchedWording] = useState("");
  const [departmentRequired, setDepartmentRequired] = useState(false);
  const [activity, setActivity] = useState<Activity>();
  const [error, setError] = useState("");
  const [page, setPage] = useState<ReportPage>();
  const pending = useRef<AbortController | undefined>(undefined);
  const reportScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);

  const intent = questionIntent(selection);
  const allowedFields =
    capabilities.intents.find((entry) => entry.intent === intent)?.filters ??
    [];
  const fields = selection === "historical" ? [] : allowedFields;
  const showDates =
    selection === "period_report" || selection === "work_summary";
  const selectProject = selection === "project_status";
  const showProjects = selectProject || fields.includes("projectId");
  const projects = useExecutionRead<{ projects: ExecutionProject[] }>(
    "/projects",
    showProjects || !!wording.trim(),
  );
  const projectChoices = projects.ready ? (projects.data?.projects ?? []) : [];
  const departments = work?.departments ?? [];
  const busy = !!activity;

  function clearResult() {
    pending.current?.abort();
    pending.current = undefined;
    setActivity(undefined);
    setError("");
    setPage(undefined);
  }

  function choose(value: ReportQuestionSelection) {
    clearResult();
    setSelection(value);
    setDraft(emptyDraft);
    setWording("");
    setMatchedWording("");
    setDepartmentRequired(false);
  }

  function updateDraft(change: Partial<Draft>) {
    clearResult();
    setDraft((current) => ({ ...current, ...change }));
  }

  function begin(next: Activity) {
    if (pending.current) return;
    const controller = new AbortController();
    const generation = client.generation;
    pending.current = controller;
    setError("");
    setActivity(next);
    return {
      signal: controller.signal,
      current: () =>
        pending.current === controller &&
        !controller.signal.aborted &&
        generation === client.generation,
      complete: () => {
        if (
          pending.current !== controller ||
          controller.signal.aborted ||
          generation !== client.generation
        )
          return;
        pending.current = undefined;
        setActivity(undefined);
      },
    };
  }

  function applyProposal(
    question: string,
    proposal: NonNullable<ReturnType<typeof interpretReportQuestion>>,
  ) {
    const proposedFields =
      capabilities.intents.find(
        (entry) => entry.intent === questionIntent(proposal.selection),
      )?.filters ?? [];
    if (proposal.department && !proposedFields.includes("departmentId")) {
      setError(
        "Choose a report that supports department filters or clarify your question.",
      );
      return;
    }
    const departmentId = findName(departments, proposal.department);
    const projectId =
      proposal.selection === "project_status"
        ? findName(projectChoices, proposal.reference)
        : "";
    setSelection(proposal.selection);
    setDraft({
      ...emptyDraft,
      departmentId,
      projectId,
      taskRef:
        proposal.selection === "task_detail" ? (proposal.reference ?? "") : "",
    });
    setMatchedWording(question);
    setDepartmentRequired(!!proposal.department && !departmentId);
    if (proposal.department && !departmentId)
      setError("Choose the department to confirm the scope.");
    if (proposal.selection === "project_status" && !projectId)
      setError("Choose the project to confirm the scope.");
  }

  async function suggestReport() {
    const question = wording.trim();
    if (!question || pending.current) return;
    clearResult();
    setMatchedWording("");
    const proposal = interpretReportQuestion(question);
    if (proposal && options.some(({ value }) => value === proposal.selection)) {
      applyProposal(question, proposal);
      return;
    }
    const clarify = "Choose a supported report or clarify your question.";
    if (proposal || !capabilities.wordingRouting) {
      setError(clarify);
      return;
    }
    const job = begin("proposal");
    if (!job) return;
    try {
      const reply = await client.requestReportQuestion<{
        selection?: ReportQuestionSelection;
      }>(
        w.company,
        "/reports/questions/route",
        "POST",
        { question },
        job.signal,
      );
      if (!job.current()) return;
      if (
        reply.selection &&
        questionIntent(reply.selection) === "task_list" &&
        options.some(({ value }) => value === reply.selection)
      )
        applyProposal(question, { selection: reply.selection });
      else setError(clarify);
    } catch {
      if (job.current())
        setError(
          "Could not match your question. Try again or choose a report.",
        );
    } finally {
      job.complete();
    }
  }

  function selectedQuestion(): ReportQuestion | undefined {
    if (
      !options.some(({ value }) => value === selection) ||
      (wording.trim() && wording.trim() !== matchedWording) ||
      (departmentRequired && !draft.departmentId)
    )
      return;
    const { from, to, taskRef, snapshotId, projectId } = draft;
    const dimensions: DimensionFilters = {};
    for (const field of fields) {
      if (draft[field]) dimensions[field] = draft[field];
    }
    switch (selection) {
      case "task_detail":
        return taskRef.trim()
          ? { intent: selection, filters: { taskRef: taskRef.trim() } }
          : undefined;
      case "project_status":
        return projectChoices.some((project) => project.id === projectId)
          ? { intent: selection, filters: { projectId } }
          : undefined;
      case "historical":
        return snapshotId.trim()
          ? {
              intent: "period_report",
              filters: { snapshotId: snapshotId.trim() },
            }
          : undefined;
      case "work_summary":
      case "period_report":
        return reportDate(from) && reportDate(to) && from <= to
          ? { intent: selection, filters: { ...dimensions, from, to } }
          : undefined;
      default:
        return {
          intent: "task_list",
          filters: { ...dimensions, mode: selection },
        };
    }
  }

  async function runReport(
    query: ReportQuestion,
    previous: ReportQuestion[] = [],
  ) {
    const job = begin("report");
    if (!job) return;
    setPage(undefined);
    try {
      const result = await client.requestReportQuestion<ReportQuestionResult>(
        w.company,
        "/reports/questions",
        "POST",
        query,
        job.signal,
      );
      if (job.current()) setPage({ query, result, previous });
    } catch (error) {
      if (job.current()) setError(reportError(error));
    } finally {
      job.complete();
    }
  }

  async function exportPage(printing = false) {
    if (!page || page.result.choices?.length) return;
    if (!printing && (!page.result.tasks.length || page.result.intent === "task_detail")) return;
    const job = begin("export");
    if (!job) return;
    const { query, result, previous } = page;
    try {
      const confirmed = await confirmAction(printing ? {
        title: "Print this report page?",
        description: "Only the current page will be printed. Printed copies remain outside Workspace.",
        confirmLabel: "Print page",
      } : {
        title: "Share this report page?",
        description:
          "The CSV includes the authorized task rows on this page. Shared copies remain outside Workspace.",
        confirmLabel: "Share CSV",
      });
      if (!confirmed || !job.current()) return;
      const fresh = await client.requestReportQuestion<ReportQuestionResult>(
        w.company,
        "/reports/questions",
        "POST",
        query,
        job.signal,
      );
      if (!job.current()) return;
      setPage({ query, result: fresh, previous });
      if (printing) {
        const number = previous.length + 1;
        // A live read always gets a new timestamp. Compare what was reviewed
        // without treating the time of this read as an edit to the report.
        const reviewed = result.basis === "live" && fresh.basis === "live"
          ? { ...result, asOf: fresh.asOf } : result;
        if (fresh.choices?.length || result.basis !== fresh.basis || reportHTML(fresh, number) !== reportHTML(reviewed, number)) {
          setError("This page changed. Review the current result before printing.");
          return;
        }
        const { printPage } = await import("./reportPrinter");
        if (job.current()) await printPage(reportHTML(fresh, number), job.current);
        return;
      }
      const csv = reportQuestionCSV(fresh.tasks);
      if (
        fresh.choices?.length ||
        !fresh.tasks.length ||
        csv !== reportQuestionCSV(result.tasks)
      ) {
        setError("This page changed. Review the current rows before sharing.");
        return;
      }
      const { shareDocument } = await import("./shareDocument");
      if (!job.current()) return;
      await shareDocument("report-task-page.csv", csv, job.current, {
        mimeType: "text/csv",
        UTI: "public.comma-separated-values-text",
        dialogTitle: "Share authorized report page",
      });
    } catch (error) {
      if (!job.current()) return;
      if (error instanceof NativeApiError) {
        setPage(undefined);
        setError(reportError(error));
      } else {
        setError(printing ? "Printing was canceled or unavailable." : "Could not share this report page. Try again.");
      }
    } finally {
      job.complete();
    }
  }

  if (!work || !w.foreground || !options.length) return null;
  const query = selectedQuestion();
  const result = page?.result;
  const cursor = result?.pagination.nextCursor;
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      ref={reportScroll}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={copy.stack}
    >
      <Surface>
        <SectionHeading
          title="Ask about tasks"
          description="Choose a report or use a short question to suggest one."
        />
        <Box style={copy.stack}>
          <Text style={copy.text}>Question</Text>
          <TextInput
            accessibilityLabel="Question"
            placeholder="Which tasks are overdue?"
            placeholderTextColor={mobileUI.secondary.color}
            maxLength={500}
            value={wording}
            style={ui.input}
            onChangeText={(value) => {
              clearResult();
              setWording(value);
              setMatchedWording("");
              setDepartmentRequired(false);
            }}
          />
          <Action
            title="Suggest report"
            disabled={busy || !wording.trim()}
            onPress={() => void suggestReport()}
          />
          {!!wording && (
            <Action title="Clear question" onPress={() => choose(selection)} />
          )}
        </Box>
        <ReportChoice
          label="Report type"
          value={selection}
          options={options.map(({ value, label }) => ({
            id: value,
            name: label,
          }))}
          onChange={(value) => {
            const choice = options.find((option) => option.value === value);
            if (choice) choose(choice.value);
          }}
        />
        {selection === "task_detail" && (
          <ReportField
            label="Task code or title"
            value={draft.taskRef}
            onChange={(taskRef) => updateDraft({ taskRef })}
          />
        )}
        {selection === "historical" && (
          <ReportField
            label="Snapshot ID"
            value={draft.snapshotId}
            onChange={(snapshotId) => updateDraft({ snapshotId })}
          />
        )}
        {fields.includes("departmentId") && (
          <ReportChoice
            label="Department"
            value={draft.departmentId}
            options={[
              ...(departmentRequired
                ? []
                : [{ id: "", name: "All visible departments" }]),
              ...departments,
            ]}
            onChange={(departmentId) => updateDraft({ departmentId })}
          />
        )}
        {fields.includes("ownerId") && (
          <ReportChoice
            label="Owner"
            value={draft.ownerId}
            options={[{ id: "", name: "All visible owners" }, ...work.people]}
            onChange={(ownerId) => updateDraft({ ownerId })}
          />
        )}
        {showProjects && (
          <ReportChoice
            label="Project"
            value={draft.projectId}
            options={[
              ...(selectProject
                ? []
                : [{ id: "", name: "All visible projects" }]),
              ...projectChoices,
            ]}
            authorized={projects.ready}
            onChange={(projectId) => updateDraft({ projectId })}
          />
        )}
        {showDates && (
          <>
            <ReportField
              label="Start date"
              calendar="date"
              timezone={timezone}
              value={draft.from}
              onChange={(from) => updateDraft({ from })}
            />
            <ReportField
              label="End date"
              calendar="date"
              timezone={timezone}
              value={draft.to}
              onChange={(to) => updateDraft({ to })}
            />
            {draft.from > draft.to && (
              <StatusNotice tone="error">
                Choose an end date on or after the start date.
              </StatusNotice>
            )}
          </>
        )}
        {!!matchedWording && !page && (
          <Text style={mobileUI.secondary}>
            Review the suggested report and filters, then run it.
          </Text>
        )}
        <Action
          title="Run report"
          primary
          disabled={busy || !query}
          onPress={() => query && void runReport(query)}
        />
      </Surface>
      {activity && (
        <StatusNotice>
          {activity === "proposal"
            ? "Matching your question…"
            : activity === "report"
              ? "Loading report…"
              : "Preparing CSV…"}
        </StatusNotice>
      )}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      {page && result && (
        <Surface
          onLayout={({ nativeEvent: { layout } }) =>
            reportScroll.current?.scrollTo({ y: layout.y, animated: false })
          }
        >
          <SectionHeading
            title={
              options.find((option) => option.value === selection)?.label ??
              "Report result"
            }
          />
          {result.choices?.length ? (
            <>
              <Text style={copy.text}>
                Several visible tasks match. Choose a task.
              </Text>
              {result.choices.map((task) => (
                <Action
                  key={task.id}
                  title={[task.code, task.title].filter(Boolean).join(" · ")}
                  disabled={busy}
                  onPress={() =>
                    void runReport({
                      intent: "task_detail",
                      filters: { taskId: task.id },
                    })
                  }
                />
              ))}
            </>
          ) : (
            <>
              <ReportQuestionResultView
                result={result}
                onOpenTask={(id) =>
                  router.push({
                    pathname: "/task/[id]",
                    params: { id, company: w.company },
                  })
                }
                onOpenSnapshot={(id) =>
                  router.push({
                    pathname: "/report/[id]",
                    params: { id, company: w.company },
                  })
                }
              />
              <Action title="Print report page" disabled={busy} onPress={() => void exportPage(true)} />
              {result.tasks.length > 0 && result.intent !== "task_detail" && (
                <>
                  <Text style={ui.subtitle}>Page {page.previous.length + 1} · {result.tasks.length} {result.tasks.length === 1 ? "task" : "tasks"} in this CSV. Other pages are excluded.</Text>
                  <Action title="Share page CSV" disabled={busy} onPress={() => void exportPage()} />
                </>
              )}
              {page.previous.length > 0 && (
                <Action
                  title="Previous page"
                  disabled={busy}
                  onPress={() => {
                    const previous = page.previous.at(-1);
                    if (previous)
                      void runReport(previous, page.previous.slice(0, -1));
                  }}
                />
              )}
              {page.query.intent === "task_list" &&
                result.pagination.hasMore &&
                cursor && (
                  <Action
                    title="Next page"
                    disabled={busy}
                    onPress={() => {
                      if (page.query.intent === "task_list")
                        void runReport(
                          {
                            intent: "task_list",
                            filters: { ...page.query.filters, cursor },
                          },
                          [...page.previous, page.query],
                        );
                    }}
                  />
                )}
            </>
          )}
        </Surface>
      )}
    </ScrollView>
  );
}
