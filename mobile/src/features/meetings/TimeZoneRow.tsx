// The time zone of a meeting (G-MEET-C08): closed, and filled with the zone of the phone.
import { useMemo, useState } from "react";
import { icons } from "../../ui/icons";
import { SelectField } from "../../ui/SelectField";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { zoneChoices, zoneName } from "../tasks/timeZones";

export type TimeZoneRowProps = {
  value: string; // "Asia/Kolkata"
  companyZone: string; // the first one in the list
  onChange: (zone: string) => void;
};

export function TimeZoneRow({ value, companyZone, onChange }: TimeZoneRowProps) {
  const [open, setOpen] = useState(false);
  const choices = useMemo(() => (open ? zoneChoices(companyZone, value) : []), [open, companyZone, value]);
  return (
    <>
      <SelectField label="Time zone" icon={icons.internet} value={zoneName(value)} onPress={() => setOpen(true)} />
      <TaskChoiceSheet
        open={open}
        title="Time zone"
        search="Find a city"
        choices={choices}
        value={[value]}
        onChange={([zone]) => onChange(zone)}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
