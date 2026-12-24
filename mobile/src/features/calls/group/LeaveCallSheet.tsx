// M8-T08.4: Leave asks only people who may end the call for everyone (canEnd from the server). All others leave
// at once, see useLeaveCall.
import { useState } from "react";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { Sheet } from "../../../ui/Sheet";
import type { CallRoomState } from "../engine/callRoomContext";

export type LeaveCallSheetProps = {
  open: boolean;
  onClose: () => void;
  onLeave: () => void;
  onEnd: () => void;
  meeting?: boolean;
  busy?: boolean; // the call is being ended
  error?: string;
};

export function LeaveCallSheet({ open, onClose, onLeave, onEnd, meeting = false, busy = false, error }: LeaveCallSheetProps) {
  const what = meeting ? "meeting" : "call";
  return (
    <Sheet open={open} title={busy ? `Ending the ${what}…` : `Leave the ${what}?`} onClose={onClose} busy={busy} error={error}>
      {busy ? null : (
        <>
          <MenuRow
            icon={icons.leave}
            label="Leave"
            detail={`The ${what} goes on for the others`}
            onPress={onLeave}
            testID="call-leave"
          />
          <MenuRow
            danger
            icon={icons.stop}
            label="End for everyone"
            detail={`The ${what} stops for all people in it`}
            onPress={onEnd}
            testID="call-end-for-everyone"
          />
        </>
      )}
    </Sheet>
  );
}

/** `press` is for the red button. */
export function useLeaveCall({ canEnd, ending, error, leave, end, meeting }: Pick<CallRoomState, "canEnd" | "ending" | "error" | "leave" | "end"> & {
  meeting: unknown;
}) {
  const [asking, setAsking] = useState(false);
  const [tried, setTried] = useState(false);
  const sheet: LeaveCallSheetProps = {
    // The right can end while the sheet is open
    open: asking && canEnd,
    onClose: () => setAsking(false),
    onLeave: leave,
    onEnd: () => {
      setTried(true);
      // The sheet was the question
      void end(async () => true);
    },
    meeting: !!meeting,
    busy: ending,
    error: tried && !ending && error ? error : undefined,
  };
  return {
    press: () => {
      if (!canEnd) return leave();
      setTried(false);
      setAsking(true);
    },
    sheet,
  };
}
