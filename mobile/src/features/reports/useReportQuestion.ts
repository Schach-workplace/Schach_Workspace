// M6-T07.1: ask one of the questions, get the answer page by page, print or share it. No look. The logic comes from
// src/ReportQuestionsPanel.tsx: an answer belongs to one person, company and set of rights, and goes away with them.
import { useEffect, useRef, useState } from "react";
import { client, NativeApiError } from "../../client";
import { useExecutionRead } from "../../execution";
import { reportHTML } from "../../printReport";
import {
  questionIntent,
  reportQuestionCSV,
  supportedQuestionOptions,
  type DimensionFilters,
  type ReportQuestion,
  type ReportQuestionCapabilities,
  type ReportQuestionResult,
  type ReportQuestionSelection,
} from "../../reportQuestions";
import { companyDate, shiftDate } from "../../workDates";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { CHANGED, findQuestion, NOT_PRINTED, NOT_SHARED, NOT_UNDERSTOOD, questionErrorText } from "./questionWords";

export type QuestionDraft = Required<DimensionFilters> & { from: string; to: string; taskRef: string; snapshotId: string };
export type Missing = { field: keyof QuestionDraft; text: string };
type Page = { query: ReportQuestion; result: ReportQuestionResult };
type Activity = "find" | "ask" | "more" | "print" | "table";

/** All pages that are on the screen, as one answer. */
export function joinPages(pages: readonly ReportQuestionResult[]): ReportQuestionResult {
  const [first] = pages;
  const last = pages[pages.length - 1];
  if (pages.length === 1) return first;
  const sum = (key: "unknownOwners" | "inactiveOwners" | "undatedTasks" | "invalidDeadlines") =>
    pages.reduce((all, { coverage }) => all + coverage[key], 0);
  return {
    ...first,
    tasks: pages.flatMap(({ tasks }) => tasks),
    sources: pages.flatMap(({ sources }) => sources),
    pagination: last.pagination,
    coverage: {
      ...first.coverage,
      unknownOwners: sum("unknownOwners"),
      inactiveOwners: sum("inactiveOwners"),
      undatedTasks: sum("undatedTasks"),
      invalidDeadlines: sum("invalidDeadlines"),
    },
  };
}

function idOfName(rows: readonly { id: string; name: string }[], name?: string) {
  if (!name) return "";
  const same = rows.filter((one) => one.name.trim().toLowerCase() === name.trim().toLowerCase());
  return same.length === 1 ? same[0].id : "";
}

