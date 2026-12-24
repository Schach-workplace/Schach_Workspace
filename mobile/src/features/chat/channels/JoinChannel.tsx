// M7-T17.3 (G-CHAT-C17): the strip of an open channel that this person reads but did not join. The conversation page
// shows it in the place of the message box.
import { membershipActions } from "../../../../../shared/communication/membership";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation } from "../../shell/workspaceTypes";
import { failedMessage, useSend } from "../settings/sending";

export const ANNOUNCEMENT_LINE = "Only owners and moderators write here";

export type JoinChannelProps = {
  conversation: Conversation; // with its permissions
  onJoined: () => Promise<void> | void; // reads the chat again
};

const mayJoin = (conversation: Conversation) => {
  const { joined, canJoin } = membershipActions(conversation.permissions, conversation);
  return conversation.kind === "channel" && !joined && canJoin;
};
/** The strip stands in the place of the message box: the person can join, and cannot write before that. */
export const asksToJoin = (conversation: Conversation) => mayJoin(conversation) && !conversation.permissions?.post;

/** Nothing for a person who is in the channel already, or who may not join it. */
export function JoinChannel({ conversation, onJoined }: JoinChannelProps) {
  const { company } = useWorkspace();
  const say = useMessage();
  const { busy, send } = useSend();
  if (!mayJoin(conversation)) return null;

  async function join() {
    const answer = await send("join", () =>
      client.request(`/companies/${company}/conversations/${encodeURIComponent(conversation.id)}/join`, "POST", {}),
    );
    if (!answer) return;
    if (!answer.ok) {
      const banned = (answer.error as { code?: unknown } | null)?.code === "room_banned";
      say(
        banned
          ? { kind: "refused", title: "You cannot join", detail: "A moderator banned you from this channel." }
          : failedMessage(answer.error, "You did not join"),
      );
      return;
    }
    say({ kind: "done", title: "You joined", detail: conversation.title });
    await onJoined();
  }
  return (
    <ActionStrip
      note={
        conversation.postingPolicy === "announcement" ? ANNOUNCEMENT_LINE : "Join to write and to get the messages"
      }
      noteIcon={icons.info}
    >
      <Button
        label="Join"
        kind="primary"
        icon={icons.check}
        busy={!!busy}
        busyLabel="Joining…"
        spokenLabel={`Join ${conversation.title}`}
        testID="channel-join"
        onPress={() => void join()}
      />
    </ActionStrip>
  );
}
