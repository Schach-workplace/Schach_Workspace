// M7-T19.4, from src/LinkedWork.tsx: the projects and tasks on top of a chat, the tasks made from its messages and its
// expenses. The server checks the chat and each record at every read.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  canPinMore,
  parseRoomTabs,
  roomTabsPath,
  type RoomTab,
} from "../../../../../shared/communication/workLinks";
import { formatExactMoney } from "../../../../../shared/finance/money";
import { client } from "../../../client";
import { isRefused, notAvailableText } from "../../shell/accessRule";
import type { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkTask } from "../../shell/workspaceTypes";

const POLL_MS = 15000;

export interface WorkSource {
  messageId: string;
  revision: number;
  currentRevision: number;
  outOfDate: boolean;
}
export type LinkedTask = { task: WorkTask; sources: WorkSource[] };

type Workspace = Pick<
  ReturnType<typeof useWorkspace>,
  "company" | "session" | "work" | "foreground" | "policyEpoch" | "recordEpoch"
>;

export function useChatWork(w: Workspace, conversation: string) {
  // Linked work is kept, like the tabs below, until the next answer arrives:
  // a poll never blanks it. It is keyed by room and access epoch, so another
  // room or a change of access withholds it until it is authorized again, and
  // a failed read clears it.
  const [rowState, setRowState] = useState<{ key: string; rows: LinkedTask[] }>({ key: "", rows: [] });
  // T049: tabs pinning existing project/task IDs to the room. The server
  // re-checks room and record access at every read; an item the reader
  // cannot open now is one uniform "unavailable" tab.
  // The list is kept, keyed by its room, until the next answer arrives: a
  // poll never blanks it (no flicker), and another room never shows it.
  const [tabState, setTabState] = useState<{ key: string; tabs: RoomTab[] }>({ key: "", tabs: [] });
  const [tabError, setTabError] = useState("");
  const [error, setError] = useState("");
  const alive = useRef(true);
  const revision = useRef(0);
  const company = `/companies/${w.company}`;
  const roomKey = JSON.stringify([
    client.endpoint, client.generation, company, conversation, w.session?.user.id,
    w.work?.readBasis, w.work?.me.role, w.work?.financeScope, w.policyEpoch, w.foreground,
  ]);
  const tabs = tabState.key === roomKey ? tabState.tabs : [];
  const rowKey = `${roomKey}|${w.recordEpoch}`;
  const rows = rowState.key === rowKey ? rowState.rows : [];

  async function load() {
    if (!w.foreground) return;
    const current = ++revision.current;
    // A 404 is the uniform "nothing here for you" (or an older server
    // without tabs): no tabs. Any other failure is shown as an error.
    let tabFailure = "";
    const tabRows = await client.request<unknown>(company + roomTabsPath(conversation)).catch((e: unknown) => {
      if ((e as { status?: unknown } | null)?.status !== 404)
        tabFailure = isRefused(e)
          ? notAvailableText
          : "Room tabs could not be loaded: " + ((e as Error).message || "Request failed.");
      return null;
    });
    if (alive.current && current === revision.current) {
      // A failure clears the list (never show possibly stale items).
      setTabState({ key: roomKey, tabs: tabFailure ? [] : parseRoomTabs(tabRows) });
      setTabError(tabFailure);
    }
    try {
      const root = `${company}/conversations/${conversation}/work-links`;
      const { tasks } = await client.request<{ tasks: WorkTask[] }>(root);
      const read = await Promise.all(
        tasks.map(async (task) => {
          const { sources } = await client.request<{ sources: WorkSource[] }>(`${root}/${task.id}/sources`);
          return { task, sources };
        }),
      );
      if (alive.current && current === revision.current) {
        setRowState({ key: rowKey, rows: read.filter(({ sources }) => sources.length > 0) });
        setError("");
      }
    } catch (e) {
      if (alive.current && current === revision.current) {
        setRowState({ key: rowKey, rows: [] });
        setError(isRefused(e) ? notAvailableText : (e as Error).message);
      }
    }
  }

  /** Adds or removes a tab. "" or why it did not work. */
  async function change(path: string, method: string, body?: unknown): Promise<string> {
    try {
      await client.request(company + path, method, body);
      await load();
      return "";
    } catch (e) {
      return (e as Error).message || "Request failed.";
    }
  }

  const reload = useEffectEvent(load);
  useEffect(() => {
    alive.current = true;
    const invalidate = () => {
      revision.current++;
    };
    void Promise.resolve().then(() => reload());
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => {
      alive.current = false;
      invalidate();
      clearInterval(timer);
    };
  }, [roomKey, w.foreground, w.recordEpoch]);

  return {
    tabs,
    tabError,
    rows,
    error,
    setError,
    loading: tabState.key !== roomKey || rowState.key !== rowKey, // nothing was read yet for this chat and access
    rowKey,
    canPin: w.work?.me.role !== "viewer" && canPinMore(tabs),
    change,
    reload: () => void load(),
  };
}

export type ExpenseLink = { id: string; title: string; status: string; amount: string };

// A separate read lets finance fail independently of tabs and task sources.
// The server checks both the source message and expense for this exact reader.
export function useRoomExpenses(company: string, conversation: string) {
  const [links, setLinks] = useState<ExpenseLink[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let revision = 0;
    const generation = client.generation;
    const load = async () => {
      const current = ++revision;
      try {
        const { expenses } = await client.request<{
          expenses: { id: string; title: string; status: string; amountMinor: number; currency: string }[];
        }>(`/companies/${company}/conversations/${encodeURIComponent(conversation)}/expense-links`);
        if (client.generation !== generation || current !== revision) return;
        setLinks(
          expenses.map(({ id, title, status, amountMinor, currency }) => ({
            id, title, status, amount: formatExactMoney(amountMinor, currency),
          })),
        );
        setFailed(false);
      } catch {
        if (client.generation !== generation || current !== revision) return;
        setLinks([]);
        setFailed(true);
      }
    };
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      revision++;
      clearInterval(timer);
    };
  }, [company, conversation]);
  return { links, failed };
}
