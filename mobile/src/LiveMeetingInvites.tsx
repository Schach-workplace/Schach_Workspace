import { lazy, Suspense, useEffect, useState } from "react";
import { meetingPaths, parseMeeting } from "../../shared/communication/meetings";
import { client } from "./client";
import { Text } from "./GluestackUI";
import { Sheet } from "./ConnectUI";
import MeetingGuestsSheet from "./MeetingGuestsSheet";

// Load the calendar editor only when the host requests it. In particular,
// call startup must not require the OS calendar or document sharing modules.
const InviteSheet = lazy(async () => ({ default: (await import("./MeetingsSection")).InviteSheet }));

// Lobby hosts may manage guest links. Only the organizer manages the
// conversation's member invitations. Never infer one permission from the other.
export default function LiveMeetingInvites(props: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  capacity: number;
  reconnecting: boolean;
  onClose: () => void;
}) {
  const { company, meetingId, occurrenceId, reconnecting } = props;
  const [conversation, setConversation] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [members, setMembers] = useState(false);
  if (reconnecting && (members || conversation)) {
    setConversation("");
    setMembers(false);
  }
  useEffect(() => {
    let active = true;
    if (!reconnecting) {
      void client
        .request<unknown>(meetingPaths.one(company, meetingId))
        .then((raw) => {
          const meeting = parseMeeting(raw);
          if (!meeting || meeting.id !== meetingId || !meeting.occurrences.some((o) => o.id === occurrenceId))
            throw new Error("Meeting details unavailable");
          if (active) {
            setFailed(false);
            setConversation(meeting.canManage ? meeting.conversationId : "");
          }
        })
        .catch(() => {
          if (active) {
            setConversation("");
            setFailed(true);
          }
        });
    }
    return () => {
      active = false;
    };
  }, [company, meetingId, occurrenceId, reconnecting, attempt]);
  if (members && conversation && !reconnecting) {
    return (
      <Suspense
        fallback={
          <Sheet title="Invite people" onClose={props.onClose}>
            <Text>Loading members…</Text>
          </Sheet>
        }
      >
        <InviteSheet
          conversationId={conversation}
          meetingId={meetingId}
          capacity={props.capacity}
          onSaved={props.onClose}
          onClose={props.onClose}
        />
      </Suspense>
    );
  }
  return (
    <MeetingGuestsSheet
      {...props}
      canManage
      retryMembers={
        failed
          ? () => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }
          : undefined
      }
      onInviteMembers={conversation ? () => setMembers(true) : undefined}
    />
  );
}
