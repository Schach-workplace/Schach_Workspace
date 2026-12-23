// M5-T03.3: reads one expense with all its receipts. A late answer of an old company, person or right is dropped.
import { useEffect, useState } from "react";
import { client } from "../../client";
import { clearConversationDrafts } from "../../conversationDrafts";
import { readNativeDetail } from "../../readScopes";
import { isRefused, notAvailableText } from "../shell/accessRule";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { NativeExpense } from "../shell/workspaceTypes";

export interface ExpenseEvent {
  id: string;
  userId: string;
  action: string;
  detail: string;
  createdAt: string;
}
export interface ExpenseDetail {
  expense: NativeExpense;
  people?: { id: string; name: string }[];
  financeEvents?: ExpenseEvent[];
}

export const readExpense = (company: string, id: string) =>
  readNativeDetail<ExpenseDetail>((path) => client.request(path), `/companies/${company}/expenses/${id}`, "expense");

/** @param version of the row that opened the page, when there is one: a newer row reads the expense again. */
export function useExpense(id: string, version = 0) {
  const w = useWorkspace();
  const [attempt, setAttempt] = useState(0);
  const user = w.session?.user.id ?? "";
  const scope = [
    attempt,
    w.company,
    w.session?.user.id,
    w.recordEpoch,
    w.attentionEpoch,
    w.foreground,
    client.generation,
    w.work?.readBasis,
    w.work?.me.role,
    id,
    version,
  ].join(":");
  const [loaded, setLoaded] = useState<{ scope: string; detail?: ExpenseDetail; error?: string }>();
  // Coming back to an earlier scope must not show what was read for it before
  const [lastScope, setLastScope] = useState(scope);
  if (lastScope !== scope) {
    setLastScope(scope);
    setLoaded(undefined);
  }
  useEffect(() => {
    let active = true;
    const generation = client.generation;
    readExpense(w.company, id)
      .then((detail) => {
        if (active && generation === client.generation) setLoaded({ scope, detail });
      })
      .catch((error: unknown) => {
        if (!active) return;
        const refused = isRefused(error);
        // What was typed about an expense that is gone for this person goes as well
        if (refused && generation === client.generation) clearConversationDrafts(w.company, user, "$expense:" + id);
        setLoaded({ scope, error: refused ? notAvailableText : error instanceof Error ? error.message : String(error) });
      });
    return () => {
      active = false;
    };
  }, [w.company, user, scope, id]);

  const now = loaded?.scope === scope ? loaded : undefined;
  const detail = now?.detail ?? null;
  return {
    detail,
    error: now?.error ?? "",
    loading: !now,
    /** Changes with everything that makes a tick or an open question old, also with a new version. */
    key: `${scope}:${detail?.expense.version ?? ""}`,
    reload: () => setAttempt((value) => value + 1),
    /** Shows an expense that useExpenseAction has just read, without a second request. */
    show: (next: ExpenseDetail) =>
      setLoaded((old) => (old?.scope === scope ? { scope, detail: next } : old)),
  };
}
