// M3-T06.1: the own questions to Ask AI, which the server keeps for 30 days, and the own requests for AI help.
// Questions and answers are private: they are only in the memory of this page and are never saved on the phone.
import { useEffect, useRef, useState } from "react";
import type { IntelligenceJob } from "../../../../shared/intelligence/types";
import { client } from "../../client";
import { useExecutionRead } from "../../execution";
import type { IconName } from "../../ui/icons";
import { companyDate, formatWorkDate } from "../../workDates";
import { whenWords } from "../inbox/inboxModel";
import { useWorkspace } from "../shell/WorkspaceProvider";

export type HistoryQuestion = {
  id: string;
  question: string;
  answer: string;
  askedAt: string;
  expiresAt: string;
};
type QuestionPage = { entries: HistoryQuestion[]; nextCursor?: string; keptDays?: number };
type JobList = { jobs: IntelligenceJob[] };

// --- Words ----------------------------------------------------------------------------------------------

const KINDS: Readonly<Record<string, string>> = {
  summary: "Summary",
  transcript: "Transcript",
  action_draft: "Suggested tasks",
  report_explanation: "Report explained",
};

export type JobState = { word: string; icon: IconName; bad?: boolean };
const STATES: Readonly<Record<IntelligenceJob["state"], JobState>> = {
  queued: { word: "Waiting to start", icon: "approval" },
  running: { word: "Working on it", icon: "inProgress" },
  retry_wait: { word: "Trying again soon", icon: "retry" },
  ready: { word: "Ready", icon: "done" },
  failed: { word: "Did not work", icon: "failed", bad: true },
  cancelled: { word: "Cancelled", icon: "refused" },
  invalidated: { word: "Not available any more", icon: "notAllowed" },
  expired: { word: "Too old", icon: "time" },
};

export const jobKind = ({ operation }: Pick<IntelligenceJob, "operation">) =>
  operation && Object.hasOwn(KINDS, operation) ? KINDS[operation] : "AI help";
/** A state of a newer server has no word here, so nothing is said about it. */
export const jobState = ({ state }: Pick<IntelligenceJob, "state">): JobState | undefined =>
  Object.hasOwn(STATES, state) ? STATES[state] : undefined;

type Moment = { zone: string; now: Date };

/** "Today, 9:12 am", and on another day "Wed 16 Dec". */
export function askedWords(at: string, { zone, now }: Moment): string {
  const words = whenWords(at, { zone, now });
  if (!words) return "";
  return companyDate(new Date(at), zone) === companyDate(now, zone) ? `Today, ${words}` : words.split(",")[0];
}

/** "18 Dec 2026". Empty: the server gave no day, or it is over. */
export function deletedOn(expiresAt: string | undefined, { zone, now }: Moment): string {
  const at = Date.parse(expiresAt ?? "");
  return at > now.getTime() ? formatWorkDate(companyDate(new Date(at), zone)) : "";
}

// --- Reading --------------------------------------------------------------------------------------------

type Part<T> = { data?: T; problem: "" | "failed" | "denied" };

/** Each new reading takes the data away until its answer is there. This keeps the last answer, but never after a refusal. */
function useLastAnswer<T>(read: { data?: T; denied?: boolean; error?: string }): Part<T> {
  const [kept, setKept] = useState<Part<T>>({ problem: "" });
  const now: Part<T> = read.data
    ? { data: read.data, problem: "" }
    : read.denied
      ? { problem: "denied" }
      : read.error
        ? { data: kept.data, problem: "failed" }
        : kept;
  if (now.data !== kept.data || now.problem !== kept.problem) setKept(now);
  return now;
}

type Older = { of: QuestionPage; entries: HistoryQuestion[]; next: string; state: "" | "loading" | "failed" };

const unique = (rows: readonly HistoryQuestion[]) => [...new Map(rows.map((row) => [row.id, row])).values()];
const waits = ({ data, problem }: Part<unknown>) => !data && !problem;

/** Give the page a key with company, person and access, so that nothing of before can stay. */
export function useAIHistory() {
  const { company } = useWorkspace();
  const path = `/companies/${encodeURIComponent(company)}/chat/history`;
  const questionRead = useExecutionRead<QuestionPage>("/chat/history?limit=50", true, undefined, {
    paginate: false,
    refreshOnWorkspaceUpdate: false, // a question changes only in Ask AI, and this page reads again when it opens
  });
  const jobRead = useExecutionRead<JobList>("/intelligence/jobs");
  const questions = useLastAnswer(questionRead);
  const jobs = useLastAnswer(jobRead);
  const [older, setOlder] = useState<Older>();
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [asked, setAsked] = useState(false);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  if (asked && !questionRead.loading && !jobRead.loading) setAsked(false);

  const first = questions.data;
  // After a new reading the older pages would no longer fit to the first one
  const more = first && older?.of === first ? older : undefined;
  const next = more ? more.next : (first?.nextCursor ?? "");
  const loaded = unique([...(first?.entries ?? []), ...(more?.entries ?? [])]);

  const nothing = !first && !jobs.data;
  const status: "loading" | "refused" | "failed" | "ready" =
    jobs.problem === "denied" // a server without this feature refuses only the questions
      ? "refused"
      : waits(questions) || waits(jobs) || (nothing && asked)
        ? "loading"
        : nothing
          ? "failed"
          : "ready";

  function readAgain() {
    setAsked(true);
    questionRead.retry();
    jobRead.retry();
  }

  return {
    status,
    questions: status === "ready" ? loaded.filter(({ id }) => !gone.has(id)) : [],
    jobs: status === "ready" ? (jobs.data?.jobs ?? []) : [],
    /** How many days the server keeps a question. Undefined: it keeps none. */
    keptDays: first?.keptDays,
    /** part: one of the two lists is missing. old: the last reading did not work. */
    problem:
      status !== "ready" || (questions.problem !== "failed" && jobs.problem !== "failed")
        ? undefined
        : (questions.problem === "failed" && !first) || !jobs.data
          ? ("part" as const)
          : ("old" as const),
    /** The person asked for a new reading, and the answer is not there yet. */
    asked,
    readAgain,
    /** Undefined: there are no older questions. */
    older: next ? { state: more?.state ?? ("" as const) } : undefined,
    async loadOlder() {
      if (!first || !next || busy.current) return;
      busy.current = true;
      const before = { of: first, entries: more?.entries ?? [], next };
      setOlder({ ...before, state: "loading" });
      try {
        const page = await client.request<QuestionPage>(`${path}?limit=50&cursor=${encodeURIComponent(next)}`);
        if (alive.current)
          setOlder({
            of: first,
            entries: [...before.entries, ...page.entries],
            next: page.nextCursor && page.nextCursor !== next ? page.nextCursor : "", // the same place would never end
            state: "",
          });
      } catch {
        if (alive.current) setOlder({ ...before, state: "failed" });
      } finally {
        busy.current = false;
      }
    },
    /** Deletes one question, or without an ID all of them. Throws when the server did not do it. */
    async remove(id?: string) {
      try {
        await client.request(id ? `${path}/${encodeURIComponent(id)}` : path, "DELETE");
      } catch (error) {
        // It was deleted before, for example on another phone
        if (!id || (error as { status?: unknown } | null)?.status !== 404) throw error;
      }
      if (!alive.current) return;
      setGone((old) => new Set([...old, ...(id ? [id] : loaded.map((one) => one.id))]));
      if (!id) questionRead.retry();
    },
  };
}
