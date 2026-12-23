// Connect 2.0 T027.01 on mobile: the schedule sheet (date, time and an
// explicit IANA zone, read back as one instant). Kept free of the API client
// so the composer can import it without the network stack.
import { useEffect, useMemo, useState } from "react";
import { Box, Text, TextInput } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import { messageBodyProblem } from "../../shared/communication/richText";
import {
  defaultScheduleLocal,
  describeScheduleTime,
  deviceTimeZone,
  resolveSchedule,
  type ScheduleChoice,
  type ScheduledMessage,
} from "../../shared/communication/scheduling";

export interface ScheduleValue {
  local: string;
  zone: string;
  choice: ScheduleChoice;
}

/** Date, time and IANA zone as text fields, with the instant read back. */
function ScheduleFields({
  initialLocal,
  initialZone,
  onChange,
}: {
  initialLocal?: string;
  initialZone?: string;
  onChange: (value: ScheduleValue) => void;
}) {
  const device = useMemo(() => deviceTimeZone(), []);
  const [zone, setZone] = useState(initialZone || device);
  // The sheet's opening time: the lead checks here are advisory (the server
  // checks again when the request arrives).
  const [opened] = useState(() => Date.now());
  const start = initialLocal || defaultScheduleLocal(opened, zone);
  const [date, setDate] = useState(start.slice(0, 10));
  const [time, setTime] = useState(start.slice(11));
  const [fold, setFold] = useState("");
  const local = `${date}T${time}`;
  const choice = resolveSchedule(local, zone.trim(), opened, fold);
  useEffect(() => {
    onChange({ local, zone: zone.trim(), choice });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local, zone, fold]);
  return (
    <Box>
      <Text accessibilityRole="header" style={ui.subtitle}>Send at</Text>
      <TextInput
        accessibilityLabel="Date (YYYY-MM-DD)"
        placeholder="YYYY-MM-DD"
        value={date}
        onChangeText={(v: string) => {
          setFold("");
          setDate(v.trim());
        }}
        style={ui.input}
      />
      <TextInput
        accessibilityLabel="Time (24-hour HH:MM)"
        placeholder="HH:MM"
        value={time}
        onChangeText={(v: string) => {
          setFold("");
          setTime(v.trim());
        }}
        style={ui.input}
      />
      <TextInput
        accessibilityLabel="Time zone (IANA, for example Asia/Kolkata)"
        autoCapitalize="none"
        autoCorrect={false}
        value={zone}
        onChangeText={(v: string) => {
          setFold("");
          setZone(v);
        }}
        style={ui.input}
      />
      {zone.trim() !== device && (
        <Action quiet title={`Use this device's zone (${device})`} onPress={() => setZone(device)} />
      )}
      {choice.candidates.length > 1 && (
        <Box accessibilityLabel={`This time happens twice in ${zone}. Choose one.`}>
          {choice.candidates.map((candidate) => (
            <Action
              key={candidate}
              quiet
              selected={fold === candidate}
              title={describeScheduleTime(candidate, zone.trim())}
              onPress={() => setFold(candidate)}
            />
          ))}
        </Box>
      )}
      {choice.sendAt ? (
        <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
          Sends {describeScheduleTime(choice.sendAt, zone.trim())}
          {zone.trim() !== device ? ` · your time ${describeScheduleTime(choice.sendAt, device)}` : ""}
        </Text>
      ) : (
        !!choice.problem && (
          <Text accessibilityRole="alert" style={ui.error}>
            {choice.problem}
          </Text>
        )
      )}
    </Box>
  );
}

/** The schedule sheet for the composer's draft (or an edit of a schedule). */
export function ScheduleSheet({
  title = "Schedule message",
  preview,
  row,
  onClose,
  onSubmit,
}: {
  title?: string;
  preview?: string;
  /** Editing an existing schedule: its text is editable too. */
  row?: ScheduledMessage;
  onClose: () => void;
  onSubmit: (value: ScheduleValue, body?: string) => Promise<void>;
}) {
  const [value, setValue] = useState<ScheduleValue | null>(null);
  // The first value comes from the fields themselves, before anything is typed
  const [opened, setOpened] = useState<ScheduleValue | null>(null);
  const [body, setBody] = useState(row?.body ?? "");
  const sent = useUnsavedForm(
    body !== (row?.body ?? "") ||
      value?.local !== opened?.local || value?.zone !== opened?.zone || value?.choice.sendAt !== opened?.choice.sendAt,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Sheet title={title} onClose={onClose} busy={busy}>
      {!!preview && (
        <Box style={ui.quote}>
          <Text numberOfLines={4}>{preview}</Text>
        </Box>
      )}
      {row && (
        <TextInput
          accessibilityLabel="Message text"
          multiline
          maxLength={20000}
          value={body}
          onChangeText={setBody}
          style={ui.input}
        />
      )}
      <ScheduleFields initialLocal={row?.localTime} initialZone={row?.timeZone} onChange={(next) => {
        setValue(next);
        setOpened((first) => first ?? next);
      }} />
      <Text style={ui.subtitle}>
        Scheduling needs a connection now; the server sends it at that time even if this phone is off. It is sent only
        if you can still post here then.
      </Text>
      {!!error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
      <Action
        primary
        busy={busy}
        title={row ? "Save" : "Schedule"}
        disabled={busy || !value?.choice.sendAt}
        onPress={() => {
          if (!value?.choice.sendAt) return;
          if (row) {
            const problem = messageBodyProblem(body, row.format ?? "");
            if (problem) return setError(problem);
          }
          setBusy(true);
          setError("");
          onSubmit(value, row ? body : undefined)
            .then(sent)
            .catch((e: Error) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      />
    </Sheet>
  );
}

