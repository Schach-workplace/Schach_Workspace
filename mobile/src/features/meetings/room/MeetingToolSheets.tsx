// M9-T19: everything that More opens in a running meeting: the tools, the chat of the meeting, my notes, polls, small
// groups, captions, minutes, invitations and the guest link. Also what the meeting asks by itself: the notices of a
// recording and of the minutes, the question of captions, and the notes before leaving. One sheet at a time; MeetingRoom.tsx holds which one.
import { useEffect, useEffectEvent, useState } from "react";
import { StyleSheet, View } from "react-native";
import { captionsNeedConsent, captionsToTell } from "../../../../../shared/communication/callCaptions";
import { minutesTitle } from "../../../../../shared/communication/meetingMinutes";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { color } from "../../../ui/theme";
import { useCallRoom } from "../../calls/engine/callRoomContext";
import { ConsentSheet } from "../../calls/incoming/ConsentSheet";
import { useOpenChat } from "../../calls/one/useOpenChat";
import { CaptionSheets, captionsOffered } from "../../calls/sheets/CaptionSheets";
import { RecordingNoticeSheet } from "../../calls/sheets/RecordingNoticeSheet";
import type { CallTools } from "../../calls/sheets/useCallTools";
import { HostLinkSheet } from "../../guests/HostLinkSheet";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { InvitePeopleSheet } from "../InvitePeopleSheet";
import { MinutesNoticeSheet } from "../minutes/MinutesNoticeSheet";
import { MinutesTool, StopMinutesSheet } from "../minutes/MinutesTool";
import type { RoomMinutes } from "../minutes/useMeetingMinutes";
import { LeaveWithNotesSheet } from "../tools/LeaveWithNotesSheet";
import { MeetingChatScreen } from "../tools/MeetingChatScreen";
import { MeetingNotesSheet } from "../tools/MeetingNotesSheet";
import { MeetingPollsSheet } from "../tools/MeetingPollsSheet";
import { MeetingToolsSheet } from "../tools/MeetingToolsSheet";
import type { NoteDraft } from "../tools/noteDraft";
import { SmallGroupsSheet } from "../tools/SmallGroupsSheet";
import type { MeetingLive } from "../tools/useMeetingLive";
import type { useMeeting } from "../useMeeting";

export type MeetingSheet =
  | ""
  // MeetingLayer.tsx
  | "people"
  | "person"
  | "muteAll"
  | "whoWaits"
  | "present"
  | "instead"
  // here
  | "tools"
  | "chat"
  | "notes"
  | "polls"
  | "groups"
  | "captions"
  | "invite"
  | "link"
  | "stopMinutes"
  | "leaveNotes";

export type MeetingToolSheetsProps = {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  sheet: MeetingSheet;
  onSheet: (sheet: MeetingSheet) => void;
  live: MeetingLive;
  /** Recording and captions. */
  tools: CallTools;
  minutes?: RoomMinutes;
  /** Nothing else is open: the notice "This meeting is being written down" may show. */
  minutesTell?: boolean;
  notes: NoteDraft;
  /** The meeting as the calendar knows it. */
  about: Pick<ReturnType<typeof useMeeting>, "meeting" | "occurrence" | "problem" | "load">;
  waiting: number;
  capacity?: number;
  /** The organizer: people of the chat. */
  canInvite: boolean;
  /** Host and co-host: the guest link. `mayShare` ends at once while the call connects again, the open sheet stays. */
  canShare: boolean;
  mayShare: boolean;
  canAskToPresent: boolean;
  onSwitchCamera?: () => void;
  /** The recording asks or tells now: nothing else is open. */
  recordingAsks: boolean;
  /** Closing the question of an older recording is no answer. The tools still have it. */
  onAnswerLater: (recordingId: string) => void;
  /** The red button: asks about notes and about the others first. */
  onLeave: () => void;
  /** The notes are saved or not wanted. */
  onLeaveWithoutNotes: () => void;
};

