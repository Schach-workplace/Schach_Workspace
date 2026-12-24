// M11-T25.1: the requests between teams: reading, accept, decline and withdraw. The server says who may answer
// (canTriage) and checks the version, so two people cannot both answer.
import { useEffect, useRef, useState } from "react";
import { client } from "../../client";
import { useExecutionRead } from "../../execution";
import { isRefused } from "../shell/accessRule";
import { notSentMessage } from "../shell/keepForm";
import type { AppMessage } from "../shell/messages";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { useRequestsSent } from "./requestsSent";
import { timelineBody, type Timeline } from "./requestTimeline";

export interface WorkRequest {
  id: string;
  requestedByName: string;
  fromDepartmentName: string;
  departmentId: string;
  departmentName: string;
  title: string;
  details: string;
  neededBy: string;
  state: "open" | "scheduled" | "declined" | "cancelled";
  version: number;
  createdAt?: string;
  assigneeName: string;
  taskId?: string; // empty for a person who must not see the task
  taskStatus: string;
  committedStart: string;
  committedDue: string;
  commitNote: string;
  declineReason: string;
  canTriage: boolean;
  laterThanNeeded: boolean;
  projectName?: string; // only of a project that this person can open. An older server has none
}
/** A person of the receiving team, with the work that is still open. */
export interface RequestPerson {
  id: string;
  name: string;
  openTasks: number;
  remainingHours: number;
  capacityHours: number;
  nextDue: string;
  lastDue: string;
  overdue: number;
}
interface Listing {
  incoming?: WorkRequest[];
  mine?: WorkRequest[];
  pipelines?: Record<string, RequestPerson[]>;
  departments?: RequestTeam[];
}
/** A team that can be asked. */
export interface RequestTeam {
  id: string;
  name: string;
}
const LISTING = "/work-requests?limit=100";

export type RequestResult =
  | { kind: "nothing" } // a second tap, or the page is not the same any more
  | { kind: "done" }
  | { kind: "answered" } // somebody else was faster
  | { kind: "gone" } // not for this person any more
  | { kind: "failed"; message: AppMessage };

export const mayAnswer = (request: WorkRequest) => request.state === "open" && request.canTriage;

/** The teams that the form offers. Nobody asks the own team: that is a task. */
export function useRequestTeams() {
  const { work } = useWorkspace();
  // Every page of the list names all teams, so one is enough
  const { data, ready, error, denied, retry } = useExecutionRead<Listing>("/work-requests?limit=1", true, undefined, {
    paginate: false,
    refreshOnWorkspaceUpdate: false,
  });
  const own = work?.me.departmentId;
  return { ready, error, denied, retry, teams: (data?.departments ?? []).filter(({ id }) => id !== own) };
}

export function useWorkRequests() {
  const { company } = useWorkspace();
  const sent = useRequestsSent();
  const listing = useExecutionRead<Listing>(LISTING, true, undefined, {
    refreshOnWorkspaceUpdate: false,
    readVersion: String(sent), // the form over this page sent one: read again
  });
  const { data } = listing;
  // Who may answer for a team, or got work from one. It stays while the list loads again
  const [hasTeam, setHasTeam] = useState(false);
  const nowTeam = !!data && (!!data.incoming?.length || Object.keys(data.pipelines ?? {}).length > 0);
  if (data && nowTeam !== hasTeam) setHasTeam(nowTeam);

  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function answer(
    request: WorkRequest,
    action: "schedule" | "decline" | "cancel",
    body: object,
    failedTitle: string,
  ): Promise<RequestResult> {
    if (pending.current) return { kind: "nothing" };
    pending.current = true;
    setBusy(true);
    const { generation } = client;
    const current = () => alive.current && generation === client.generation;
    try {
      await client.request(`/companies/${company}/work-requests/${request.id}/${action}`, "POST", {
        expectedVersion: request.version,
        ...body,
      });
      if (!current()) return { kind: "nothing" };
      listing.retry();
      return { kind: "done" };
    } catch (error) {
      if (!current()) return { kind: "nothing" };
      const answered = (error as { status?: unknown } | null)?.status === 409;
      if (!answered && !isRefused(error))
        return { kind: "failed", message: notSentMessage(error, { title: failedTitle }) };
      listing.retry();
      return { kind: answered ? "answered" : "gone" };
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const status: "loading" | "ready" | "failed" | "refused" =
    listing.denied ? "refused" : listing.error ? "failed" : listing.ready ? "ready" : "loading";
  return {
    status,
    // A request that was taken back needs nothing from the team
    forUs: (data?.incoming ?? []).filter(({ state }) => state !== "cancelled"),
    fromUs: data?.mine ?? [],
    peopleOf: (departmentId: string) => data?.pipelines?.[departmentId] ?? [],
    hasTeam,
    busy,
    sent,
    reload: listing.retry,
    accept: (request: WorkRequest, timeline: Timeline) =>
      answer(request, "schedule", timelineBody(timeline, request.version), "Request not accepted"),
    decline: (request: WorkRequest, reason: string) =>
      answer(request, "decline", { reason }, "Request not declined"),
    withdraw: (request: WorkRequest) => answer(request, "cancel", {}, "Request not withdrawn"),
  };
}
