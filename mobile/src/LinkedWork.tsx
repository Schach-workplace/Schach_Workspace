import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { copy as copyStyle } from "./copy";
import {
  pinTabBody,
  pinnableTasks,
  roomTabPath,
  roomTabsPath,
  tabLabel,
} from "../../shared/communication/workLinks";
import { useChatWork, useRoomExpenses } from "./features/chat/work/useChatWork";
// The reading and pinning live in features/chat/work/useChatWork.ts (M7-T19.4). This is only the old look.
export default function LinkedWork({
  conversation,
  onSource,
}: {
  conversation: string;
  onSource: (id: string) => void;
}) {
  const w = useWorkspace();
  const { tabs, tabError, rows, error, setError, rowKey, canPin, change: send } = useChatWork(w, conversation);
  const change = async (path: string, method: string, body?: unknown) => {
    const failure = await send(path, method, body);
    if (failure) setError(failure);
  };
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

function RoomExpenses({ company, conversation }: { company: string; conversation: string }) {
  const { links, failed } = useRoomExpenses(company, conversation);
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
