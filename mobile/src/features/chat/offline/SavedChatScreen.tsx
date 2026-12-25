import { StatusBar } from "expo-status-bar";
import { conversationDisplayName, conversationParticipantNames } from "../../../../../shared/communication/identity";
import { client } from "../../../client";
import { Loading } from "../../../ui/Loading";
import { Screen } from "../../../ui/Screen";
import { isOffline } from "../../shell/PageFrame";
import { NeedsInternet } from "../../shell/NeedsInternet";
import { useConnection } from "../../shell/useConnection";
import { useWaitingItems } from "../../shell/useWaitingItems";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { ConversationTopBar } from "../ConversationTopBar";
import { chatPicture } from "../list/chatPicture";
import { useChatBack } from "../logic/useChatBack";
import { WaitingMessages } from "../WaitingMessages";
import { SavedMessages } from "./SavedMessages";
import { useSavedChat } from "./useSavedChat";

// A chat while the access is not checked yet: after a start without internet, or for a moment when the app comes back.
// It shows only what the phone kept. The route puts the real chat here as soon as the server has answered
export function SavedChatScreen({ id }: { id: string }) {
  const w = useWorkspace();
  const { back, label } = useChatBack(w.company);
  const connection = useConnection("chats");
  const offline = isOffline(connection.strip);
  const userId = w.session?.user.id ?? "";
  const copy = useSavedChat({ company: w.company, conversation: id, userId }, true);
  const waits = useWaitingItems(id).items.length > 0;
  const people = w.saved?.home.data.people ?? [];
  const chat = w.saved?.chats?.data.rows.find((one) => one.id === id);
  return (
    <>
      <StatusBar style="light" />
      <Screen
        testID="conversation"
        scroll={false}
        offlineAware={connection.strip ? { ...connection.strip, savedAt: copy?.savedAt ?? null } : false}
        topBar={
          <ConversationTopBar
            name={chat ? conversationDisplayName(chat, people) : "Chat"}
            peerId={chat?.peerId}
            direct={chat?.kind === "dm"}
            picture={chat ? chatPicture(chat) : undefined}
            people={0}
            offline={offline}
            typists={[]}
            onBack={back}
            backLabel={label}
          />
        }
      >
        {copy || (waits && copy === null) ? (
          <SavedMessages
            copy={copy}
            me={userId}
            direct={chat?.kind === "dm"}
            names={conversationParticipantNames(chat, people)}
            after={
              <WaitingMessages
                scope={{ serverOrigin: client.endpoint, companyId: w.company, userId, conversationId: id }}
                box={false}
              />
            }
            offline={offline}
          />
        ) : copy === null && offline ? (
          <NeedsInternet title="This chat needs internet" onRetry={() => void connection.retry()} />
        ) : (
          <Loading label="Opening the chat" />
        )}
      </Screen>
    </>
  );
}
