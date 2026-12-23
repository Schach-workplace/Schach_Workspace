import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { useWorkspace, type WorkTask } from "./Workspace";
import { client } from "./client";
import { formatExactMoney } from "../../shared/finance/money";
import { Action, ui } from "./ConnectUI";
import { copy as copyStyle } from "./copy";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import {
  canPinMore,
  parseRoomTabs,
  pinTabBody,
  pinnableTasks,
  roomTabPath,
  roomTabsPath,
  tabLabel,
  type RoomTab,
} from "../../shared/communication/workLinks";
interface Source {
  messageId: string;
  revision: number;
  currentRevision: number;
  outOfDate: boolean;
}
export default function LinkedWork({
  conversation,
  onSource,
}: {
  conversation: string;
  onSource: (id: string) => void;
}) {
  const w = useWorkspace();
  // Linked work is kept, like the tabs below, until the next answer arrives:
  // a poll never blanks it. It is keyed by room and access epoch, so another
  // room or a change of access withholds it until it is authorized again, and
  // a failed read clears it.
  const [rowState, setRowState] = useState<{ key: string; rows: { task: WorkTask; sources: Source[] }[] }>({ key: "", rows: [] });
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
    const tabRows = await client
      .request<unknown>(company + roomTabsPath(conversation))
      .catch((e: unknown) => {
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
      const v = await client.request<{ tasks: WorkTask[] }>(root);
      const rows = await Promise.all(
        v.tasks.map(async (task) => {
          const s = await client.request<{ sources: Source[] }>(
            root + "/" + task.id + "/sources",
          );
          return { task, sources: s.sources };
        }),
      );
      if (alive.current && current === revision.current) {
        setRowState({ key: rowKey, rows: rows.filter((row) => row.sources.length > 0) });
        setError("");
      }
    } catch (e) {
      if (alive.current && current === revision.current) {
        setRowState({ key: rowKey, rows: [] });
        setError(isRefused(e) ? notAvailableText : (e as Error).message);
      }
    }
  }
  async function change(path: string, method: string, body?: unknown) {
    try {
      await client.request(company + path, method, body);
      await load();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    }
  }
  const reload = useEffectEvent(load);
  useEffect(() => {
    alive.current = true;
    const invalidate = () => {
      revision.current++;
    };
    void Promise.resolve().then(() => reload());
    const timer = setInterval(() => void reload(), 15000);
    return () => {
      alive.current = false;
      invalidate();
      clearInterval(timer);
    };
  }, [roomKey, w.foreground, w.recordEpoch]);
  const canPin = w.work?.me.role !== "viewer" && canPinMore(tabs);
  const pinnable = new Set(
    pinnableTasks(
      rows.map((r) => r.task),
      tabs,
    ).map((t) => t.id),
  );
  return (
    <Box style={copyStyle.stack}>
      <Text style={ui.title}>Room tabs</Text>
      {!!tabError && <Text accessibilityRole="alert">{tabError}</Text>}
      {tabs.length === 0 && !tabError && (
        <Text style={copyStyle.text}>No project or task is pinned to this room.</Text>
      )}
      {tabs.map((tab) => (
        <Box key={tab.id}>
          <Text style={copyStyle.text}>{tabLabel(tab)}</Text>
          {tab.state === "available" && tab.kind === "task" && tab.targetId && (
            <Action
              title="Open tab task"
              onPress={() =>
                router.push({
                  pathname: "/task/[id]",
                  params: {
                    id: tab.targetId!,
                    company: w.company,
                    conversationId: conversation,
                  },
                })
              }
            />
          )}
          {tab.state === "available" && tab.kind === "project" && tab.targetId && (
            <Action
              title="Open tab project"
              onPress={() =>
                router.push({
                  pathname: "/project/[id]",
                  params: { id: tab.targetId!, company: w.company },
                })
              }
            />
          )}
          {tab.canRemove && (
            <Action
              title="Remove tab"
              onPress={() => void change(roomTabPath(conversation, tab.id), "DELETE")}
            />
          )}
        </Box>
      ))}
      <Text style={ui.title}>Current linked work</Text>
      <Text style={ui.subtitle}>
        Source and task access are checked independently.
      </Text>
      {rows.map(({ task, sources }) => (
        <Box key={task.id}>
          <Text style={copyStyle.text}>
            {task.title} · {task.status} · {task.dueDate || "No deadline"}
          </Text>
          <Action
            title={"Open task: " + task.title}
            onPress={() =>
              router.push({
                pathname: "/task/[id]",
                params: {
                  id: task.id,
                  company: w.company,
                  conversationId: conversation,
                },
              })
            }
          />
          {canPin && pinnable.has(task.id) && (
            <Action
              title="Pin as room tab"
              onPress={() =>
                void change(roomTabsPath(conversation), "POST", pinTabBody("task", task.id))
              }
            />
          )}
          {sources.map((s) => (
            <Box key={s.messageId}>
              <Text style={copyStyle.text}>
                {s.outOfDate
                  ? "Source changed; published excerpt remains its reviewed revision."
                  : "Published source is current."}{" "}
                Published {s.revision} · current {s.currentRevision}
              </Text>
              <Action
                title="Open current source"
                onPress={() => onSource(s.messageId)}
              />
            </Box>
          ))}
        </Box>
      ))}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      {w.foreground && w.session && w.work && w.work.financeScope !== "none" && (
        <RoomExpenses key={rowKey} company={w.company} conversation={conversation} />
      )}
    </Box>
  );
}

type ExpenseLink = { id: string; title: string; status: string; amount: string };

// A separate read lets finance fail independently of tabs and task sources.
// The server checks both the source message and expense for this exact reader.
function RoomExpenses({ company, conversation }: { company: string; conversation: string }) {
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
        setLinks(expenses.map(({ id, title, status, amountMinor, currency }) => ({
          id, title, status, amount: formatExactMoney(amountMinor, currency),
        })));
        setFailed(false);
      } catch {
        if (client.generation !== generation || current !== revision) return;
        setLinks([]);
        setFailed(true);
      }
    };
    void load();
    const timer = setInterval(() => void load(), 15000);
    return () => {
      revision++;
      clearInterval(timer);
    };
  }, [company, conversation]);
  return (
    <Box style={copyStyle.stack}>
      <Text style={ui.title}>Linked expenses</Text>
      {!links && <Text style={ui.subtitle}>Checking expense access…</Text>}
      {failed && <Text accessibilityRole="alert">Could not refresh linked expenses.</Text>}
      {!failed && links?.length === 0 && <Text style={ui.subtitle}>No linked expenses to show.</Text>}
      {links?.map((link) => (
        <Box key={link.id}>
          <Text style={copyStyle.text}>{link.status} · {link.amount}</Text>
          <Action
            title={`Open expense: ${link.title}`}
            onPress={() => router.push({ pathname: "/expense/[id]", params: { id: link.id, company } })}
          />
        </Box>
      ))}
    </Box>
  );
}
