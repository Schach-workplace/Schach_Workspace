// No drawing: follows MeetingTools
// The row "Minutes" in the meeting tools: everybody reads the state, the host can stop and start. Stopping asks first,
// because what is said after that is not in the minutes.
import { minutesLine, minutesNote, minutesTitle, type MeetingMinutes } from "../../../../../shared/communication/meetingMinutes";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import type { MinutesTools } from "./useMeetingMinutes";

/** What the host can do now. "": nothing, also for everybody else and when the company has minutes off. */
export function minutesChange({ state, reason, canControl }: Pick<MeetingMinutes, "state" | "reason" | "canControl">): "stop" | "start" | "" {
  if (!canControl || state === "unavailable" || (state === "off" && reason === "company_switch")) return "";
  return state === "listening" ? "stop" : "start";
}

export type MinutesToolProps = {
  minutes: MeetingMinutes;
  busy: MinutesTools["busy"];
  problem?: string; // starting did not work
  onStop: () => void; // opens the question
  onStart: () => void;
};

export function MinutesTool({ minutes, busy, problem, onStop, onStart }: MinutesToolProps) {
  const change = minutesChange(minutes);
  const line = [minutesLine(minutes), minutesNote(minutes)].filter(Boolean).join(" ");
  return (
    <ListRow
      first
      lead={<IconBox icon={icons.minutes} />}
      title={minutesTitle({ state: "ready" })}
      second={problem || line}
      testID="tool-minutes"
      end={
        change ? (
          <Button
            label={change === "stop" ? "Stop" : "Start"}
            spokenLabel={change === "stop" ? "Stop the minutes" : "Start the minutes"}
            busy={busy === "start"}
            busyLabel="Starting…"
            onPress={change === "stop" ? onStop : onStart}
            testID={`tool-minutes-${change}`}
          />
        ) : undefined
      }
    />
  );
}

export type StopMinutesSheetProps = {
  open: boolean;
  busy: boolean;
  error: string;
  onStop: () => void;
  onClose: () => void;
};

export function StopMinutesSheet({ open, busy, error, onStop, onClose }: StopMinutesSheetProps) {
  return (
    <ConfirmSheet
      open={open}
      title="Stop the minutes?"
      detail="What people say from now on is not written down. You can start again."
      detailIcon={icons.minutes}
      confirmLabel="Stop minutes"
      confirmIcon={icons.stop}
      busy={busy}
      busyLabel="Stopping…"
      error={error || undefined}
      onConfirm={onStop}
      onClose={onClose}
    />
  );
}
