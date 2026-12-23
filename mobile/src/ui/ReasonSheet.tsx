import { useRef, useState, type ReactNode, type RefObject } from "react";
import { StyleSheet, Text, View, type HostInstance, type TextInputInstance } from "react-native";
import { Button } from "./Button";
import { Field } from "./Field";
import { icons, type AppIcon } from "./icons";
import { Sheet } from "./Sheet";
import { color, space, text } from "./theme";

export type ReasonSheetProps = {
  open: boolean;
  title: string; // "Reject this expense?"
  label: string; // "Tell Ananya why"
  detail?: string;
  help?: string;
  minLength?: number;
  maxLength?: number;
  confirmLabel: string; // "Reject expense"
  confirmIcon?: AppIcon;
  cancelLabel?: string;
  danger?: boolean; // false: an orange button, for a reason that stops nothing
  busy?: boolean;
  busyLabel?: string; // "Rejecting…"
  error?: string; // it did not work: the sheet and the words stay
  draft?: string; // words the page kept from before, for example over a trip to the background
  onDraft?: (reason: string) => void; // each change, for a page that keeps the words
  onConfirm: (reason: string) => void;
  onClose: () => void;
  children?: ReactNode; // above the field: the amount and the name of the thing
  returnFocusTo?: RefObject<HostInstance | null>;
};

// Says what to do, or nothing when the reason is long enough. An emoji counts as one character, as on the server.
export function reasonProblem(reason: string, minLength: number): string | undefined {
  const length = [...reason.trim()].length;
  if (length === 0) return minLength > 1 ? `Write a reason of ${minLength} characters or more.` : "Write a reason.";
  if (length < minLength) return `Write ${minLength} characters or more. You have ${length}.`;
  return undefined;
}

// Asks for a required reason. The button is never grey: pressed too early, the field says what is missing.
export function ReasonSheet({
  open,
  title,
  label,
  detail,
  help,
  minLength = 1,
  maxLength,
  confirmLabel,
  confirmIcon,
  cancelLabel = "Go back",
  danger = true,
  busy = false,
  busyLabel,
  error,
  draft = "",
  onDraft,
  onConfirm,
  onClose,
  children,
  returnFocusTo,
}: ReasonSheetProps) {
  const [reason, setReason] = useState(draft);
  const [tried, setTried] = useState(false);
  const field = useRef<TextInputInstance>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    // The next thing starts empty, or with the words the page kept. A failure keeps the sheet open, so there the words stay
    if (open) {
      setReason(draft);
      setTried(false);
    }
  }
  const problem = reasonProblem(reason, Math.max(minLength, 1));
  const confirm = () => {
    if (problem) {
      setTried(true);
      field.current?.focus();
    } else onConfirm(reason.trim());
  };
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
            onPress={confirm}
          />
        </>
      }
    >
      <View style={styles.content}>
        {children}
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
        <Field
          ref={field}
          label={label}
          required
          multiline
          help={help}
          error={tried ? problem : undefined}
          value={reason}
          onChangeText={(words) => {
            setReason(words);
            onDraft?.(words);
          }}
          maxLength={maxLength}
          editable={!busy}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  detail: { ...text.longText, color: color.ink },
});