/** @param scope changes with the person, the company and their rights */
export function useReportQuestion(capabilities: ReportQuestionCapabilities, scope: string) {
  const w = useWorkspace();
  const zone = w.work?.company.timezone || "UTC";
  const today = companyDate(new Date(), zone);
  const monday = shiftDate(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  const empty: QuestionDraft = {
    departmentId: "",
    ownerId: "",
    projectId: "",
    taskRef: "",
    snapshotId: "",
    from: monday,
    to: today,
  };
  const options = supportedQuestionOptions(capabilities).map(({ value }) => value);

  const [wording, setWording] = useState("");
  const [selection, setSelection] = useState<ReportQuestionSelection | null>(null);
  const [draft, setDraft] = useState(empty);
  // The words named a department, but not one clear department
  const [askDepartment, setAskDepartment] = useState(false);
  const [missing, setMissing] = useState<Missing | null>(null);

  const rights = JSON.stringify([scope, w.recordEpoch, w.foreground]);
  const [answerNow, setAnswer] = useState<{ rights: string; pages: Page[] } | null>(null);
  const [errorNow, setErrorNow] = useState<{ rights: string; text: string } | null>(null);
  const [activityNow, setActivity] = useState<{ rights: string; kind: Activity; job: AbortController } | null>(null);
  const pages = answerNow?.rights === rights ? answerNow.pages : [];
  const activity = activityNow?.rights === rights ? activityNow.kind : null;
  const error = errorNow?.rights === rights ? errorNow.text : "";
  const setError = (text: string) => setErrorNow(text ? { rights, text } : null);

  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [rights],
  );

  const fields = (one: ReportQuestionSelection | null) =>
    !one || one === "historical"
      ? []
      : (capabilities.intents.find(({ intent }) => intent === questionIntent(one))?.filters ?? []);
  const shown = fields(selection);
  const needsProject = selection === "project_status";
  const projects = useExecutionRead<{ projects: { id: string; name: string }[] }>(
    "/projects",
    needsProject || shown.includes("projectId") || !!wording.trim(),
  );
  const projectRows = projects.data?.projects ?? [];
  const departments = w.work?.departments ?? [];

  /** Stops what is on its way and takes the old answer away. */
  function clear() {
    pending.current?.abort();
    pending.current = null;
    setActivity(null);
    setError("");
    setMissing(null);
    setAnswer(null);
  }

  function begin(kind: Activity) {
    if (pending.current || !w.foreground) return null;
    const controller = new AbortController();
    const generation = client.generation;
    pending.current = controller;
    setError("");
    setActivity({ rights, kind, job: controller });
    const current = () =>
      pending.current === controller && !controller.signal.aborted && generation === client.generation;
    return {
      signal: controller.signal,
      current,
      end() {
        if (pending.current === controller) pending.current = null;
        // Also when it was stopped: the same rights can come back, and then nothing may still turn
        setActivity((now) => (now?.job === controller ? null : now));
      },
    };
  }

  const request = (query: ReportQuestion, signal: AbortSignal) =>
    client.requestReportQuestion<ReportQuestionResult>(w.company, "/reports/questions", "POST", query, signal);

  function choose(next: ReportQuestionSelection | null) {
    clear();
    setSelection(next);
    setDraft(empty);
    setAskDepartment(false);
    if (next) setWording("");
  }

  function take(found: NonNullable<ReturnType<typeof findQuestion>>) {
    if (found.department && !fields(found.selection).includes("departmentId")) {
      setError(NOT_UNDERSTOOD);
      return;
    }
    const departmentId = idOfName(departments, found.department);
    setSelection(found.selection);
    setDraft({
      ...empty,
      departmentId,
      projectId: found.selection === "project_status" ? idOfName(projectRows, found.reference) : "",
      taskRef: found.selection === "task_detail" ? (found.reference ?? "") : "",
    });
    const unclear = !!found.department && !departmentId;
    setAskDepartment(unclear);
    if (unclear) setMissing({ field: "departmentId", text: "Choose the department." });
  }

  /** Finds the question behind the written words. It asks nothing yet. */
  async function find() {
    const question = wording.trim();
    if (pending.current) return;
    clear();
    if (!question) {
      setError("Write a question first.");
      return;
    }
    const found = findQuestion(question);
    if (found && options.includes(found.selection)) {
      take(found);
      return;
    }
    if (found || !capabilities.wordingRouting) {
      setError(NOT_UNDERSTOOD);
      return;
    }
    const job = begin("find");
    if (!job) return;
    try {
      const reply = await client.requestReportQuestion<{ selection?: ReportQuestionSelection }>(
        w.company,
        "/reports/questions/route",
        "POST",
        { question },
        job.signal,
      );
      if (!job.current()) return;
      const { selection: said } = reply;
      if (said && questionIntent(said) === "task_list" && options.includes(said)) take({ selection: said });
      else setError(NOT_UNDERSTOOD);
    } catch (problem) {
      if (job.current()) setError(questionErrorText(problem));
    } finally {
      job.end();
    }
  }

  /** The question for the server, or the field that is missing. */
  function build(): { query: ReportQuestion } | { missing: Missing } | null {
    if (!selection) return null;
    const { from, to, taskRef, snapshotId, projectId } = draft;
    if (askDepartment && !draft.departmentId) return { missing: { field: "departmentId", text: "Choose the department." } };
    const filters: DimensionFilters = {};
    for (const field of shown) if (draft[field]) filters[field] = draft[field];
    switch (selection) {
      case "task_detail":
        return taskRef.trim()
          ? { query: { intent: selection, filters: { taskRef: taskRef.trim() } } }
          : { missing: { field: "taskRef", text: "Write the code or the name of the task." } };
      case "project_status":
        return projectId
          ? { query: { intent: selection, filters: { projectId } } }
          : { missing: { field: "projectId", text: "Choose the project." } };
      case "historical":
        return snapshotId
          ? { query: { intent: "period_report", filters: { snapshotId } } }
          : { missing: { field: "snapshotId", text: "Choose the copy." } };
      case "work_summary":
      case "period_report":
        return from <= to
          ? { query: { intent: selection, filters: { ...filters, from, to } } }
          : { missing: { field: "to", text: "The last day is before the first day." } };
      default:
        return { query: { intent: "task_list", filters: { ...filters, mode: selection } } };
    }
  }

  async function read(query: ReportQuestion, before: Page[], kind: "ask" | "more") {
    const job = begin(kind);
    if (!job) return;
    if (kind === "ask") setAnswer(null);
    try {
      const result = await request(query, job.signal);
      if (job.current()) setAnswer({ rights, pages: [...before, { query, result }] });
    } catch (problem) {
      if (!job.current()) return;
      setError(questionErrorText(problem));
      // A refusal or a changed list: the rows on the screen are not true any more
      if (problem instanceof NativeApiError && problem.status > 0 && problem.status < 500) setAnswer(null);
    } finally {
      job.end();
    }
  }

  /** false: something is missing, and its field says what. */
  function ask(): boolean {
    const built = build();
    if (!built) return false;
    if ("missing" in built) {
      setMissing(built.missing);
      return false;
    }
    setMissing(null);
    void read(built.query, [], "ask");
    return true;
  }

  function more() {
    const last = pages.at(-1);
    const cursor = last?.result.pagination.nextCursor;
    if (!last || last.query.intent !== "task_list" || !cursor || activity) return;
    void read({ intent: "task_list", filters: { ...last.query.filters, cursor } }, pages, "more");
  }

  /** Reads the shown pages once more. Only when they are still the same, they leave the app. */
  async function send(kind: "print" | "table"): Promise<boolean> {
    const before = pages;
    if (!before.length) return false;
    const job = begin(kind);
    if (!job) return false;
    try {
      const again: Page[] = [];
      for (const { query } of before) {
        again.push({ query, result: await request(query, job.signal) });
        if (!job.current()) return false;
      }
      const seen = joinPages(before.map(({ result }) => result));
      const fresh = joinPages(again.map(({ result }) => result));
      setAnswer({ rights, pages: again });
      if (kind === "table") {
        const table = reportQuestionCSV(fresh.tasks);
        if (fresh.choices?.length || !fresh.tasks.length || table !== reportQuestionCSV(seen.tasks)) {
          setError(CHANGED);
          return false;
        }
        const { shareDocument } = await import("../../shareDocument");
        if (!job.current()) return false;
        await shareDocument("workspace-tasks.csv", table, job.current, {
          mimeType: "text/csv",
          UTI: "public.comma-separated-values-text",
          dialogTitle: "Share the table",
        });
        return true;
      }
      // Each answer of now has a new time: that alone is no change
      const reviewed = seen.basis === "live" && fresh.basis === "live" ? { ...seen, asOf: fresh.asOf } : seen;
      const html = reportHTML(fresh, 1);
      if (fresh.choices?.length || seen.basis !== fresh.basis || html !== reportHTML(reviewed, 1)) {
        setError(CHANGED);
        return false;
      }
      const { printPage } = await import("../../reportPrinter");
      if (!job.current()) return false;
      await printPage(html, job.current);
      return true;
    } catch (problem) {
      if (!job.current()) return false;
      if (problem instanceof NativeApiError) {
        setAnswer(null);
        setError(questionErrorText(problem));
      } else setError(kind === "print" ? NOT_PRINTED : NOT_SHARED);
      return false;
    } finally {
      job.end();
    }
  }

  const result = w.foreground && pages.length ? joinPages(pages.map((page) => page.result)) : null;
  return {
    zone,
    options,
    wording,
    setWording(text: string) {
      setWording(text);
      setError("");
    },
    find,
    selection,
    choose,
    draft,
    change(patch: Partial<QuestionDraft>) {
      clear();
      setDraft((old) => ({ ...old, ...patch }));
    },
    fields: shown,
    needsProject,
    needsDates: selection === "work_summary" || selection === "period_report",
    askDepartment,
    projects: projectRows,
    departments,
    missing,
    ask,
    /** One of several tasks with the same name. */
    askTask: (taskId: string) => void read({ intent: "task_detail", filters: { taskId } }, [], "ask"),
    result,
    hasMore: !!result?.pagination.hasMore && !!result.pagination.nextCursor && result.intent === "task_list",
    more,
    send,
    activity,
    error,
  };
}
export type ReportQuestionState = ReturnType<typeof useReportQuestion>;
