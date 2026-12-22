import { useState, useRef, useLayoutEffect, useCallback } from "react";
import { Platform } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Action, ui } from "./ConnectUI";
import { companyDate, formatWorkDate } from "./workDates";
import { pickerFields, pickerInstant } from "./deadlinePickerModel";
import { copy as copyStyle } from "./copy";

const clock = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric", minute: "2-digit", timeZone: "UTC",
});

export default function DeadlinePicker({
  date,
  time,
  timezone,
  onChange,
  disabled = false,
  pickerDisabled = disabled,
  label = "Company deadline",
  dateLabel = "Due date",
  timeLabel = "Deadline time",
  calendarOnly = false,
  timeOnly = false,
  retainWhilePending = false,
  requireTime = false,
  pickerFirst = false,
  required = false,
}: {
  date: string;
  time: string;
  timezone: string;
  onChange: (v: { date: string; time: string }) => void;
  disabled?: boolean;
  pickerDisabled?: boolean;
  label?: string;
  dateLabel?: string;
  timeLabel?: string;
  calendarOnly?: boolean;
  timeOnly?: boolean;
  retainWhilePending?: boolean;
  requireTime?: boolean;
  pickerFirst?: boolean;
  required?: boolean;
}) {
  const [mode, setMode] = useState<"date" | "time" | null>(null);
  const [error, setError] = useState("");
  const [manual, setManual] = useState(false);
  const [pendingChoice, setPendingChoice] = useState<{
    date: string;
    time: string;
  } | null>(null);
  const current = useRef({
    mode,
    date,
    time,
    timezone,
    onChange,
    retainWhilePending,
  });
  useLayoutEffect(() => {
    current.current = {
      mode,
      date,
      time,
      timezone,
      onChange,
      retainWhilePending,
    };
  });
  // Android ignores callback replacements on an already-open dialog. Stable
  // callbacks read the current authored context without reopening/resetting it.
  const dismiss = useCallback(() => setMode(null), []);
  const select = useCallback((_event: unknown, selected: Date) => {
    const context = current.current;
    try {
      const fields = pickerFields(selected, context.timezone);
      const next = {
        date: context.mode === "date" ? fields.date : context.date,
        time: context.mode === "time" ? fields.time : context.time,
      };
      if (context.retainWhilePending) setPendingChoice(next);
      else context.onChange(next);
      if (Platform.OS === "android") setMode(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  let value = new Date();
  try {
    value = pickerInstant(
      pendingChoice?.date || date || companyDate(value, timezone),
      mode === "time" ? (pendingChoice?.time ?? time) : "12:00",
      timezone,
    );
  } catch {
    /* Explicit text/DST fields below remain available for correction. */
  }
  function open(next: "date" | "time") {
    try {
      pickerFields(value, timezone);
      setError("");
      setPendingChoice(null);
      setMode(next);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const suffix = required ? " · Required" : "";
  const nativeFirst = pickerFirst && Platform.OS !== "web";
  const showFields = !nativeFirst || manual;
  const displayTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
    ? clock.format(new Date(`2000-01-01T${time}:00Z`))
    : time;
  return (
    <Box style={copyStyle.stack}>
      {!!label && <Text style={copyStyle.text}>{label} · {timezone}</Text>}
      {nativeFirst && manual && !timeOnly && <Text style={copyStyle.text}>Date (YYYY-MM-DD)</Text>}
      {showFields && !timeOnly && (
        <TextInput
          placeholderTextColor="#6b7588"
          accessibilityLabel={dateLabel + suffix}
          placeholder="YYYY-MM-DD"
          value={date}
          editable={!disabled}
          onChangeText={(date) => onChange({ date, time })}
          style={ui.input}
        />
      )}
      {nativeFirst && manual && !calendarOnly && <Text style={copyStyle.text}>Time (24-hour)</Text>}
      {showFields && !calendarOnly && (
        <TextInput
          placeholderTextColor="#6b7588"
          accessibilityLabel={timeLabel + suffix}
          placeholder={
            timeLabel === "Commitment time"
              ? "HH:mm"
              : requireTime
              ? "HH:mm · observation time required"
              : "HH:mm · leave empty for all day"
          }
          value={time}
          editable={!disabled}
          maxLength={5}
          onChangeText={(time) => onChange({ date, time })}
          style={ui.input}
        />
      )}
      <Box style={[ui.row, { flexWrap: "wrap" }]}>
        {Platform.OS !== "web" && (
          <>
            {!timeOnly && (
              <Action
                title={
                  nativeFirst
                    ? date ? formatWorkDate(date) : "Choose a date"
                    : dateLabel === "Due date"
                    ? "Choose calendar date"
                    : "Choose " + dateLabel
                }
                accessibilityLabel={nativeFirst ? `Choose ${dateLabel.toLowerCase()}${date ? `, ${formatWorkDate(date)}` : ""}${suffix}` : undefined}
                disabled={pickerDisabled}
                onPress={() => open("date")}
              />
            )}
            {!calendarOnly && (
              <Action
                title={
                  nativeFirst
                    ? displayTime ? `Change time · ${displayTime}` : "Add a time"
                    : timeLabel === "Deadline time"
                    ? "Choose deadline time"
                    : "Choose " + timeLabel
                }
                disabled={pickerDisabled}
                accessibilityLabel={nativeFirst && required ? `${timeLabel}${suffix}, ${displayTime || "Choose a time"}` : undefined}
                onPress={() => open("time")}
              />
            )}
          </>
        )}
        {!calendarOnly && !timeOnly && !requireTime && (!nativeFirst || !!time) && (
          <Action
            title={nativeFirst ? "Make all day" : time ? "Use all-day deadline" : "Use timed deadline"}
            disabled={disabled}
            onPress={() => {
              setMode(null);
              onChange({ date, time: time ? "" : "16:00" });
            }}
          />
        )}
      </Box>
      {mode &&
        (!pickerDisabled || (retainWhilePending && !disabled)) &&
        Platform.OS !== "web" && (
          <DateTimePicker
            value={value}
            mode={mode}
            timeZoneName={timezone}
            onDismiss={dismiss}
            onValueChange={select}
          />
        )}
      {mode && !retainWhilePending && Platform.OS === "ios" && (
        <Action title="Done with picker" onPress={() => setMode(null)} />
      )}
      {retainWhilePending && pendingChoice && (
        <Box style={copyStyle.stack}>
          <Text style={copyStyle.text}>
            Selected {timeOnly ? pendingChoice.time : pendingChoice.date}
          </Text>
          <Action
            title={"Confirm selected " + label}
            disabled={pickerDisabled || disabled}
            onPress={() => {
              if (pickerDisabled || disabled) return;
              onChange(pendingChoice);
              setPendingChoice(null);
              setMode(null);
            }}
          />
          <Action
            title={"Discard selected " + label}
            onPress={() => {
              setPendingChoice(null);
              setMode(null);
            }}
          />
        </Box>
      )}
      {nativeFirst && (
        <Action
          title={manual ? `Hide ${timeOnly ? timeLabel.toLowerCase() : calendarOnly ? dateLabel.toLowerCase() : "manual"} entry`
            : `Enter ${timeOnly ? timeLabel.toLowerCase() : calendarOnly ? dateLabel.toLowerCase() : "date or time"} manually`}
          expanded={manual}
          quiet
          disabled={disabled}
          onPress={() => {
            setMode(null);
            setManual(!manual);
          }}
        />
      )}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
    </Box>
  );
}
