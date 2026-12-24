// M4-T03.1: the templates of the company: all pages of the list, and what one template makes of a new task.
import { useEffect, useState } from "react";
import type { ProjectDetail, TaskTemplateView, TemplatePreview } from "../../../../shared/business/types";
import { client } from "../../client";
import { useWorkspace } from "../shell/WorkspaceProvider";

type Kind = TaskTemplateView["kind"];
type Page = { templates: TaskTemplateView[]; nextCursor?: string };

/** The server gives 50 at a time. Archived templates are for the page that manages them, not for a new task. */
export async function readTemplates(
  company: string,
  kind: Kind,
  { withArchived = false } = {},
): Promise<TaskTemplateView[]> {
  const found = new Map<string, TaskTemplateView>();
  const asked = new Set<string>();
  let cursor = "";
  do {
    asked.add(cursor);
    const page = await client.request<Page>(
      `/companies/${company}/task-templates?kind=${kind}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    for (const template of page.templates) found.set(template.id, template);
    cursor = page.nextCursor ?? "";
  } while (cursor && !asked.has(cursor));
  return [...found.values()].filter(({ archived }) => withArchived || !archived);
}

/** One template as it is now. */
export const readOneTemplate = async (company: string, id: string): Promise<TaskTemplateView> =>
  (await client.request<{ template: TaskTemplateView }>(`/companies/${company}/task-templates/${encodeURIComponent(id)}`))
    .template;

/** What the server makes of a template, with today as its first day. `unresolved` names what it could not decide. */
export async function readTemplate(
  company: string,
  id: string,
  { today, projectId }: { today: string; projectId: string },
): Promise<{ template: TaskTemplateView; preview: TemplatePreview }> {
  const path = `/companies/${company}/task-templates/${encodeURIComponent(id)}`;
  const [{ template }, project] = await Promise.all([
    client.request<{ template: TaskTemplateView }>(path),
    projectId
      ? client.request<ProjectDetail>(`/companies/${company}/projects/${encodeURIComponent(projectId)}`)
      : null,
  ]);
  const preview = await client.request<TemplatePreview>(`${path}/preview`, "POST", {
    expectedTemplateVersion: template.version,
    fields: {},
    anchorDate: today,
    projectId,
    expectedProjectVersion: project?.project.version ?? 0,
  });
  return { template, preview };
}

/**
 * @param wanted the list is read when it is needed for the first time, and then kept while the page is open.
 * @param withArchived for the page that manages the templates.
 */
export function useTaskTemplates(kind: Kind, wanted: boolean, withArchived = false) {
  const { company } = useWorkspace();
  const [answer, setAnswer] = useState<TaskTemplateView[] | "failed" | null>(null);
  const waiting = wanted && !answer;

  useEffect(() => {
    if (!waiting) return;
    let current = true;
    const generation = client.generation;
    const take = (next: TaskTemplateView[] | "failed") => {
      if (current && client.generation === generation) setAnswer(next);
    };
    readTemplates(company, kind, { withArchived }).then(take, () => take("failed"));
    return () => {
      current = false;
    };
  }, [company, kind, waiting, withArchived]);

  return {
    /** null while they are on their way, or when that failed. */
    templates: Array.isArray(answer) ? answer : null,
    failed: answer === "failed",
    retry: () => setAnswer(null),
  };
}
