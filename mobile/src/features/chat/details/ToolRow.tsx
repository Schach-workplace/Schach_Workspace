import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ListRow, type ListRowProps } from "../../../ui/ListRow";
import type { AppIcon } from "../../../ui/icons";
import { Sheet } from "../../../ui/Sheet";
import { color, size, space, stroke, text } from "../../../ui/theme";

export type ToolRowProps = {
  icon: AppIcon;
  label: string;
  second?: string;
  look?: ListRowProps["look"];
  onPress?: () => void; // goes to another page
  /** Or: the tool in a sheet. It is made only while the sheet is open. The function gets what closes the sheet. */
  children?: ReactNode | ((close: () => void) => ReactNode);
  mayBeEmpty?: boolean; // the tool of today shows nothing when there is nothing
  testID?: string;
};

// M7-T13.5: a row of the chat details that opens a tool. The tools get their new look in later tasks
export function ToolRow({ icon: Icon, label, second, look, onPress, children, mayBeEmpty = false, testID }: ToolRowProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ListRow
        title={label}
        second={second}
        look={look}
        lead={<Icon size={size.icon} color={color.ink} strokeWidth={stroke.icon} />}
        onPress={onPress ?? (() => setOpen(true))}
        testID={testID}
      />
      {children ? (
        <Sheet open={open} title={label} onClose={() => setOpen(false)}>
          <View style={styles.tool}>
            {open ? (typeof children === "function" ? children(() => setOpen(false)) : children) : null}
            {mayBeEmpty ? <Text style={styles.note}>An empty list means that this chat has none yet.</Text> : null}
          </View>
        </Sheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  tool: { paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.lg },
  note: { ...text.note, color: color.sub },
});
