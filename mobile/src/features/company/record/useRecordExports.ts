// M11-T07.1: files of the activity record. A second administrator must agree. No look. A lost answer sends the same
// request once more with the same key, never a second one.
import { useEffect, useRef, useState, type RefObject } from "react";
import { auditExportsPath, policyErrorText, type AuditExport } from "../../../../../shared/communication/policy";
import { client } from "../../../client";
import { useAdminAction } from "../../../useAdminAction";
import { companyDate } from "../../../workDates";
import { isRefused } from "../../shell/accessRule";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { answerLost, sentenceOf, statusOf } from "../../tasks/taskErrors";

export const MOST_PURPOSE = 500;
const MOST_DAYS = 366;
const DAY = 86_400_000;

export type RecordRequest = { from: string; to: string; prefix: string; purpose: string };
export type RecordProblems = { dates?: string; prefix?: string; purpose?: string };

/** The rules of the server. Every day here is a day in UTC, as in the file. */
export function recordProblems({ from, to, prefix, purpose }: RecordRequest, today: string): RecordProblems {
  const found: RecordProblems = {};
  const days = (Date.parse(to) - Date.parse(from)) / DAY;
  if (!from || !to || Number.isNaN(days)) found.dates = "Choose both days.";
  else if (from > today) found.dates = "The first day cannot be in the future.";
  else if (days < 0) found.dates = "The last day is before the first day.";
  else if (days >= MOST_DAYS) found.dates = "Choose one year or less.";
  if (prefix.trim() && !/^[a-z][a-z0-9_]{0,59}$/.test(prefix.trim()))
    found.prefix = "Use only small letters, numbers and _, for example connect_policy.";
  if (!purpose.trim()) found.purpose = "Write what you need the file for.";
  else if (purpose.trim().length > MOST_PURPOSE) found.purpose = `Write ${MOST_PURPOSE} characters or less.`;
  return found;
}

export type SentOnce = { payload: string; retryKey: string } | null;
/** The same words keep the same key, also after an error. undefined: the page is gone meanwhile. */
export async function onceKey(
  attempt: RefObject<SentOnce>,
  payload: string,
  current: () => boolean,
): Promise<string | undefined> {
  if (attempt.current?.payload !== payload) {
    const { randomUUID } = await import("expo-crypto");
    if (!current()) return undefined;
    attempt.current = { payload, retryKey: randomUUID() };
  }
  return attempt.current?.retryKey;
}

/**
 * Each download counts, so the phone is asked first if it can share at all. onUsed: a download may be used now.
 * true: the share page was open. It is another app, so afterwards `current` says no, also for the same person.
 */
export async function shareExport(company: string, id: string, current: () => boolean, onUsed: () => void): Promise<boolean> {
  const [sharing, { shareDocument }] = await Promise.all([import("expo-sharing"), import("../../../shareDocument")]);
  if (!current()) return false;
  if (!(await sharing.isAvailableAsync())) throw Error("Sharing is unavailable on this device.");
  if (!current()) return false;
  try {
    const bytes = await client.requestAuditCsv(company, id);
    if (!current()) return false;
    await shareDocument("connect-audit.csv", bytes, current, {
      mimeType: "text/csv",
      UTI: "public.comma-separated-values-text",
      dialogTitle: "Share redacted audit log",
    });
    return true;
  } finally {
    if (current()) onUsed();
  }
}

export type Decision = "approve" | "reject" | "cancel";
const codeOf = (error: unknown) => {
  const { code } = (error ?? {}) as { code?: unknown };
  return typeof code === "string" ? code : undefined;
};

/**
 * @param allowed this person leads the company
 * @param live the app is in front and the access is sure
 */
