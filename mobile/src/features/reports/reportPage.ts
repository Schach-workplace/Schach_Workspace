// M6-T05.4 (G-KPI-C16): the report as a page (PDF). The server makes no PDF, so the phone prints one from the
// numbers that stand on the page. No task titles, no IDs and no addresses of the server are in it.
import { File } from "expo-file-system";
import { printToFileAsync } from "expo-print";
import * as Sharing from "expo-sharing";

export const countWords = (count: number) => (count === 1 ? "1 task" : `${count} tasks`);

export type ReportPageContent = {
  time: string; // "1 to 23 December 2026"
  filters: string; // "All people, departments and projects"
  parts: readonly { title: string; lines: readonly (readonly [name: string, value: string])[] }[];
};

const safe = (words: string) =>
  words.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

export function reportPageHtml({ time, filters, parts }: ReportPageContent): string {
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
<title>Report</title><style>
@page{margin:16mm} body{font:12pt/1.45 sans-serif;overflow-wrap:anywhere}
h1{font-size:20pt;margin:0} h2{font-size:14pt;break-after:avoid} p{margin:3pt 0}
table{width:100%;border-collapse:collapse} tr{break-inside:avoid}
td{border-bottom:1px solid;padding:5pt 0} .number{text-align:right;font-weight:bold}
</style></head><body><h1>Report</h1><p>${safe(time)}</p><p>${safe(filters)}</p>${tables}</body></html>`;
}

/** Makes the PDF, opens the share page of the phone and deletes the file, also after a failure. */
export async function shareReportPage(html: string, current: () => boolean): Promise<void> {
  const { uri } = await printToFileAsync({ html });
  const file = new File(uri);
  try {
    if (!current()) throw new Error("Company access changed.");
    if (!(await Sharing.isAvailableAsync())) throw new Error("This phone cannot share files.");
    await Sharing.shareAsync(uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf", dialogTitle: "Share report" });
  } finally {
    if (file.exists) file.delete();
  }
}
