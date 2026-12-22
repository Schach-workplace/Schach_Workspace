import { metricValue } from "../../shared/reports/types";
import { formatWorkDate } from "./workDates";
import type { ReportQuestionResult } from "./reportQuestions";
import { advice, historicalLabels, personName, taskDeadline } from "./reportPageLabels";

// A stand-alone print document. Never embed source URLs, IDs, auth headers or
// raw user markup in the system print preview.
function escapeText(value: unknown) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function reportHTML(result: ReportQuestionResult, pageNumber: number) {
  const { tasks, period, project, historical, detail, workload, coverage, window } = result;
  const lines: string[] = [];
  function heading(value: string) { lines.push("<h2>" + escapeText(value) + "</h2>"); }
  function fact(label: string, value: unknown) {
    lines.push("<p><strong>" + escapeText(label) + "</strong> " + escapeText(value) + "</p>");
  }
  fact("As of", formatWorkDate(result.asOf, result.timezone) + " · " + result.timezone);
  if (window?.from || window?.to) fact("Period", [window.from, window.to].filter(Boolean).join(" – "));
  if (project) {
    heading(project.name);
    fact("Status", project.status.replaceAll("_", " "));
    if (project.due) fact("Due", formatWorkDate(project.due));
    for (const [name, value] of Object.entries(project.counts)) fact(name.replaceAll("_", " "), value);
  }
  if (period) {
    heading("Current management report");
    fact("Tasks due", period.cohort);
    fact("Completed from due cohort", period.done);
    fact("Accepted in period", period.accepted);
    fact("Overdue", period.overdue);
    fact("Blocked", period.blocked);
    fact("In review", period.pending);
  }
  if (historical) {
    heading("Historical snapshot");
    for (const [code, metric] of Object.entries(historical.metrics))
      fact(historicalLabels[code] ?? code.replace(/[._]/g, " "), metricValue(metric));
    for (const note of historical.coverage) fact("Coverage", note);
  }
  if (workload) {
    heading("Workload");
    fact("Method", workload.methodDescription);
    fact("Unique remaining hours", workload.coverage.uniqueSelectedRemainingHours);
    for (const week of workload.weeks) {
      heading("Week of " + formatWorkDate(week.from));
      fact("Hours of weekly exposure", week.remainingHours);
      for (const person of week.people) fact(person.name, [
        person.remainingHours + " remaining hours",
        person.capacityState === "recorded_positive" && person.recordedCapacity + " capacity hours",
        person.utilization != null && person.utilization + "% utilization",
      ].filter(Boolean).join(" · "));
    }
  }
  if (tasks.length) {
    heading("Tasks on this page");
    for (const task of tasks) {
      lines.push("<section>");
      fact(task.code, task.title);
      fact("Status", task.status.replaceAll("_", " "));
      fact("Owner", personName(task.owner));
      if (task.reviewer) fact("Reviewer", personName(task.reviewer));
      fact("Due", taskDeadline(task, result.timezone));
      if (task.advice?.advisory) fact("Next action", advice[task.advice.reason]);
      lines.push("</section>");
    }
  }
  if (detail) {
    if (detail.blockerReason) fact("Blocker", detail.blockerReason);
    if (detail.deadlineChangeReason) fact("Deadline change", detail.deadlineChangeReason);
    for (const item of detail.dependencies)
      fact(item.code, [item.title, item.unresolved ? "Unresolved" : "Complete", personName(item.owner)].join(" · "));
    if (detail.dependenciesTruncated) fact("Dependencies", "Only the displayed dependencies are included.");
  }
  heading("Coverage");
  fact("Matching rows", result.metrics.total);
  fact("Undated tasks", coverage.undatedTasks);
  fact("Invalid deadlines", coverage.invalidDeadlines);
  fact("Unknown owners", coverage.unknownOwners);
  fact("Inactive owners", coverage.inactiveOwners);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>Workspace report</title><style>
    @page {margin:16mm} body{font:11pt/1.45 sans-serif;color:#232426;overflow-wrap:anywhere}
    h1{font-size:20pt} h2{font-size:14pt;break-after:avoid} p{margin:3pt 0;white-space:pre-wrap}
    section{border-top:1px solid #999;padding:8pt 0;break-inside:avoid}
  </style></head><body><h1>Workspace report</h1><p>Page ${pageNumber} only · Other pages excluded</p>
  ${lines.join("")}</body></html>`;
}
