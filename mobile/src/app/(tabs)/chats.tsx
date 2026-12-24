// M7-T11: the tab Chat. ?room=... searches in one chat
import { router, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { ChatListScreen } from "../../features/chat/list/ChatListScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function ChatsRoute() {
  const { company } = useWorkspace();
  const { room } = useLocalSearchParams<{ room?: string }>();
  useEffect(() => {
    // The page has taken it over. The same chat can then be searched again later
    if (room) router.setParams({ room: "" });
  }, [room]);
  return <ChatListScreen room={room} onOpenSpaces={() => router.push({ pathname: "/chat/spaces", params: { company } })} />;
}
