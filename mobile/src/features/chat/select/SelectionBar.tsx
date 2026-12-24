import { icons } from "../../../ui/icons";
import { TopBar, type TopBarAction } from "../../../ui/TopBar";
import { useBackKey } from "../viewer/useBackKey";

export type SelectionBarProps = {
  count: number;
  onReply?: () => void; // only for one message, and with the right to write
  onForward: () => void; // always there: it says why when this chat does not allow it (G-CHAT-D05)
  onCopy: () => void;
  onTask?: () => void;
  onMore?: () => void; // only for one message
  onClose: () => void;
};

// Stands in the place of the top bar while messages are chosen (screens/ChatSelect.html)
export function SelectionBar({ count, onReply, onForward, onCopy, onTask, onMore, onClose }: SelectionBarProps) {
  useBackKey(onClose);
  const actions: TopBarAction[] = [];
  if (onReply) actions.push({ icon: icons.reply, label: "Reply", onPress: onReply, testID: "chat-reply" });
  actions.push(
    { icon: icons.forward, label: "Forward", onPress: onForward, testID: "chat-forward" },
    { icon: icons.copy, label: "Copy", onPress: onCopy, testID: "chat-copy" },
  );
  if (onTask) actions.push({ icon: icons.tasks, label: "Create a task", onPress: onTask, testID: "chat-make-task" });
  if (onMore)
    actions.push({ icon: icons.moreActions, label: "More actions", onPress: onMore, testID: "chat-more-actions" });
  return <TopBar title={String(count)} onBack={onClose} backLabel="Stop choosing messages" actions={actions} />;
}
