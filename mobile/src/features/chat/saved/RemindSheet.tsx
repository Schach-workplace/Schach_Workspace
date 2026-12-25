// No drawing: follows ConversationMenu
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { resolveSchedule, scheduleCandidates } from "../../../../../shared/communication/scheduling";
import { Button } from "../../../ui/Button";
import { DateChoice } from "../../../ui/DateChoice";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";
import { TimeField } from "../../../ui/TimeField";
import { companyDate, shiftDate } from "../../../workDates";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { INDIA, sendTimeWords } from "../later/times";

export type RemindSheetProps = {
  onRemind: (at: string) => Promise<unknown>; // throws when it did not work
  onClose: () => void;
};

const HOUR = 3_600_000;
const MORNING = "09:00";

// M7-T18.1: when the app reminds this person of a message. It opens with the sheet, so the times are fresh
export function RemindSheet({ onRemind, onClose }: RemindSheetProps) {
  const say = useMessage();
  const zone = useWorkspace().work?.company.timezone ?? INDIA;
  const [opened] = useState(() => Date.now());
  const today = companyDate(new Date(opened), zone);
  const tomorrow = shiftDate(today, 1);
  const [picking, setPicking] = useState(false);
  const [day, setDay] = useState(tomorrow);
  const [time, setTime] = useState(MORNING);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const words = (at: string) => sendTimeWords(at, zone, new Date(opened));

  async function choose(at: string) {
    setBusy(true);
    setError("");
    try {
      await onRemind(at);
      say({ kind: "done", title: "Reminder is set", detail: words(at) });
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  function choosePicked() {
    const local = `${day}T${time}`;
    // Of a time that comes twice the first one is taken: an hour early is better than an hour late
    const { sendAt, problem } = resolveSchedule(local, zone, Date.now(), scheduleCandidates(local, zone)[0]);
    if (sendAt) void choose(sendAt);
    else setError(problem ?? "Choose a date and a time.");
  }

  const morning = (date: string) => scheduleCandidates(`${date}T${MORNING}`, zone)[0] ?? "";
  const quick = [
    { label: "In one hour", at: new Date(opened + HOUR).toISOString() },
    { label: "Tomorrow", at: morning(tomorrow) },
    { label: "Next week", at: morning(shiftDate(today, 7)) },
  ].filter(({ at }) => at);

  return (
    <Sheet
      open
      title="Remind me"
      onClose={onClose}
      busy={busy}
      error={error || undefined}
      actions={
        picking ? (
          <Button
            kind="primary"
            label="Set the reminder"
            icon={icons.remindMe}
            busy={busy}
            busyLabel="Saving…"
            onPress={choosePicked}
            testID="remind-save"
          />
        ) : undefined
      }
    >
      {picking ? (
        <View style={styles.form}>
          <DateChoice
            label="Day"
            required
            value={day}
            timeZone={zone}
            min={today}
            max={shiftDate(today, 365)}
            onChange={(next) => {
              setDay(next);
              setError("");
            }}
          />
          <TimeField
            label="Time"
            required
            value={time}
            onChange={(next) => {
              setTime(next);
              setError("");
            }}
          />
        </View>
      ) : (
        <>
          {quick.map(({ label, at }) => (
            <MenuRow
              key={label}
              icon={label === "In one hour" ? icons.time : icons.remindMe}
              label={label}
              detail={words(at)}
              onPress={() => void choose(at)}
              testID={`remind-${label.toLowerCase().replaceAll(" ", "-")}`}
            />
          ))}
          <MenuRow
            icon={icons.date}
            label="Pick date and time"
            onPress={() => setPicking(true)}
            testID="remind-pick"
          />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.fields, paddingHorizontal: space.lg, paddingBottom: space.lg },
});
