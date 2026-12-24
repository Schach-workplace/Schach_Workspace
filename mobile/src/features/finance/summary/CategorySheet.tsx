// No drawing: follows NewTask (sheets) and NotifySettings (On and Off)
// M5-T08.3 (G-FIN-C22): add or change one category. It stays mounted while it goes down; a new `key` starts a new one.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field, FieldFrame } from "../../../ui/Field";
import { FilterChip } from "../../../ui/FilterChip";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { OnOff } from "../../../ui/OnOff";
import { Sheet } from "../../../ui/Sheet";
import { color, size, space, stroke } from "../../../ui/theme";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { NativeExpenseCategory } from "../../shell/workspaceTypes";
import { coloursFor, isColour } from "./categoryColours";
import {
  categoryDraftOf,
  categoryFields,
  categoryForm,
  categoryProblem,
  useFinanceSave,
  useKeptDraft,
} from "./useBudgets";

export type CategorySheetProps = {
  open: boolean;
  category?: NativeExpenseCategory; // without it: a new one
  onClose: () => void;
  onLoadAgain: () => void; // somebody else changed it
};

/** The colour of a category. It only decorates: the name stands beside it. */
export function ColourDot({ hex }: { hex: string }) {
  return (
    <View aria-hidden>
      <icons.todo size={size.icon} color={color.control} fill={hex} strokeWidth={stroke.icon} />
    </View>
  );
}

export function CategorySheet({ open, category: now, onClose, onLoadAgain }: CategorySheetProps) {
  const { refresh } = useWorkspace();
  const say = useMessage();
  // Read once: the server says when it is old
  const [category] = useState(now);
  const [clean] = useState(() => categoryDraftOf(category));
  const form = categoryForm(category?.id);
  const { draft, changed, update, forget } = useKeptDraft(form, clean, category?.version);
  const { save, busy, lost, locked } = useFinanceSave("expense-categories");
  const [tried, setTried] = useState(false);
  const [refusal, setRefusal] = useState<{ field?: string; text: string } | null>(null);
  const [leaving, setLeaving] = useState(false);

  const problem = categoryProblem(draft);
  const nameError =
    refusal?.field === "name" ? refusal.text : problem && (tried || !problem.missing) ? problem.text : undefined;
  const set = (values: Partial<typeof draft>) => {
    if (locked) return;
    setRefusal(null);
    update(values);
  };

  async function submit() {
    if (problem) {
      setTried(true);
      say({ kind: "missing", title: problem.missing ? "Name is missing" : "Name is too long", detail: problem.text });
      return;
    }
    const answer = await save({ form, draft, record: category, fields: categoryFields(draft, category) });
    if (!answer) return;
    if (answer.kind === "refused") setRefusal(answer);
    if (answer.kind === "changed")
      say({
        kind: "failed",
        title: "Someone changed this category",
        detail: "Load it again. What you changed here is not saved.",
        action: { label: "Load it again", onPress: onLoadAgain },
      });
    if (answer.kind !== "saved") return;
    forget();
    onClose();
    say({ kind: "done", title: "Category saved", detail: draft.name.trim() });
    try {
      await refresh("finance");
    } catch {
      // The list reads itself again later. The category is saved
    }
  }

  return (
    <Sheet
      open={open}
      title={category ? "Change category" : "New category"}
      busy={busy}
      error={
        lost
          ? "We do not know if the category was saved. Try again is safe: the app looks first."
          : refusal && refusal.field !== "name"
            ? refusal.text
            : undefined
      }
      onClose={() => {
        if (changed) setLeaving(true);
        else onClose();
      }}
      actions={
        <Button
          label={lost ? "Try again" : "Save category"}
          kind="primary"
          icon={lost ? icons.retry : icons.check}
          busy={busy}
          busyLabel="Saving…"
          testID="category-save"
          onPress={() => void submit()}
        />
      }
    >
      <View pointerEvents={locked ? "none" : "auto"}>
        <View style={styles.fields}>
          <Field
            label="Name"
            required
            value={draft.name}
            onChangeText={(name) => set({ name })}
            error={nameError}
            testID="category-name"
          />
          <FieldFrame label="Colour" loose>
            <View accessibilityRole="radiogroup" accessibilityLabel="Colour" style={styles.colours}>
              {coloursFor(category?.color).map(({ hex, name }) => (
                <View key={hex} style={styles.colour}>
                  <ColourDot hex={hex} />
                  <FilterChip choice="one" label={name} on={isColour(hex, draft.color)} onPress={() => set({ color: hex })} />
                </View>
              ))}
            </View>
          </FieldFrame>
        </View>
        <OnOff
          label="Needs a receipt"
          detail={draft.receiptRequired ? "A receipt, or a reason why there is none" : "An expense can be sent without one"}
          value={draft.receiptRequired}
          onChange={(receiptRequired) => set({ receiptRequired })}
        />
        <OnOff
          label="Can be used"
          detail={draft.active ? "People can choose it" : "Nobody can choose it. Old expenses keep it"}
          value={draft.active}
          onChange={(active) => set({ active })}
        />
      </View>
      <ConfirmSheet
        open={leaving}
        title="Leave this form?"
        detail="What you changed is not saved yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          forget();
          setLeaving(false);
          onClose();
        }}
        onClose={() => setLeaving(false)}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fields: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.fields, gap: space.fields },
  colours: { flexDirection: "row", flexWrap: "wrap", columnGap: space.lg, rowGap: space.sm },
  colour: { maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: space.snug },
});
