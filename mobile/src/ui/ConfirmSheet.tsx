import type { ReactNode, RefObject } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import { Button } from "./Button";
import { icons, type AppIcon } from "./icons";
import { Sheet } from "./Sheet";
import { color, keepsSize, size, space, stroke, text } from "./theme";

export type ConfirmSheetProps = {
  open: boolean;
  title: string; // "Approve this expense?"
  detail?: string; // what happens then: "Finance can pay it after you approve."
  detailIcon?: AppIcon;
  confirmLabel: string; // the action itself: "Approve ₹12,500.00", never OK
  confirmIcon?: AppIcon;
  cancelLabel?: string;
  danger?: boolean; // red button: delete, reject
  final?: boolean; // adds the line "You cannot undo this."
  busy?: boolean;
  busyLabel?: string; // "Approving…"
  error?: string; // it did not work: the sheet stays open and says why
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode; // above the detail: the amount and the name of the thing
  returnFocusTo?: RefObject<HostInstance | null>;
};

// Asks before something that cannot be undone. Where Undo is possible, use Undo instead.
export function ConfirmSheet({
  open,
  title,
  detail,
  detailIcon: DetailIcon,
  confirmLabel,
  confirmIcon,
  cancelLabel = "Go back",
  danger = false,
  final = false,
  busy = false,
  busyLabel,
  error,
  onConfirm,
  onClose,
  children,
  returnFocusTo,
}: ConfirmSheetProps) {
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
          {busy ? null : <Button label={cancelLabel} icon={icons.back} onPress={onClose} />}
          <Button
            kind={danger ? "danger" : "primary"}
            label={confirmLabel}
            icon={confirmIcon}
            busy={busy}
            busyLabel={busyLabel}
            onPress={onConfirm}
          />
        </>
      }
    >
      <View style={styles.content}>
        {children}
        {detail ? (
          <View style={styles.line}>
            {DetailIcon ? <DetailIcon size={size.icon} color={color.ink} strokeWidth={stroke.icon} style={keepsSize} /> : null}
            <Text style={styles.detail}>{detail}</Text>
          </View>
        ) : null}
        {final ? (
          <View style={styles.line}>
            <Warning size={size.icon} color={color.ink} strokeWidth={stroke.icon} style={keepsSize} />
            <Text style={styles.final}>You cannot undo this.</Text>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  line: { flexDirection: "row", alignItems: "flex-start", gap: space.near },
  detail: { ...text.longText, color: color.ink, flex: 1 },
  final: { ...text.rowTitle, color: color.ink, flex: 1 },
});
