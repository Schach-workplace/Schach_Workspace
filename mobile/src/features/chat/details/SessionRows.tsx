import { canSeeSessions } from "../../../sessionAccess";
import { icons } from "../../../ui/icons";
import { RecordingsList } from "../../calls/recordings/RecordingsList";
import { TranscriptsList } from "../../calls/recordings/TranscriptsList";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation } from "../../shell/workspaceTypes";
import { openChatPage } from "../work/chatPages";
import { ChatSessions } from "./ChatSessions";
import { ToolRow } from "./ToolRow";

export type SessionRowsProps = { conversation: Conversation; names: Record<string, string> };

// M7-T13.5: files, boards, recordings, voice room and webinar. They open the tools of today until M8, M9 and M11
export function SessionRows({ conversation, names }: SessionRowsProps) {
  const w = useWorkspace();
  const { id, kind, archived, historyVisibility, permissions } = conversation;
  const me = w.session?.user.id ?? "";
  const sessions = kind === "channel" && !archived && !w.call && canSeeSessions(historyVisibility, permissions?.joined);
  return (
    <>
      <ToolRow
        icon={icons.knowledge}
        label="Files, boards and notes"
        onPress={() => openChatPage({ page: "boards", conversationId: id })}
        testID="details-files"
      />
      <ToolRow icon={icons.record} label="Recordings" mayBeEmpty testID="details-recordings">
        <RecordingsList company={w.company} conversationId={id} last={false} />
        <TranscriptsList company={w.company} conversationId={id} />
      </ToolRow>
      {sessions ? (
        <ToolRow icon={icons.speaking} label="Voice room and webinar" mayBeEmpty testID="details-sessions">
          <ChatSessions
            company={w.company}
            conversation={id}
            userId={me}
            foreground={w.foreground}
            nameOf={(userId) => names[userId] ?? "Company member"}
          />
        </ToolRow>
      ) : null}
    </>
  );
}
