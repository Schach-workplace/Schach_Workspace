// M3-T07.1: one request for AI help and its result. It is read again every few seconds. The last answer stays while
// the next one is on its way, but never after the server refused it.
import { router } from "expo-router";
import { useState } from "react";
import { intelligenceSourcePath } from "../../../../../shared/intelligence/resultLifecycle";
import type { IntelligenceJob, IntelligenceSource } from "../../../../../shared/intelligence/types";
import { intelligenceRequest, useIntelligence } from "../../../intelligenceClient";
import { useWorkspace } from "../../shell/WorkspaceProvider";

type Kept = { job?: IntelligenceJob; problem?: "refused" | "failed" };

/** Give the page a key with company, person, access and the ID. */
export function useHelpJob(jobId: string) {
  const { company, foreground } = useWorkspace();
  const read = useIntelligence(jobId);
  const [kept, setKept] = useState<Kept>({});
  const now: Kept = read.data
    ? { job: read.data }
    : read.denied
      ? { problem: "refused" }
      : read.error
        ? { job: kept.job, problem: "failed" }
        : foreground || kept.problem === "refused"
          ? kept
          : {};
  if (now.job !== kept.job || now.problem !== kept.problem) setKept(now);

  const { job, problem } = now;
  return {
    status: job ? ("ready" as const) : problem === "refused" ? ("refused" as const) : problem ? ("failed" as const) : ("loading" as const),
    /** "invalidated": a record of it was changed or taken away, so nothing of it may be used. */
    job: job?.state === "invalidated" ? undefined : job,
    invalidated: job?.state === "invalidated",
    refused: problem === "refused" || job?.state === "invalidated",
    /** The last reading did not work, so this may be old. */
    old: !!job && problem === "failed",
    readAgain: read.retry,
    /** Stops it, or throws its result away. Throws when the server did not do it. */
    async cancel() {
      await intelligenceRequest(company, `/intelligence/jobs/${encodeURIComponent(jobId)}/cancel`, {});
      read.retry();
    },
  };
}

/** Asks the server first if the person may still read it. Throws when not. */
export async function openSource(company: string, source: IntelligenceSource): Promise<void> {
  const { kind, id, parentId = "", conversationId } = source;
  if (kind === "report_current")
    await intelligenceRequest(company, "/intelligence/selection-preview", {
      operation: "report_explanation",
      sources: [{ kind, id, selectedFieldSet: "metrics" }],
    });
  else await intelligenceRequest(company, intelligenceSourcePath(source));

  if (conversationId)
    return router.push({
      pathname: "/chat/[id]",
      params: {
        company,
        id: conversationId,
        messageId: kind === "message" ? id : parentId,
        ...(kind === "record" ? { recordId: id } : {}),
      },
    });
  switch (kind) {
    case "task_fields":
    case "task_comment":
      return router.push({ pathname: "/task/[id]", params: { company, id: kind === "task_fields" ? id : parentId } });
    case "goal_fields":
    case "goal_measurement":
      return router.push({ pathname: "/goals/[id]", params: { company, id: kind === "goal_fields" ? id : parentId } });
    case "expense_fields":
      return router.push({ pathname: "/expense/[id]", params: { company, id } });
    case "transcript":
      return router.push({ pathname: "/intelligence/[id]", params: { company, id } });
    case "planning_projection":
      return router.push({ pathname: "/planning", params: { company } });
    case "report_current":
      return router.push({ pathname: "/reports", params: { company } });
    case "report_snapshot":
      return router.push({ pathname: "/report/[id]", params: { company, id } });
  }
}
