// M9-T19.5: the running meeting with its connection, for CallHost.tsx: <MeetingSlot /> when `call.meeting` is there,
// beside <CallOutlet />. It stands outside of <CallRoom>, because going to a small group and back makes a new
// connection, and the private notes must outlive that.
import { useEffect, useState } from "react";
import { parseCallMeeting } from "../../../../../shared/communication/callPermissions";
import { MeetingRoom } from "../../meetings/room/MeetingRoom";
import { createNoteDraft } from "../../meetings/tools/noteDraft";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { CallRoom } from "../engine/CallRoom";

/** Nothing without a running meeting. */
export function MeetingSlot() {
  const { call, company, session } = useWorkspace();
  const meeting = parseCallMeeting(call?.meeting);
  if (!call || !meeting) return null;
  // The notes are of one person and one date
  const key = [call.companyId || company, session?.user.id, meeting.meetingId, meeting.occurrenceId].join("|");
  return <OneMeeting key={key} />;
}

function OneMeeting() {
  const [notes] = useState(createNoteDraft);
  useEffect(() => () => notes.write(""), [notes]);
  return (
    <CallRoom>
      <MeetingRoom notes={notes} />
    </CallRoom>
  );
}
