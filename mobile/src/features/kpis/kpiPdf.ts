// M6-T02.4 (G-KPI-B04): the KPIs as a page (PDF). The server makes no PDF, so the phone prints one from the numbers
// that stand on the page. No task titles, no names of people and no addresses of the server are in it.
import type { MeasuredGoal } from "../../../../shared/goals/types";
import {
  finishedOnTime,
  goalWords,
  GROUP_TITLE,
  KPI_GROUPS,
  noFinishedWords,
  workDue,
  type KpiGroup,
  type KpiSummary,
} from "./kpiNumbers";

export type KpiPageContent = {
  time: string; // "1 to 23 December 2026"
  parts: readonly { title: string; lines: readonly (readonly [name: string, value: string])[] }[];
};

export function kpiPageContent(
  time: string,
  summary: KpiSummary,
  counts: Record<KpiGroup, number>,
  goals: readonly MeasuredGoal[],
): KpiPageContent {
  const onTime = finishedOnTime(summary);
  const due = workDue(summary);
  return {
    time,
    parts: [
      {
        title: "Finished on time",
        lines: [onTime ? [onTime.words, onTime.percent] : [noFinishedWords(summary), ""]],
      },
      { title: "Tasks today", lines: KPI_GROUPS.map((group) => [GROUP_TITLE[group], String(counts[group])] as const) },
      {
        title: "Work due this month",
        lines: [
          ["All tasks", String(due.total)],
          ["Accepted", String(due.accepted)],
          ["Late", String(due.late)],
          ["Blocked", String(due.blocked)],
        ],
      },
      {
        title: "Goals",
        lines: goals.map((goal) => {
          const { value, start, target, way } = goalWords(goal);
          return [`${goal.name}. ${start}. ${target}. ${way}`, value] as const;
        }),
      },
    ],
  };
}

const safe = (words: string) => words.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

export function kpiPageHtml({ time, parts }: KpiPageContent): string {
  const tables = parts
    .filter(({ lines }) => lines.length)
    .map(
      ({ title, lines }) =>
        `<h2>${safe(title)}</h2><table>${lines
          .map(([name, value]) => `<tr><td>${safe(name)}</td><td class="number">${safe(value)}</td></tr>`)
          .join("")}</table>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>KPIs</title><style>
@page{margin:16mm} body{font:12pt/1.45 sans-serif;overflow-wrap:anywhere}
h1{font-size:20pt;margin:0} h2{font-size:14pt;break-after:avoid} p{margin:3pt 0}
table{width:100%;border-collapse:collapse} tr{break-inside:avoid}
td{border-bottom:1px solid;padding:5pt 0} .number{text-align:right;font-weight:bold;white-space:nowrap;padding-left:12pt}
</style></head><body><h1>KPIs</h1><p>${safe(time)}</p>${tables}
<p>Finished on time counts the first deadline. A task can be both late and blocked.</p></body></html>`;
}
