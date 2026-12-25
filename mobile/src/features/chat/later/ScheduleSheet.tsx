// No drawing: follows NewTask
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { messageBodyProblem, messagePreview } from "../../../../../shared/communication/richText";
import { defaultScheduleLocal, resolveSchedule, type ScheduledMessage } from "../../../../../shared/communication/scheduling";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { DateChoice } from "../../../ui/DateChoice";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { SelectField } from "../../../ui/SelectField";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { TimeField } from "../../../ui/TimeField";
import { companyDate, shiftDate } from "../../../workDates";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { ScheduleTime } from "../logic/useSendMessage";
import { INDIA, phoneZone, sendTimeWords, whenWords, zoneChoices, zoneName } from "./times";

export type ScheduleSheetProps = {
  message: { body: string; format?: string }; // the text of the message box
  row?: ScheduledMessage; // a planned message is changed: then its text can be changed too
  onSubmit: (when: ScheduleTime, body?: string) => Promise<void>; // throws when it did not work
  onClose: () => void;
};

/** "Today, 4:00 pm" inside of a sentence. The names of the days keep their capital. */
const lower = (words: string) => words.replace(/^(Today|Tomorrow)/, (day) => day.toLowerCase());

// M7-T18.2: when a message is sent. The date and the time are chosen, never typed
export function ScheduleSheet({ message, row, onSubmit, onClose }: ScheduleSheetProps) {
  const say = useMessage();
  const company = useWorkspace().work?.company.timezone;
  const phone = phoneZone();
  const [opened] = useState(() => Date.now());
  const [zone, setZone] = useState(row?.timeZone ?? company ?? INDIA);
  const [local, setLocal] = useState(() => row?.localTime ?? defaultScheduleLocal(opened, zone));
  const [fold, setFold] = useState(() => (row ? new Date(row.sendAt).toISOString() : "")); // which of two equal times
  const [body, setBody] = useState(row?.body ?? "");
  const [choosingZone, setChoosingZone] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const typed = !!row && body !== row.body;
  const sent = useUnsavedForm(typed);

  const [day = "", time = ""] = local.split("T");
  const now = new Date(opened);
  const today = companyDate(now, zone);
  const { candidates, sendAt, problem } = resolveSchedule(local, zone, opened, fold);
  const change = (next: string) => {
    setLocal(next);
    setError("");
  };

  async function submit() {
    // The clock went on while the sheet was open
    const choice = resolveSchedule(local, zone, Date.now(), fold);
    const wrong = (row && messageBodyProblem(body, row.format ?? "")) || choice.problem;
    if (wrong) return setError(wrong);
    setBusy(true);
    setError("");
    try {
      await onSubmit({ local, zone, choice }, row ? body : undefined);
      sent();
      const words = lower(whenWords(choice.sendAt ?? "", phone, new Date()));
      if (!row) say({ kind: "done", title: "Message scheduled", detail: `It is sent ${words}.` });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      title={row ? "Change the message" : "Send later"}
      onClose={() => (typed ? setLeaving(true) : onClose())}
      busy={busy}
      error={error || undefined}
      actions={
        <Button
          kind="primary"
          label={row ? "Save" : "Schedule"}
          icon={row ? icons.check : icons.sendLater}
          busy={busy}
          busyLabel="Saving…"
          onPress={() => void submit()}
          testID="schedule-save"
        />
      }
    >
      <View style={styles.form}>
        {row ? (
          <Field label="Message" required multiline value={body} onChangeText={setBody} testID="schedule-text" />
        ) : (
          <Card>
            <Text style={styles.words} numberOfLines={4}>
              {messagePreview(message.body, { format: message.format }, 200) || "Message"}
            </Text>
          </Card>
        )}
        <DateChoice
          label="Day"
          required
          value={day}
          timeZone={zone}
          min={today}
          max={shiftDate(today, 365)}
          onChange={(next) => change(`${next}T${time}`)}
        />
        <TimeField label="Time" required value={time} onChange={(next) => change(`${day}T${next}`)} />
        <SelectField
          label="Time zone"
          icon={icons.internet}
          value={zoneName(zone)}
          onPress={() => setChoosingZone(true)}
        />
      </View>
      {candidates.length > 1 ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Which one of the two">
          <Text style={styles.twice}>The clocks change on this day, so this time comes twice.</Text>
          {candidates.map((one, index) => (
            <RadioRow
              key={one}
              label={index ? "The second time" : "The first time"}
              detail={`On this phone ${whenWords(one, phone, now)}`}
              selected={fold === one}
              onPress={() => {
                setFold(one);
                setError("");
              }}
            />
          ))}
        </View>
      ) : null}
      {error ? null : (
        <View style={styles.form}>
          <Notice
            icon={sendAt ? icons.sendLater : icons.missing}
            text={sendAt ? `Sent ${lower(sendTimeWords(sendAt, zone, now))}. Your phone can be off then.` : (problem ?? "")}
          />
        </View>
      )}

      {/* Inside of the sheet: iOS opens a second window only from the first one */}
      <Sheet open={choosingZone} title="Time zone" onClose={() => setChoosingZone(false)}>
        {zoneChoices(company, phone, row?.timeZone).map((one) => (
          <RadioRow
            key={one}
            label={zoneName(one)}
            detail={one === phone ? "This phone" : one === company ? "Your company" : undefined}
            selected={zoneName(one) === zoneName(zone)}
            onPress={() => {
              setZone(one);
              setError("");
              setChoosingZone(false);
            }}
          />
        ))}
      </Sheet>
      <ConfirmSheet
        open={leaving}
        title="Leave without saving?"
        detail="The message stays as it was before."
        confirmLabel="Leave"
        cancelLabel="Stay"
        onConfirm={onClose}
        onClose={() => setLeaving(false)}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.fields, paddingHorizontal: space.lg, paddingBottom: space.lg },
  words: { ...text.body, color: color.ink },
  twice: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
});
