// A receipt that is with an expense already, read by the server. No look. The server reads only a file that passed the
// safety check, so the app asks for the check when it must and then asks for the reading again until it starts.
// The reading itself opens in ReceiptResult: nothing goes into an expense by itself.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  beginAttempt,
  businessKey,
  readAttempt,
  retireAttempt,
  sameBusinessActorBasis,
  useBusinessAttempt,
  type BusinessAttemptScope,
} from "../../../businessAttempts";
import { client } from "../../../client";
import { useMessage } from "../../../ui/Message";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { NativeExpense } from "../../shell/workspaceTypes";
import { ASK_AGAIN, fileProblem, SLOW_AFTER } from "./useFileIntake";

type Payload = Record<string, unknown>;

const EXTRACT = "/finance/receipt-extractions";
const NEEDS_CHECK = /clean receipt assessment/i; // what the server says before the safety check
const LATE = "The safety check is not finished. Try again later. A file that it refuses cannot be read.";

const statusOf = (error: unknown) => Number((error as { status?: unknown } | null)?.status) || 0;
/** The server said no, so nothing was made under this key. 408 is a request that did not arrive completely. */
const isNo = (error: unknown) => statusOf(error) >= 400 && statusOf(error) < 500 && statusOf(error) !== 408;

export type SavedReceiptHandlers = {
  onReading: (jobId: string) => void;
  onOld: () => void; // the expense is not as it is shown here: read it again
};

export function useSavedReceiptReading(expense: NativeExpense, receiptId: string, { onReading, onOld }: SavedReceiptHandlers) {
  const { company, foreground, work } = useWorkspace();
  const say = useMessage();
  const extract = useBusinessAttempt<Payload>("$receipt-extract:" + receiptId);
  const check = useBusinessAttempt<Payload>("$receipt-assess:" + receiptId);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(""); // the department, while the safety check runs
  const [problem, setProblem] = useState<{ text: string; final: boolean } | null>(null);
  const running = useRef(false);
  const rounds = useRef(0); // how often the app asked after the check
  const checkAsked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Sends one thing once: without an answer the same key goes again, and the server does it only one time. */
  async function post(scope: BusinessAttemptScope, path: string, payload: Payload): Promise<string> {
    const me = work?.me;
    const before = readAttempt<Payload>(scope);
    if (before?.actorBasis && me && !sameBusinessActorBasis(before.actorBasis, me)) retireAttempt(scope, before.retryKey);
    const attempt =
      readAttempt<Payload>(scope) ??
      beginAttempt(scope, payload, businessKey(), { path, method: "POST", sources: ["/expenses/" + expense.id] }, me);
    try {
      const { id } = await client.request<{ id: string }>(`/companies/${company}${path}`, "POST", {
        ...attempt.payload,
        retryKey: attempt.retryKey,
      });
      retireAttempt(scope, attempt.retryKey);
      return id;
    } catch (error) {
      if (isNo(error)) retireAttempt(scope, attempt.retryKey);
      throw error;
    }
  }

  function startAgain() {
    rounds.current = 0;
    checkAsked.current = false;
    setChecking("");
  }

  async function read(departmentId: string) {
    if (running.current || !foreground || !work || !departmentId) return;
    running.current = true;
    setBusy(true);
    setProblem(null);
    const generation = client.generation;
    const here = () => alive.current && client.generation === generation;
    const { version } = expense;
    // The own draft gets the values. In all other cases a new draft is made
    const target = fillsDraft(expense, work.me.id, departmentId);
    try {
      const jobId = await post(extract.scope, EXTRACT, {
        source: { kind: "expense_receipt", id: receiptId, expectedVersion: version },
        destinationDepartmentId: departmentId,
        optIn: true,
        ...(target ? { targetExpenseId: expense.id, expectedTargetVersion: version } : {}),
      }).catch(async (error: unknown) => {
        if (!(error instanceof Error && NEEDS_CHECK.test(error.message))) throw error;
        if (!here()) return "";
        if (!checkAsked.current) {
          await post(check.scope, `/expense-receipts/${receiptId}/assessment`, { expectedExpenseVersion: version });
          checkAsked.current = true;
        }
        return "";
      });
      if (!here()) return;
      if (jobId) {
        startAgain();
        onReading(jobId);
      } else if (++rounds.current > SLOW_AFTER) {
        startAgain();
        setProblem({ text: LATE, final: false });
      } else setChecking(departmentId);
    } catch (error) {
      if (!here()) return;
      startAgain();
      const status = statusOf(error);
      if (status === 409) {
        say({ kind: "info", title: "Someone changed this expense", detail: "Look at it again." });
        onOld();
        return;
      }
      if ([401, 403, 404].includes(status)) {
        setProblem({ text: "You cannot read this receipt now. Close this and look at the expense again.", final: true });
        onOld();
        return;
      }
      const { kind, text } = fileProblem(error);
      setProblem({ text, final: kind === "off" || kind === "byHand" });
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const again = useEffectEvent(() => void read(checking));
  const waits = !!checking && !busy && foreground;
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => again(), ASK_AGAIN);
    return () => clearTimeout(timer);
  }, [waits]);

  const { payload } = extract.attempt ?? {};
  return {
    busy,
    checking: !!checking,
    problem,
    /** Sent without an answer: the same thing goes again, so its department cannot change. */
    lockedDepartment: typeof payload?.destinationDepartmentId === "string" ? payload.destinationDepartmentId : "",
    read,
    /** Another receipt is chosen. */
    reset: () => {
      startAgain();
      setProblem(null);
    },
  };
}

/** Do the values go into this expense? Only into the own draft, and only for its department. */
export const fillsDraft = (
  { createdBy, status, departmentId }: Pick<NativeExpense, "createdBy" | "status" | "departmentId">,
  me: string,
  chosen: string,
) => createdBy === me && status === "draft" && departmentId === chosen;
