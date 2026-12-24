import { useState } from "react";
import { IntelligenceSheet } from "../../../IntelligenceLauncher";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import type { LocalHelpChoice } from "../../ai/localhelp/useLocalHelp";
import { useOfferedKinds } from "../../ai/localhelp/useOfferedKinds";
import { splitSentence } from "../../shell/messages";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { RemindSheet } from "../saved/RemindSheet";
import { pinMessage, saveMessage } from "../saved/useMessageList";
import { writtenWords } from "../select/messageWords";
import { openChatPage, useChatPages } from "./chatPages";

export type ToolActionsProps = {
  message: Message;
  conversation: Conversation;
  canWrite: boolean;
  onDone: () => void; // closes the sheet, nothing is chosen any more
};

// M7-T18: save, remind me, pin, a poll or question, and AI help for this message
export function ToolActions(props: ToolActionsProps) {
  const pages = useChatPages(props.conversation.id, "tools");
  return pages ? <Rows {...props} canPin={pages.canPin} /> : null;
}

/** What AI help can read of a message: its words and its voice notes. */
function helpChoices(message: Message): LocalHelpChoice[] {
  const { id, conversationId, revision: expectedRevision, recordings = [] } = message;
  const read = { conversationId, expectedRevision };
  return [
    ...(writtenWords(message)
      ? [{ label: "This message", source: { ...read, kind: "message" as const, id, selectedFieldSet: "body" } }]
      : []),
    ...recordings
      .filter(({ kind }) => kind === "audio")
      .map((voice) => ({
        label: "The voice note of this message",
        source: { ...read, kind: "voice_media" as const, id: voice.id, parentId: id, selectedFieldSet: "audio" },
      })),
  ];
}

function Rows({ message, conversation, canWrite, canPin, onDone }: ToolActionsProps & { canPin: boolean }) {
  const { company } = useWorkspace();
  const say = useMessage();
  const { kinds = [] } = useOfferedKinds();
  const [shown, setShown] = useState<"remind" | "help" | null>(null);
  const choices = helpChoices(message);
  const close = () => setShown(null);

  async function change(work: () => Promise<unknown>, title: string, detail: string) {
    try {
      await work();
      say({ kind: "done", title, detail });
    } catch (e) {
      say({
        kind: "failed",
        ...splitSentence((e as Error).message),
        action: { label: "Try again", onPress: () => void change(work, title, detail) },
      });
    }
  }
  /** The sheet closes at once. The result comes as a message on the page. */
  function leaveAnd(...work: Parameters<typeof change>) {
    onDone();
    void change(...work);
  }

  return (
    <>
      <MenuRow
        icon={icons.save}
        label="Save"
        detail="Only you see it"
        onPress={() => leaveAnd(() => saveMessage(company, message), "Message saved", "Find it in Saved messages.")}
        testID="chat-save"
      />
      <MenuRow icon={icons.remindMe} label="Remind me" onPress={() => setShown("remind")} testID="chat-remind" />
      {canPin ? (
        <MenuRow
          icon={icons.priority}
          label="Pin"
          detail="Everybody finds it in the chat details"
          onPress={() =>
            leaveAnd(() => pinMessage(company, message, true), "Message pinned", "Everybody finds it in the chat details.")
          }
          testID="chat-pin"
        />
      ) : null}
      {canWrite ? (
        <MenuRow
          icon={icons.checklist}
          label="Poll or question"
          detail="Also an event or a decision"
          onPress={() => {
            onDone();
            openChatPage(conversation.id, { kind: "request", message });
          }}
          testID="chat-request-new"
        />
      ) : null}
      {kinds.length && choices.length ? (
        <MenuRow
          icon={icons.askAi}
          label="AI help"
          detail="A summary, suggested tasks or a transcript"
          onPress={() => setShown("help")}
          testID="chat-ai-help"
        />
      ) : null}
      {/* Inside of the sheet: iOS opens a second window only from the first one */}
      {shown === "remind" ? (
        <RemindSheet
          onRemind={async (at) => {
            await saveMessage(company, message, at);
            onDone();
          }}
          onClose={close}
        />
      ) : null}
      {shown === "help" ? <IntelligenceSheet choices={choices} onClose={close} /> : null}
    </>
  );
}
