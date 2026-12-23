import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { icons } from "../../ui/icons";
import { MonthGrid } from "../../ui/MonthGrid";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { space } from "../../ui/theme";

export type StartDateSheetProps = {
  open: boolean;
  value: string;
  today: string; // of the company
  last: string; // the deadline: the task cannot start after it. "" while there is none
  onChange: (day: string) => void;
  onClose: () => void;
};

export function StartDateSheet({ open, value, today, last, onChange, onClose }: StartDateSheetProps) {
  const [turned, setTurned] = useState(""); // the month after a tap on an arrow
  if (!open && turned) setTurned("");
  const choose = (day: string) => {
    onChange(day);
    onClose();
  };
  return (
    <Sheet open={open} title="Start date" onClose={onClose}>
      <View style={styles.month}>
        <MonthGrid
          month={turned || (value || today).slice(0, 7)}
          onMonth={setTurned}
          value={value}
          today={today}
          min={today}
          max={last || undefined}
          onSelect={choose}
        />
      </View>
      {value ? (
        <View style={styles.clear}>
          <TextButton label="Remove the start date" icon={icons.close} onPress={() => choose("")} />
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  month: { paddingHorizontal: space.near, paddingBottom: space.wide },
  clear: { paddingHorizontal: space.lg, paddingBottom: space.wide, alignItems: "flex-start" },
});
