import type { ReactNode, RefObject } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import { Button } from "./Button";
import { icons } from "./icons";
import { Sheet } from "./Sheet";
import { color, keepsSize, size, space, stroke, text } from "./theme";

export type ShareCheckSheetProps = {
  open: boolean;
  title?: string;
  contents: readonly string[]; // what is in the file, line by line: "12 expenses", "Names of 4 people"
  detail?: string;
  shareLabel?: string;
  busy?: boolean;
  busyLabel?: string;
  error?: string;
  onShare: () => void;
  onClose: () => void;
  children?: ReactNode; // more to fill in or to tick before sharing
  returnFocusTo?: RefObject<HostInstance | null>;
};

// The last look before a file leaves the app. After that the share sheet of the phone opens.
export function ShareCheckSheet({
  open,
  title = "Check what you share",
  contents,
  detail = "A copy leaves the app. People you send it to can pass it on.",
  shareLabel = "Share",
  busy = false,
  busyLabel = "Making the file…",
  error,
  onShare,
  onClose,
  children,
  returnFocusTo,
}: ShareCheckSheetProps) {
  const Dot = icons.document;
  const Warning = icons.missing;
  return (
    <Sheet
      open={open}
      title={title}
      onClose={onClose}
      error={error}
      busy={busy}
      returnFocusTo={returnFocusTo}
      actions={
        <>
          {busy ? null : <Button label="Go back" icon={icons.back} onPress={onClose} />}
          <Button
            kind="primary"
            label={shareLabel}
            icon={icons.share}
            busy={busy}
            busyLabel={busyLabel}
            onPress={onShare}
          />
        </>
      }
    >
      <View style={styles.content}>
        <Text style={styles.heading}>In the file</Text>
        {contents.map((line, at) => (
          <View key={`${at} ${line}`} style={styles.line}>
            <Dot size={size.icon} color={color.sub} strokeWidth={stroke.icon} style={keepsSize} />
            <Text style={styles.text}>{line}</Text>
          </View>
        ))}
        {children}
        <View style={styles.line}>
          <Warning size={size.icon} color={color.ink} strokeWidth={stroke.icon} style={keepsSize} />
          <Text style={styles.warning}>{detail}</Text>
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  heading: { ...text.label, color: color.ink },
  line: { flexDirection: "row", alignItems: "flex-start", gap: space.near },
  text: { ...text.longText, color: color.ink, flex: 1 },
  warning: { ...text.rowTitle, color: color.ink, flex: 1 },
});
