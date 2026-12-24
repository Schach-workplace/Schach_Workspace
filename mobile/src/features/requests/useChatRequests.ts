// M11-T26.1: requests that somebody made out of a chat message: the list, one request, give it to a person, close it.
// From src/Intake.tsx. The server decides who may do what and checks the version.
import { useEffect, useRef, useState } from "react";
import { client } from "../../client";
import { useExecutionRead } from "../../execution";
import { DeadlineChoiceError, companyDate, workDeadline } from "../../workDates";
import { isRefused } from "../shell/accessRule";
import { notSentMessage } from "../shell/keepForm";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { tellChatRequestChanged, useChatRequestsChanged } from "./requestsSent";
import type { RequestResult } from "./useWorkRequests";

export interface ChatRequest {
  id: string;
  createdBy: string;
  departmentId: string;
  title: string;
  summary: string;
  state: string; // open, assigned, resolved or cancelled
  version: number;
  taskId?: string; // empty for a person who must not see the task
  createdAt: string;
}
interface ChatRequestPage {
  requests?: ChatRequest[];
  hasMore?: boolean; // an older server does not say it: it gives the 100 oldest and no more
  nextCursor?: string;
}

const LIMIT = 100;
const LIST = `/communication/requests?limit=${LIMIT}`;
const DAY_MS = 86_400_000;

/** An older server stops after the oldest 100 and gives no next page. */
export const limitText = ({ requests = [], hasMore }: ChatRequestPage): string =>
  hasMore === undefined && requests.length >= LIMIT ? `Only the ${LIMIT} oldest requests are shown.` : "";

/** The one number of the old briefing that stays (D-REQ-04). "" while no request is open. */
export function oldestOpenText(rows: readonly ChatRequest[], zone: string, now: Date): string {
  const days = rows
    .filter(({ state, createdAt }) => state === "open" && Number.isFinite(Date.parse(createdAt)))
    .map(({ createdAt }) => companyDate(new Date(createdAt), zone))
    .sort();
  if (!days.length) return "";
  const age = Math.round((Date.parse(companyDate(now, zone)) - Date.parse(days[0])) / DAY_MS);
  if (age <= 0) return "The oldest open request is from today.";
  return `The oldest open request is ${age} ${age === 1 ? "day" : "days"} old.`;
}

/** Leaders, and the head of the team that is asked. */
export const mayAssign = ({ me }: WorkData, { departmentId }: ChatRequest) =>
  ["founder", "ceo", "admin"].includes(me.role) ||
  (me.role === "head" && !!me.departmentId && me.departmentId === departmentId);

/** They, and the person who asked. A viewer only reads. */
export const mayClose = (work: WorkData, request: ChatRequest) =>
  work.me.role !== "viewer" && (mayAssign(work, request) || request.createdBy === work.me.id);

export const isClosed = ({ state }: ChatRequest) => state === "resolved" || state === "cancelled";

export interface AssignDraft {
  ownerId: string;
  reviewerId: string;
  date: string;
  time: string;
  instant: string; // which one, when the clock goes back and the time comes twice
}
export type AssignProblem = { field: "ownerId" | "date" | "time"; text: string };

/** The deadline as the server takes it, or what is wrong. choices: the two moments of a time that comes twice. */
export function deadlineOf(
  { date, time, instant }: AssignDraft,
  zone: string,
): { value: ReturnType<typeof workDeadline> } | { problem: AssignProblem; choices: string[] } {
  if (!date) return { problem: { field: "date", text: "Choose a deadline." }, choices: [] };
  try {
    return { value: workDeadline(date, time, zone, instant) };
  } catch (error) {
    return error instanceof DeadlineChoiceError
      ? { problem: { field: "time", text: "This time comes twice on this day. Choose which one." }, choices: error.candidates }
      : { problem: { field: "time", text: "This time does not exist on this day. Choose another time." }, choices: [] };
  }
}

