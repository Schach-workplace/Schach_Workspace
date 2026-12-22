import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo } from "react-native";
import { Box, type Button } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import MeetingLiveSheet from "./MeetingLiveSheet";
import MeetingModerationSheet from "./MeetingModerationSheet";
import MeetingLobbySheet from "./MeetingLobbySheet";
import { lobbyPaths, lobbyQueue, parseMeetingLobby } from "../../shared/communication/meetingLobby";
import { meetingLivePaths, parseMeetingLiveView } from "../../shared/communication/meetingLive";
import { useMeetingPoll } from "./useMeetingPoll";
import LiveMeetingInvites from "./LiveMeetingInvites";
import PrivateMeetingNotes, { type NoteDraft } from "./PrivateMeetingNotes";
import { onActiveMeetingLobby } from "./meetingLobbyNotice";

/** An occurrence's tools stay inside the active call surface and keep the room mounted. */
const lobbyFailure = () => "Rechecking lobby";
const activityFailure = () => "Activity unavailable";

type Props = {
  notes?: NoteDraft;
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  userId: string;
  names: (id: string) => string;
};

export default function MeetingCallTools(props: Props) {
  return <Tools key={JSON.stringify([props.company, props.meetingId, props.occurrenceId, props.userId])} {...props} />;
}

// Some Gluestack builds type the forwarded pressable ref as its props.
// Check for a native focus target before requesting accessibility focus.
function isTarget(node: unknown): node is ComponentRef<typeof Box> {
  return !!node && typeof node === "object" && "focus" in node && typeof node.focus === "function";
}

function Tools(props: Props) {
  const { notes, ...common } = props;
  const { company, meetingId, occurrenceId } = common;
  const [panel, setPanel] = useState<"lobby" | "live" | "people" | "invite" | "notes" | null>(null);
  const inviteButton = useRef<ComponentRef<typeof Button>>(null);
  const closeInvites = () => {
    setPanel(null);
    requestAnimationFrame(() => {
      const button = inviteButton.current;
      if (isTarget(button)) {
        button.focus();
        AccessibilityInfo.sendAccessibilityEvent?.(button, "focus");
      }
    });
  };
  const cursors = useRef({ chat: 0, reaction: 0 });
  const readLobby = useCallback(async () => {
    const view = parseMeetingLobby(await client.request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)));
    if (!view || view.lobby.occurrenceId !== occurrenceId) throw Error();
    return { ...view.lobby, waiting: lobbyQueue(view.entries).waiting.length };
  }, [company, meetingId, occurrenceId]);
  const readActivity = useCallback(async () => {
    const { chat, reaction } = cursors.current;
    const view = parseMeetingLiveView(
      await client.request<unknown>(meetingLivePaths.live(company, meetingId, occurrenceId, chat, reaction)),
    );
    if (!view || view.occurrenceId !== occurrenceId) throw Error();
    cursors.current = { chat: view.chatCursor, reaction: view.reactionCursor };
    return view.hands.length;
  }, [company, meetingId, occurrenceId]);
  const {
    data: lobby,
    error: lobbyError,
    refresh: refreshLobby,
    denied,
  } = useMeetingPoll(readLobby, 5000, lobbyFailure);
  const { data: hands, error: activityError } = useMeetingPoll(readActivity, 5000, activityFailure);
  if (!lobby?.canManage && (panel === "lobby" || panel === "invite")) setPanel(null);
  useEffect(
    () =>
      onActiveMeetingLobby((target) => {
        if (
          target.company !== company ||
          target.meetingId !== meetingId ||
          target.occurrenceId !== occurrenceId ||
          !lobby?.canManage
        )
          return false;
        setPanel("lobby");
        return true;
      }),
    [company, meetingId, occurrenceId, lobby?.canManage],
  );
  return (
    <Box>
      <Box style={ui.row}>
        <Action
          title={
            activityError
              ? "Chat & activity (count unavailable)"
              : hands
                ? `Chat & activity (${hands} raised hand${hands === 1 ? "" : "s"})`
                : "Chat & activity"
          }
          onPress={() => setPanel("live")}
        />
        <Action title="People" onPress={() => setPanel("people")} />
        {!lobby && lobbyError && !denied && <Action title="Retry lobby" onPress={() => void refreshLobby()} />}
        {lobby?.canManage && (
          <Action
            title={lobbyError ? "Lobby (reconnecting)" : lobby.waiting ? `Lobby (${lobby.waiting} waiting)` : "Lobby"}
            onPress={() => setPanel("lobby")}
          />
        )}
        {lobby?.canManage && (
          <Action
            buttonRef={inviteButton}
            title="Invite people"
            disabled={!!lobbyError}
            onPress={() => setPanel("invite")}
          />
        )}
        {notes && <Action title="Private notes" onPress={() => setPanel("notes")} />}
      </Box>
      {panel === "notes" && notes && <PrivateMeetingNotes draft={notes} onClose={() => setPanel(null)} />}
      {panel === "invite" && lobby?.canManage && (
        <LiveMeetingInvites {...common} reconnecting={!!lobbyError} capacity={lobby.capacity} onClose={closeInvites} />
      )}
      {panel === "live" && <MeetingLiveSheet {...common} onClose={() => setPanel(null)} />}
      {panel === "people" && <MeetingModerationSheet {...common} onClose={() => setPanel(null)} />}
      {panel === "lobby" && lobby?.canManage && (
        <MeetingLobbySheet {...common} reconnecting={!!lobbyError} onClose={() => setPanel(null)} />
      )}
    </Box>
  );
}
