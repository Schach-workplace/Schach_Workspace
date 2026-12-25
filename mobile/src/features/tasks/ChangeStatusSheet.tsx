// M4-T05.4: To do, In progress, Blocked with its reason, Backlog and Cancelled. Finishing a task has its own button
// on the page. What the person wrote stays in the memory of the app until it is saved.
import { useRef, useState, type RefObject } from "react";
import { StyleSheet, Text, View, type HostInstance, type TextInputInstance } from "react-native";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Sheet } from "../../ui/Sheet";
import { StatusBox } from "../../ui/StatusBox";
import { border, color, radius, size, space, stroke, text } from "../../ui/theme";
import { keptForms } from "../shell/keepForm";
import { statusLookOf, statusWordOf } from "./taskDetailWords";
import { CHOOSABLE, type ChoosableStatus } from "./taskRights";

export interface StatusDraft {
  status: string;
  reason: string;
}
export const statusForm = (company: string, taskId: string) => `task/status:${company}:${taskId}`;
export const BLOCKER_LIMIT = 4000;

export type ChangeStatusSheetProps = {
  open: boolean;
  form: string; // statusForm(company, task)
  status: string; // of the task now
  reason?: string; // of the task now, when it is blocked
  finishWith: string; // the word of the orange button on the page: "Submit for review"
  busy?: boolean;
  onSave: (draft: { status: ChoosableStatus; reason: string }) => void;
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
};

const DETAIL: Partial<Record<ChoosableStatus, string>> = {
  backlog: "For later",
  cancelled: "Not needed any more",
};
const isChoosable = (status: string): status is ChoosableStatus =>
  (CHOOSABLE as readonly string[]).includes(status);

export function ChangeStatusSheet({
  open,
  form,
  status,
  reason = "",
  finishWith,
  busy = false,
  onSave,
  onClose,
  returnFocusTo,
}: ChangeStatusSheetProps) {
  const start = () => keptForms.read<StatusDraft>(form) ?? { status, reason };
  const [draft, setDraft] = useState<StatusDraft>(start);
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const field = useRef<TextInputInstance>(null);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDraft(start());
      setTried(false);
      setAsking(false);
    }
  }

  function change(next: StatusDraft) {
    setDraft(next);
    keptForms.keep(form, next);
  }
  const chosen = isChoosable(draft.status) ? draft.status : null;
  const words = draft.reason.trim();
  const missing = !words
    ? "Write what is blocking it."
    : new TextEncoder().encode(words).length > BLOCKER_LIMIT
      ? "Make the text shorter."
      : undefined;

  function save() {
    if (!chosen) return;
    if (chosen === "blocked" && missing) {
      setTried(true);
      field.current?.focus();
      return;
    }
    if (chosen === status && (chosen !== "blocked" || words === reason.trim())) {
      keptForms.drop(form);
      onClose();
      return;
    }
    if (chosen === "cancelled" && !asking) {
      setAsking(true);
      return;
    }
    onSave({ status: chosen, reason: words });
  }

  if (asking)
    return (
      <Sheet
        open={open}
        title="Cancel this task?"
        busy={busy}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
        actions={
          <>
            {busy ? null : <Button label="Go back" icon={icons.back} onPress={() => setAsking(false)} />}
            <Button kind="danger" label="Cancel task" icon={icons.close} busy={busy} busyLabel="Saving…" onPress={save} />
          </>
        }
      >
        <Text style={styles.question}>
          The task stays under Finished with the word Cancelled. You can open it again later.
        </Text>
      </Sheet>
    );

  return (
    <Sheet
      open={open}
      title="Change status"
      busy={busy}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
      actions={
        chosen ? (
          <Button
            kind="primary"
            label={`Save as ${statusWordOf(chosen)}`}
            icon={icons.check}
            busy={busy}
            busyLabel="Saving…"
            onPress={save}
          />
        ) : undefined
      }
    >
      {CHOOSABLE.map((one, at) => (
        <View key={one}>
          <ListRow
            title={statusWordOf(one)}
            second={DETAIL[one]}
            lead={<StatusBox of={statusLookOf(one)} />}
            trail={<Mark on={one === chosen} />}
            spokenLabel={[statusWordOf(one), DETAIL[one], one === chosen && "chosen"].filter(Boolean).join(", ")}
            first={at === 0}
            chosen={one === chosen}
            testID={`status-${one}`}
            onPress={() => change({ ...draft, status: one })}
          />
          {one === "blocked" && chosen === "blocked" ? (
            <View style={styles.reason}>
              <Field
                ref={field}
                label="What is blocking it?"
                required
                multiline
                value={draft.reason}
                error={tried ? missing : undefined}
                maxLength={BLOCKER_LIMIT}
                editable={!busy}
                testID="status-reason"
                onChangeText={(next) => change({ status: "blocked", reason: next })}
              />
            </View>
          ) : null}
        </View>
      ))}
      <View style={styles.note}>
        <icons.info size={size.buttonIcon} color={color.sub} strokeWidth={stroke.icon} />
        <Text style={styles.noteText}>{`To finish a task, use ${finishWith}.`}</Text>
      </View>
    </Sheet>
  );
}

// The circle of a choice. This sheet has a dot in it, the other lists have a tick (RadioRow)
function Mark({ on }: { on: boolean }) {
  return (
    <View aria-hidden style={[styles.mark, on && styles.marked]}>
      {on ? <View style={styles.dot} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // One grey area with the row above: it covers the line of that row
  reason: {
    marginTop: -border.line,
    paddingTop: space.wide,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    backgroundColor: color.soft,
  },
  note: {
    paddingTop: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    flexDirection: "row",
    gap: space.sm,
  },
  noteText: { ...text.note, color: color.sub, flex: 1 },
  question: { ...text.longText, color: color.ink, paddingHorizontal: space.lg, paddingBottom: space.xl },
  mark: {
    marginRight: space.xs, // 16 from the edge, the row itself has 12
    width: size.radio,
    height: size.radio,
    borderRadius: radius.pill,
    borderWidth: border.line,
    borderColor: color.control,
    backgroundColor: color.card,
    alignItems: "center",
    justifyContent: "center",
  },
  marked: { borderWidth: border.control, borderColor: color.ink },
  dot: { width: size.radioDot, height: size.radioDot, borderRadius: radius.pill, backgroundColor: color.ink },
});
