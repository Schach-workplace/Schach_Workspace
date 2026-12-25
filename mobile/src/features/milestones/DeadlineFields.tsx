// M11-T21.4, M11-T32.3: date, and if somebody wants it a time with its time zone. As in New task.
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Card } from "../../ui/Card";
import { DateChoice } from "../../ui/DateChoice";
import { FieldFrame } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { OnOff } from "../../ui/OnOff";
import { RadioRow } from "../../ui/RadioRow";
import { SelectField } from "../../ui/SelectField";
import { TimeField, timeLabel } from "../../ui/TimeField";
import { space } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { twiceLabel, zoneChoices, zoneName } from "../tasks/timeZones";
import type { DeadlineRead, DeadlineValue } from "./deadline";

export type DeadlineFieldsProps = {
  label: string; // "End date"
  required?: boolean;
  value: DeadlineValue;
  read: DeadlineRead; // readDeadline(value)
  onChange: (patch: Partial<DeadlineValue>) => void;
  companyZone: string;
  /** The person tried to go on: now also say what is missing. */
  tried: boolean;
};

const TWICE = "This time happens twice. Which one?";

export function DeadlineFields({ label, required, value, read, onChange, companyZone, tried }: DeadlineFieldsProps) {
  const { large } = useTextSize();
  const [zones, setZones] = useState(false);
  const { dueDate, timed, time, zone, instant } = value;
  const allZones = useMemo(() => (zones ? zoneChoices(companyZone, zone) : []), [zones, companyZone, zone]);
  const errorAt = (place: "date" | "time" | "instant") =>
    tried && read.problem?.place === place ? read.problem.text : undefined;
  return (
    <View style={styles.fields}>
      <DateChoice
        label={label}
        required={required}
        value={dueDate}
        onChange={(day) => onChange({ dueDate: day, instant: "" })}
        timeZone={companyZone}
        valueNote={timed ? time && timeLabel(time) : "end of the day"}
        sheetTitle={`Pick the ${label.toLowerCase()}`}
        error={errorAt("date")}
      />
      <Card flush>
        <OnOff
          inCard
          label="Set a time"
          icon={icons.time}
          value={timed}
          onChange={(on) => onChange({ timed: on, time: on ? time || "16:00" : time, instant: "" })}
        />
      </Card>
      {timed ? (
        <View style={[styles.time, large && styles.stacked]}>
          <View style={large ? undefined : styles.clock}>
            <TimeField
              label="Finish by"
              value={time}
              start="16:00"
              error={errorAt("time")}
              onChange={(next) => onChange({ time: next, instant: "" })}
            />
          </View>
          <View style={large ? undefined : styles.zone}>
            <SelectField label="Time zone" icon={icons.internet} value={zoneName(zone)} onPress={() => setZones(true)} />
          </View>
        </View>
      ) : null}
      {timed && read.choices.length ? (
        <FieldFrame label={TWICE} required error={errorAt("instant")}>
          <Card flush>
            <View accessibilityRole="radiogroup" accessibilityLabel={TWICE}>
              {read.choices.map((one, index) => (
                <RadioRow
                  key={one}
                  label={index === 0 ? "The first one" : "The second one"}
                  detail={twiceLabel(one, zone)}
                  selected={instant === one}
                  onPress={() => onChange({ instant: one })}
                />
              ))}
            </View>
          </Card>
        </FieldFrame>
      ) : null}
      <TaskChoiceSheet
        open={zones}
        title="Time zone"
        search="Find a city"
        choices={allZones}
        value={[zone]}
        onChange={([id]) => onChange({ zone: id, instant: "" })}
        onClose={() => setZones(false)}
      />
    </View>
  );
}

const TIME_WIDTH = 152; // of "Finish by" in New task; the time zone takes the rest

const styles = StyleSheet.create({
  fields: { gap: space.md },
  time: { flexDirection: "row", gap: space.near, alignItems: "flex-start" },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  clock: { width: TIME_WIDTH },
  zone: { flex: 1, minWidth: 0 },
});
