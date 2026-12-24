// M11-T25.4: what the form "Ask a team" holds and how it is sent. The text stays until the server said yes.
import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import { client } from "../../client";
import { keptForms, sendForm } from "../shell/keepForm";
import type { AppMessage } from "../shell/messages";
import { useWorkspace } from "../shell/WorkspaceProvider";

export interface RequestDraft {
  departmentId: string;
  title: string;
  details: string;
  neededBy: string; // "" when no date is needed
  projectId: string;
}
/** attempt: the same values get the same key, so that a lost answer never makes a second request. */
interface Kept {
  draft: RequestDraft;
  attempt?: { retryKey: string; body: string };
}
export type RequestProblem = { field: "departmentId" | "title"; note: string; text: string };

const EMPTY: RequestDraft = { departmentId: "", title: "", details: "", neededBy: "", projectId: "" };
const formOf = (company: string) => `requests/new:${company}`;

export function requestProblems({ departmentId, title }: RequestDraft): RequestProblem[] {
  const problems: RequestProblem[] = [];
  if (!departmentId) problems.push({ field: "departmentId", note: "The team is missing", text: "Choose which team you ask." });
  if (!title.trim()) problems.push({ field: "title", note: "What you need is missing", text: "Write what you need." });
  return problems;
}

/** An older server refuses fields that it does not know, so the project goes along only when somebody chose one. */
export const requestBody = ({ departmentId, title, details, neededBy, projectId }: RequestDraft) => ({
  departmentId,
  title: title.trim(),
  details: details.trim(),
  neededBy,
  ...(projectId ? { projectId } : {}),
});

export type RequestAnswer = { kind: "nothing" } | { kind: "sent" } | { kind: "failed"; message: AppMessage };

export function useRequestForm(connected: () => boolean) {
  const { company } = useWorkspace();
  const form = formOf(company);
  const [draft, setDraft] = useState<RequestDraft>(() => keptForms.read<Kept>(form)?.draft ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function set(part: Partial<RequestDraft>) {
    if (pending.current) return;
    const next = { ...draft, ...part };
    const { attempt } = keptForms.read<Kept>(form) ?? {};
    if (Object.values(next).some((value) => value.trim())) keptForms.keep<Kept>(form, { draft: next, attempt });
    else keptForms.drop(form);
    setDraft(next);
  }

  /** @param tryAgain what the button of the red card does. */
  async function send(tryAgain: () => void): Promise<RequestAnswer> {
    if (pending.current) return { kind: "nothing" };
    pending.current = true;
    setBusy(true);
    const { generation } = client;
    // From the kept values: the card with Try again can be older than the last change
    const kept = keptForms.read<Kept>(form);
    const now = kept?.draft ?? draft;
    const values = requestBody(now);
    const body = JSON.stringify(values);
    const attempt = kept?.attempt?.body === body ? kept.attempt : { retryKey: randomUUID(), body };
    const answer = await sendForm<Kept, unknown>({
      form,
      values: { draft: now, attempt },
      send: () =>
        client.request(`/companies/${company}/work-requests`, "POST", { retryKey: attempt.retryKey, ...values }),
      failedTitle: "Request not sent",
      connected,
      tryAgain,
    });
    pending.current = false;
    if (alive.current) setBusy(false);
    if (generation !== client.generation) return { kind: "nothing" };
    if (answer.sent) return { kind: "sent" };
    const old = (answer.error as { status?: unknown } | null)?.status === 400 && !!now.projectId;
    return {
      kind: "failed",
      message: old
        ? { kind: "failed", title: "Request not sent", detail: "The project was not accepted. Send it without a project." }
        : answer.message,
    };
  }

  return {
    draft,
    set,
    busy,
    send,
    changed: Object.values(draft).some((value) => value.trim()),
    /** Still here: not sent, and not cleared because the access ended. */
    isKept: () => keptForms.has(form),
    forget: () => keptForms.drop(form),
  };
}