/** The list. It reads only its first page by itself: a company can have years of requests. */
export function useChatRequests() {
  const { company } = useWorkspace();
  const changed = useChatRequestsChanged();
  const first = useExecutionRead<ChatRequestPage>(LIST, true, undefined, {
    paginate: false,
    refreshOnWorkspaceUpdate: false,
    readVersion: String(changed),
  });
  // The older pages belong to exactly one first page
  const [older, setOlder] = useState<{ of?: ChatRequestPage; pages: ChatRequestPage[] }>({ pages: [] });
  const [reading, setReading] = useState<"no" | "yes" | "failed">("no");
  const page = first.data;
  const pages = page ? [page, ...(older.of === page ? older.pages : [])] : [];
  const latest = useRef(page);
  useEffect(() => {
    latest.current = page;
    return () => {
      latest.current = undefined;
    };
  }, [page]);
  const pending = useRef(false);

  const cursor = pages.at(-1)?.nextCursor ?? "";
  async function readOlder() {
    if (pending.current || !cursor || !page) return;
    pending.current = true;
    setReading("yes");
    const { generation } = client;
    const current = () => latest.current === page && generation === client.generation;
    try {
      const next = await client.request<ChatRequestPage>(
        `/companies/${company}${LIST}&cursor=${encodeURIComponent(cursor)}`,
      );
      if (current()) setOlder({ of: page, pages: [...pages.slice(1), next] });
      setReading("no");
    } catch (error) {
      setReading("failed");
      // Other rights: the first page has to be read again too
      if (isRefused(error) && current()) first.retry();
    } finally {
      pending.current = false;
    }
  }

  const seen = new Set<string>();
  const rows = pages
    .flatMap(({ requests = [] }) => requests)
    .filter(({ id }) => !seen.has(id) && seen.add(id))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const status: "loading" | "ready" | "failed" | "refused" =
    first.denied ? "refused" : first.error ? "failed" : first.ready ? "ready" : "loading";
  return {
    status,
    rows,
    hasOlder: !!cursor,
    readingOlder: reading,
    readOlder: () => void readOlder(),
    limit: page ? limitText(page) : "",
    reload: first.retry,
  };
}

/** One request, also one that is not in the list. */
export function useChatRequest(id: string) {
  const { company, refresh } = useWorkspace();
  const read = useExecutionRead<{ request: ChatRequest }>(`/communication/requests/${id}`, true, undefined, {
    paginate: false,
    refreshOnWorkspaceUpdate: false,
  });
  // It stays while it is read again, so that an open sheet keeps its words. Without the right it goes away
  const [known, setKnown] = useState<ChatRequest | null>(null);
  const fresh = read.data?.request;
  if (fresh && fresh !== known) setKnown(fresh);
  if (read.denied && known) setKnown(null);

  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function change(path: string, method: "POST" | "PATCH", body: object, failedTitle: string): Promise<RequestResult> {
    if (pending.current) return { kind: "nothing" };
    pending.current = true;
    setBusy(true);
    const { generation } = client;
    const current = () => alive.current && generation === client.generation;
    try {
      await client.request(`/companies/${company}/communication/requests/${id}${path}`, method, body);
      if (!current()) return { kind: "nothing" };
      tellChatRequestChanged();
      read.retry();
      return { kind: "done" };
    } catch (error) {
      if (!current()) return { kind: "nothing" };
      const answered = (error as { status?: unknown } | null)?.status === 409;
      if (!answered && !isRefused(error))
        return { kind: "failed", message: notSentMessage(error, { title: failedTitle }) };
      tellChatRequestChanged();
      read.retry();
      return { kind: answered ? "answered" : "gone" };
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function assign(request: ChatRequest, draft: AssignDraft, deadline: ReturnType<typeof workDeadline>) {
    const result = await change(
      "/assign",
      "POST",
      {
        expectedVersion: request.version,
        task: {
          title: request.title,
          description: request.summary,
          ownerId: draft.ownerId,
          reviewerId: draft.reviewerId,
          requiresApproval: !!draft.reviewerId,
          departmentId: request.departmentId,
          projectId: "",
          parentId: "",
          priority: "medium",
          status: "todo",
          ...deadline,
          startDate: "",
          estimatedHours: 0,
          tags: [],
          checklist: [],
          dependencies: [],
          collaborators: [],
          recurrence: "none",
        },
      },
      "Request not given to a person",
    );
    // The new task belongs into the lists. They read themselves again later when this does not work
    if (result.kind === "done") void refresh().catch(() => undefined);
    return result;
  }

  return {
    request: read.denied ? null : (fresh ?? known),
    status: read.denied ? ("refused" as const) : read.error ? ("failed" as const) : ("loading" as const),
    busy,
    reload: read.retry,
    assign,
    close: (request: ChatRequest, state: "resolved" | "cancelled", reason: string) =>
      change(
        "",
        "PATCH",
        { expectedVersion: request.version, state, reason },
        state === "resolved" ? "Request not closed" : "Request not cancelled",
      ),
  };
}