export function MeetingToolSheets({
  company,
  meetingId,
  occurrenceId,
  title,
  sheet,
  onSheet,
  live,
  tools: { recording, captions },
  minutes,
  minutesTell = false,
  notes,
  about,
  waiting,
  capacity,
  canInvite,
  canShare,
  mayShare,
  canAskToPresent,
  onSwitchCamera,
  recordingAsks,
  onAnswerLater,
  onLeave,
  onLeaveWithoutNotes,
}: MeetingToolSheetsProps) {
  const { breakouts, connection, window: place } = useCallRoom();
  const w = useWorkspace();
  const say = useMessage();
  const openChat = useOpenChat();
  const { strip } = useConnection();
  const { meeting, occurrence, problem, load } = about;

  // The question or the notice of captions opens by itself, and two sheets at once do not work on an iPhone
  const captionsAsk =
    captionsNeedConsent(captions.session) || captionsToTell(captions.session, w.session?.user.id ?? "") ? captions.session.id : "";
  const [captionsLater, setCaptionsLater] = useState("");
  const makeRoom = useEffectEvent(() => onSheet(""));
  useEffect(() => {
    if (captionsAsk) makeRoom();
  }, [captionsAsk]);

  if (recordingAsks)
    return (
      <>
        <RecordingNoticeSheet
          meeting
          view={recording.notice}
          onOk={recording.noticeRead}
          onLeave={() => {
            recording.noticeRead();
            onLeave();
          }}
        />
        <ConsentSheet
          inCall
          view={recording.notice ? null : recording.question}
          onAnswer={(decision) =>
            decision === "dismissed" ? onAnswerLater(recording.question?.id ?? "") : void recording.answer(decision)
          }
        />
      </>
    );

  const to = (next: MeetingSheet) => () => onSheet(next);
  const close = to("");
  const { record, stop, withdraw, question } = recording;
  const recorder = recording.busy ? undefined : (record ?? stop);
  const groups = breakouts.view?.canManage ? breakouts.view : null;
  // Not everybody in a meeting is in the chat of its group
  const chat = meeting?.conversationId ?? connection.call.conversationId ?? "";
  const inChat = company === w.company && w.conversations.some(({ id }) => id === chat);
  const startMinutes = async (tools: RoomMinutes) => {
    if (!(await tools.start())) return; // the row says why
    close();
    say({ kind: "done", title: minutesTitle({ state: "listening" }) });
  };
  const stopMinutes = async (tools: RoomMinutes) => {
    if (!(await tools.stop())) return; // the question stays open and says why
    close();
    say({ kind: "done", title: "Minutes stopped" });
  };
  return (
    <>
      {minutes ? (
        <>
          <MinutesNoticeSheet
            minutes={minutesTell && (!captionsAsk || captionsAsk === captionsLater) ? minutes.notice : null}
            onOk={minutes.noticeRead}
            onLeave={() => {
              minutes.noticeRead();
              onLeave();
            }}
          />
          <StopMinutesSheet
            open={sheet === "stopMinutes"}
            busy={minutes.busy === "stop"}
            error={minutes.problem}
            onStop={() => void stopMinutes(minutes)}
            onClose={() => {
              minutes.clearProblem();
              close();
            }}
          />
        </>
      ) : null}
      <MeetingToolsSheet
        open={sheet === "tools"}
        onClose={close}
        live={live}
        waiting={waiting}
        onPeople={to("people")}
        onChat={to("chat")}
        onNotes={to("notes")}
        onPolls={to("polls")}
        onCaptions={captionsOffered(captions) ? to("captions") : undefined}
        recording={
          recorder && {
            running: !record,
            onPress: () => {
              close();
              void recorder();
            },
          }
        }
        onInvite={canInvite ? to("invite") : undefined}
        onShareLink={mayShare ? to("link") : undefined}
        onSmallGroups={groups ? to("groups") : undefined}
        onAskToPresent={canAskToPresent ? to("present") : undefined}
        onSwitchCamera={
          onSwitchCamera &&
          (() => {
            close();
            onSwitchCamera();
          })
        }
      >
        {minutes?.minutes && minutes.minutes.state !== "unavailable" ? (
          <MinutesTool
            minutes={minutes.minutes}
            busy={minutes.busy}
            problem={minutes.problem}
            onStop={() => {
              minutes.clearProblem();
              onSheet("stopMinutes");
            }}
            onStart={() => void startMinutes(minutes)}
          />
        ) : null}
        {question ? (
          <MenuRow
            icon={icons.record}
            label="Answer about the recording"
            detail="Someone wants to record this meeting"
            testID="tool-consent"
            onPress={() => {
              close();
              onAnswerLater("");
            }}
          />
        ) : null}
        {withdraw ? (
          <MenuRow
            icon={icons.notAllowed}
            label="Take back my consent"
            detail="The recording stops"
            testID="tool-withdraw"
            onPress={() => {
              close();
              void withdraw();
            }}
          />
        ) : null}
      </MeetingToolsSheet>
      {sheet === "chat" ? (
        <View style={styles.chat}>
          <MeetingChatScreen
            live={live}
            title={title}
            onBack={close}
            onGroupChat={
              inChat
                ? () => {
                    close();
                    openChat(chat);
                    place.setMinimized(true);
                  }
                : undefined
            }
            connection={strip ?? false}
          />
        </View>
      ) : null}
      <MeetingNotesSheet open={sheet === "notes"} draft={notes} onClose={close} />
      <MeetingPollsSheet open={sheet === "polls"} live={live} onClose={close} />
      {groups ? (
        <SmallGroupsSheet open={sheet === "groups"} onClose={close} company={company} view={groups} onView={breakouts.show} />
      ) : null}
      <CaptionSheets captions={captions} open={sheet === "captions"} onClose={close} onLater={setCaptionsLater} />
      {sheet === "invite" && canInvite && meeting ? (
        <InvitePeopleSheet
          company={company}
          meetingId={meetingId}
          conversationId={meeting.conversationId}
          capacity={capacity ?? occurrence?.capacity}
          people={company === w.company ? w.work?.people : undefined}
          onSaved={() => {
            close();
            void load();
            say({ kind: "done", title: "People invited", detail: "The invitation is in their Inbox." });
          }}
          onClose={close}
        />
      ) : null}
      {sheet === "link" && canShare ? (
        <HostLinkSheet
          company={company}
          meetingId={meetingId}
          occurrenceId={occurrenceId}
          title={title}
          endAt={occurrence?.endAt}
          reconnecting={!mayShare}
          onInvitePeople={canInvite ? to("invite") : undefined}
          onRetryPeople={!meeting && problem ? () => void load() : undefined}
          onClose={close}
        />
      ) : null}
      <LeaveWithNotesSheet
        open={sheet === "leaveNotes"}
        draft={notes}
        onLeave={() => {
          close();
          onLeaveWithoutNotes();
        }}
        onClose={close}
      />
    </>
  );
}

const styles = StyleSheet.create({
  // A whole page over the meeting. The meeting goes on under it
  chat: { ...StyleSheet.absoluteFill, zIndex: 30, backgroundColor: color.page },
});
