// M9-T10, M9-T11 and M9-T19: a running meeting, inside <CallRoom> (features/calls/parts/MeetingSlot.tsx puts it there).
// What must go on while the meeting is small lives here: the shared screen, the presenter, chat and hands, the
// recording, the minutes, the captions and the open sheet.
import { useEffect, useEffectEvent, useState } from "react";
import { onActiveMeetingLobby } from "../../../meetingLobbyNotice";
import { useMessage } from "../../../ui/Message";
import { useCallRoom } from "../../calls/engine/callRoomContext";
import { useScreenShare } from "../../calls/engine/useScreenShare";
import { useGroupPeople } from "../../calls/group/useGroupPeople";
import { RunningCallSurface } from "../../calls/parts/RunningCallSurface";
import { useCallTools } from "../../calls/sheets/useCallTools";
import { callErrorText } from "../../calls/start/callErrors";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useMeetingMinutes, useMinutesNotice } from "../minutes/useMeetingMinutes";
import { hasNotes, type NoteDraft } from "../tools/noteDraft";
import { useMeetingLive } from "../tools/useMeetingLive";
import { useMeeting } from "../useMeeting";
import { MeetingLayer } from "./MeetingLayer";
import type { MeetingSheet } from "./MeetingToolSheets";
import { usePresenter } from "./usePresenter";

/** `notes` belong to the caller: they outlive a move between small groups, which makes this one anew. */
export type MeetingRoomProps = { notes: NoteDraft };

/** Nothing for a call that is not a meeting. */
export function MeetingRoom({ notes }: MeetingRoomProps) {
  const { meeting, company } = useCallRoom();
  if (!meeting || !company) return null;
  const { meetingId, occurrenceId } = meeting;
  return (
    <Running
      key={`${company}:${meetingId}:${occurrenceId}`}
      company={company}
      meetingId={meetingId}
      occurrenceId={occurrenceId}
      notes={notes}
    />
  );
}

function Running({ company, meetingId, occurrenceId, notes }: MeetingRoomProps & {
  company: string;
  meetingId: string;
  occurrenceId: string;
}) {
  const room = useCallRoom();
  const w = useWorkspace();
  const say = useMessage();
  const { connection, connected, publish, leave, minimized } = room;
  const { setMinimized } = room.window;
  const [sheet, setSheet] = useState<MeetingSheet>("");
  const people = useGroupPeople(room);
  const share = useScreenShare({ kind: connection.call.kind, publish, connected });
  const presenter = usePresenter({
    company,
    callId: connection.call.id,
    me: w.session?.user.id ?? "",
    presenterId: people.facts?.presenterId,
    connected,
    share,
  });
  const live = useMeetingLive({ company, meetingId, occurrenceId, reading: sheet === "chat" && !minimized });
  const tools = useCallTools(room);
  const written = useMeetingMinutes(company, connection.call.id, true, {
    live: true,
    conversationId: connection.call.conversationId,
  });
  const told = useMinutesNotice([w.session?.user.id, company, meetingId, occurrenceId].join("|"), written.minutes);
  const about = useMeeting({
    company,
    meetingId,
    occurrenceId,
    fallbackZone: w.work?.company.timezone ?? "UTC",
    foreground: w.foreground,
  });

  // The alert "somebody waits" opens People of the meeting that runs
  useEffect(
    () =>
      onActiveMeetingLobby((target) => {
        if (target.company !== company || target.meetingId !== meetingId || target.occurrenceId !== occurrenceId) return false;
        setMinimized(false);
        setSheet("people");
        return true;
      }),
    [company, meetingId, occurrenceId, setMinimized],
  );

  const { error } = tools.recording;
  const tellError = useEffectEvent(() => {
    say({ kind: "failed", title: "The recording did not change", detail: callErrorText(error) });
  });
  useEffect(() => {
    if (error) tellError();
  }, [error]);

  /** From the small card: the question about the notes needs the whole page. */
  const leaveSmall = () => {
    if (!hasNotes(notes)) {
      leave();
      return;
    }
    setMinimized(false);
    setSheet("leaveNotes");
  };

  return (
    <RunningCallSurface share={share} onLeave={leaveSmall}>
      <MeetingLayer
        company={company}
        meetingId={meetingId}
        occurrenceId={occurrenceId}
        share={share}
        presenter={presenter}
        people={people}
        sheet={sheet}
        onSheet={setSheet}
        live={live}
        tools={tools}
        minutes={{ ...written, ...told }}
        notes={notes}
        about={about}
      />
    </RunningCallSurface>
  );
}