export function useRecordExports(company: string, allowed: boolean, live: boolean) {
  const path = `/companies/${encodeURIComponent(company)}${auditExportsPath}`;
  const [opened] = useState(() => {
    const today = companyDate(new Date(), "UTC");
    return { from: today, to: today, prefix: "", purpose: "" };
  });
  const [fields, setFields] = useState<RecordRequest>(opened);
  const [last, setLast] = useState<RecordRequest>(opened); // the days stay in the fields after sending
  const typed =
    !!fields.purpose || fields.from !== last.from || fields.to !== last.to || fields.prefix !== last.prefix;
  const sent = useUnsavedForm(typed);
  const [rows, setRows] = useState<AuditExport[] | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed" | "denied">("loading");
  const [round, setRound] = useState(0);
  const [unsure, setUnsure] = useState(false);
  const [refused, setRefused] = useState<RecordProblems>({}); // what the server says about a field
  const attempt = useRef<SentOnce>(null);
  const { busy, error, setError, run } = useAdminAction();

  useEffect(() => {
    if (!allowed || !live) return;
    let open = true;
    const generation = client.generation;
    client
      .request<{ exports: AuditExport[] | null }>(path)
      .then((answer) => {
        if (!open || generation !== client.generation) return;
        setRows(answer.exports ?? []);
        setState("ready");
      })
      .catch((problem) => {
        if (!open || generation !== client.generation) return;
        if (isRefused(problem)) setRows(null); // nothing of it may stay on the page
        setState(isRefused(problem) ? "denied" : "failed");
      });
    return () => {
      open = false;
    };
  }, [allowed, live, path, round]);

  function reload() {
    setState("loading");
    setRound((one) => one + 1);
  }

  /** true: the server said yes. */
  async function ask(): Promise<boolean> {
    if (Object.keys(recordProblems(fields, companyDate(new Date(), "UTC"))).length) return false;
    let done = false;
    setRefused({});
    await run(async (current) => {
      const body = {
        scope: "connect_audit",
        from: fields.from,
        to: fields.to,
        actionPrefix: fields.prefix.trim(),
        purpose: fields.purpose.trim(),
      };
      try {
        const retryKey = await onceKey(attempt, JSON.stringify(body), current);
        if (!retryKey) return;
        await client.request(path, "POST", { ...body, retryKey });
      } catch (problem) {
        if (!current()) return;
        const lost = answerLost(problem);
        setUnsure(lost);
        if (lost) throw Error("We do not know yet if it was sent. Send it again. It is never sent twice.");
        if (codeOf(problem) === "export_too_large") return setRefused({ dates: sentenceOf(problem) });
        throw Error(policyErrorText(codeOf(problem)) ?? sentenceOf(problem));
      }
      if (!current()) return;
      attempt.current = null;
      setUnsure(false);
      setFields({ ...fields, purpose: "" });
      setLast(fields);
      sent();
      reload();
      done = true;
    });
    return done;
  }

  async function act(work: (current: () => boolean) => Promise<void>): Promise<boolean> {
    let done = false;
    await run(async (current) => {
      try {
        await work(current);
        done = current();
      } catch (problem) {
        if (!current()) return;
        // Somebody else decided it, or it has expired: the list says what is true now
        if ([403, 404, 409, 410].includes(statusOf(problem) ?? -1) || answerLost(problem)) reload();
        throw Error(
          answerLost(problem)
            ? "No answer came. Look at the list before you try again."
            : (policyErrorText(codeOf(problem)) ?? sentenceOf(problem)),
        );
      }
    });
    return done;
  }

  return {
    rows: allowed ? rows : null,
    state: allowed ? state : ("denied" as const),
    fields,
    set: (patch: Partial<RecordRequest>) => {
      if (busy || unsure) return;
      setError("");
      setRefused({});
      setFields((old) => ({ ...old, ...patch }));
    },
    problems: recordProblems(fields, companyDate(new Date(), "UTC")),
    refused,
    busy,
    error,
    clearError: () => setError(""),
    /** Sent, but no answer came. The fields are locked: only the same request goes out again. */
    unsure,
    /** The fields can be changed again. A changed request is a new one. */
    changeIt: () => {
      setUnsure(false);
      setError("");
      reload();
    },
    reload,
    ask,
    decide: (row: AuditExport, decision: Decision) =>
      act(async (current) => {
        await client.request(`${path}/${encodeURIComponent(row.id)}/${decision}`, "POST", {});
        if (current()) reload();
      }),
    share: async (row: AuditExport) => {
      let shared = false;
      await act(async (current) => {
        shared = await shareExport(company, row.id, current, reload);
      });
      return shared;
    },
  };
}
