// No drawing: follows MeetingDetail
// The minutes on the page of a meeting that is over, one row for each part. Every state has its words; the row opens
// the result of the meeting.
import { minutesCanRetry, MINUTES_RETRY_LABEL, minutesLine, minutesTitle } from "../../../../../shared/communication/meetingMinutes";
import { Button } from "../../../ui/Button";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { useMeetingMinutes, type MinutesTools } from "./useMeetingMinutes";

export type MinutesRowProps = {
  tools: Pick<MinutesTools, "minutes" | "busy" | "problem" | "retry">;
  /** The number of this part when the meeting had several. */
  part?: number;
  first: boolean;
  onOpen: () => void;
};

/** Without minutes on this server only a part has a row, with the recap as before. */
export const hasMinutesRow = ({ minutes }: Pick<MinutesTools, "minutes">) => !!minutes && minutes.state !== "unavailable";

export function MinutesRow({ tools, part, first, onOpen }: MinutesRowProps) {
  const { minutes, busy, problem, retry } = tools;
  const named = (title: string) => (part ? `${title}, part ${part}` : title);
  if (!minutes || !hasMinutesRow(tools))
    return part ? <ListRow first={first} lead={<IconBox icon={icons.notes} />} title={named("Recap")} onPress={onOpen} /> : null;
  return (
    <ListRow
      first={first}
      lead={<IconBox icon={icons.minutes} />}
      title={named(minutesTitle(minutes))}
      second={problem || minutesLine(minutes)}
      testID="meeting-minutes"
      onPress={onOpen}
      end={
        minutesCanRetry(minutes) ? (
          <Button
            label={MINUTES_RETRY_LABEL}
            spokenLabel={`${MINUTES_RETRY_LABEL}. Write the minutes`}
            busy={busy === "retry"}
            busyLabel="Trying…"
            testID="meeting-minutes-retry"
            onPress={() => void retry()}
          />
        ) : undefined
      }
    />
  );
}

/** A part that the page does not read by itself. */
export function MinutesOfPart({ company, call, occurrenceId, ...row }: Omit<MinutesRowProps, "tools"> & { company: string; call: string; occurrenceId: string }) {
  return <MinutesRow {...row} tools={useMeetingMinutes(company, call, true, { occurrenceId })} />;
}
