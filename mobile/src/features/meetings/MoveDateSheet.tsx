// M9-T05.2: moves one date of a series. The other dates stay. It asks first and says who is told (G-MEET-C10).
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  meetingDurationProblem,
  resolveWallTime,
  wallTimeIn,
  type MeetingOccurrence,
} from "../../../../shared/communication/meetings";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { DateChoice } from "../../ui/DateChoice";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { TimeField } from "../../ui/TimeField";
import { zoneName } from "../tasks/timeZones";
import { LengthField } from "./LengthField";
import { problemWords } from "./meetingProblem";
import { momentWords, startNotes } from "./meetingTimes";
import { useMoveMeeting } from "./useMeetingActions";

export type MoveDateSheetProps = {
  company: string;
  occurrence: MeetingOccurrence;
  zone: string; // of the phone
  onSaved: () => void;
  onClose: () => void;
};

/** Mounted only while it is open, so it always starts with the time of the meeting. */
export function MoveDateSheet({ company, occurrence, zone, onSaved, onClose }: MoveDateSheetProps) {
  const { date, time, duration, set, busy, problem, submit } = useMoveMeeting({ company, occurrence, onSaved });
  const [now] = useState(() => Date.now());
  const [asking, setAsking] = useState(false);
  const [wrong, setWrong] = useState("");
  const { timeZone } = occurrence;
  const local = `${date}T${time}`;
  const start = resolveWallTime(local, timeZone);
  const change = (patch: Parameters<typeof set>[0]) => {
    setWrong("");
    set(patch);
  };

  function ask() {
    if (!start || meetingDurationProblem(duration)) setWrong("Choose a day, a time and how long it lasts.");
    else if (start.ms <= Date.now()) setWrong("This time is over. Choose a later one.");
    else setAsking(true);
  }

  return (
    <Sheet
      open
      title="Move this date"
      busy={busy}
      error={wrong || (problem ? problemWords(problem) : undefined)}
      onClose={onClose}
      actions={
        <Button
          kind="primary"
          label="Move"
          icon={icons.check}
          busy={busy}
          busyLabel="Moving…"
          testID="meeting-move-save"
          onPress={ask}
        />
      }
    >
      <View style={styles.body}>
        <Notice text="Only this date moves. The other dates stay." />
        <DateChoice
          label="Day"
          required
          value={date}
          timeZone={timeZone}
          min={wallTimeIn(now, timeZone).slice(0, 10)}
          onChange={(day) => change({ date: day })}
        />
        <TimeField
          label="Starts"
          required
          value={time}
          help={timeZone === zone ? undefined : `Time in ${zoneName(timeZone)}`}
          onChange={(at) => change({ time: at })}
        />
        <LengthField value={duration} onChange={(minutes) => change({ duration: minutes })} />
        {startNotes(local, timeZone, zone, now).map((note) => (
          <Text key={note} accessibilityLiveRegion="polite" style={styles.note}>
            {note}
          </Text>
        ))}
      </View>
      <ConfirmSheet
        open={asking}
        title="Move this date?"
        detail={`The new time is ${start ? momentWords(start.ms, zone, now).replace(/^T(oday|omorrow)/, (word) => word.toLowerCase()) : ""}. All invited people are told.`}
        confirmLabel="Move it"
        confirmIcon={icons.check}
        busy={busy}
        busyLabel="Moving…"
        onClose={() => setAsking(false)}
        onConfirm={() => void submit().finally(() => setAsking(false))}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg },
  note: { ...text.note, color: color.ink },
});
