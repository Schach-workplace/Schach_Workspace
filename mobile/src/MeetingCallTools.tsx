import { useEffect, useState } from "react";
import { Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import MeetingLiveSheet from "./MeetingLiveSheet";
import MeetingModerationSheet from "./MeetingModerationSheet";
import MeetingLobbySheet from "./MeetingLobbySheet";
import { lobbyPaths, lobbyQueue, parseMeetingLobby } from "../../shared/communication/meetingLobby";
import { meetingLivePaths, parseMeetingLiveView } from "../../shared/communication/meetingLive";
import { onActiveMeetingLobby } from "./meetingLobbyNotice";

/** An occurrence's tools stay inside the active call surface and keep the room mounted. */
export default function MeetingCallTools(props: {
  company: string; meetingId: string; occurrenceId: string; title: string;
  userId: string; names: (id: string) => string;
}) {
  const { company, meetingId, occurrenceId } = props;
  const [panel, setPanel] = useState<"lobby" | "live" | "people" | null>(null);
  const [lobby, setLobby] = useState<{ canManage: boolean; waiting: number } | null>(null);
  const [hands, setHands] = useState(0);
  useEffect(() => onActiveMeetingLobby((target) => {
    if (target.company !== company || target.meetingId !== meetingId || target.occurrenceId !== occurrenceId || !lobby?.canManage) return false;
    setPanel("lobby");
    return true;
  }), [company, meetingId, occurrenceId, lobby?.canManage]);
  useEffect(() => {
    let live = true;
    let pending = false;
    let chatCursor = 0, reactionCursor = 0;
    async function refresh() {
      if (pending) return;
      pending = true;
      const [waiting, activity] = await Promise.allSettled([
        client.request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)),
        client.request<unknown>(meetingLivePaths.live(company, meetingId, occurrenceId, chatCursor, reactionCursor)),
      ]);
      pending = false;
      if (!live) return;
      const next = waiting.status === "fulfilled" ? parseMeetingLobby(waiting.value) : null;
      setLobby(next ? { canManage: next.lobby.canManage, waiting: lobbyQueue(next.entries).waiting.length } : null);
      if (activity.status === "fulfilled") {
        const view = parseMeetingLiveView(activity.value);
        if (view) {
          chatCursor = view.chatCursor;
          reactionCursor = view.reactionCursor;
          setHands(view.hands.length);
        } else setHands(0);
      } else setHands(0);
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => { live = false; clearInterval(timer); };
  }, [company, meetingId, occurrenceId]);
  return (
    <Box>
      <Box style={ui.row}>
        <Action title={hands ? `Chat & activity (${hands} raised hand${hands === 1 ? "" : "s"})` : "Chat & activity"} onPress={() => setPanel("live")} />
        <Action title="People" onPress={() => setPanel("people")} />
        {lobby?.canManage && <Action title={lobby.waiting ? `Lobby (${lobby.waiting} waiting)` : "Lobby"} onPress={() => setPanel("lobby")} />}
      </Box>
      {panel === "live" && <MeetingLiveSheet {...props} onClose={() => setPanel(null)} />}
      {panel === "people" && <MeetingModerationSheet {...props} onClose={() => setPanel(null)} />}
      {panel === "lobby" && lobby?.canManage && <MeetingLobbySheet {...props} onClose={() => setPanel(null)} />}
    </Box>
  );
}
