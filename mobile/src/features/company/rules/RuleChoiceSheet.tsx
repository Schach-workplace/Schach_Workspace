// No drawing: follows ChangeStatus
// M11-T06.2: one rule with a few fixed answers: how long a guest link works, how many guests, who can change a part.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { RadioRow } from "../../../ui/RadioRow";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import type { ChatRules, SimpleChange } from "./useChatRules";

export type RuleChoice = { label: string; change: SimpleChange };
export type RuleChoiceSheetProps = {
  open: boolean;
  title: string;
  intro?: string;
  choices: readonly RuleChoice[];
  now: string; // the label of the rule of now
  rules: ChatRules;
  onSaved: () => void;
  onClose: () => void;
};

export function RuleChoiceSheet({ open, title, intro, choices, now, rules, onSaved, onClose }: RuleChoiceSheetProps) {
  const [chosen, setChosen] = useState(now);
  const { busy, stale } = rules;

  async function save() {
    const change = choices.find(({ label }) => label === chosen)?.change;
    if (chosen === now || !change) return onClose();
    if (await rules.save(change)) onSaved();
  }

  return (
    <Sheet
      open={open}
      title={title}
      onClose={onClose}
      busy={busy}
      error={rules.error || undefined}
      actions={
        <Button
          kind="primary"
          label={stale ? "Load again" : "Save"}
          icon={stale ? icons.retry : icons.check}
          busy={busy || (stale && rules.state === "loading")}
          busyLabel={busy ? "Saving…" : "Loading…"}
          testID="rule-save"
          onPress={stale ? rules.reload : () => void save()}
        />
      }
    >
      {intro ? <Text style={styles.intro}>{intro}</Text> : null}
      <View accessibilityRole="radiogroup" accessibilityLabel={title}>
        {choices.map(({ label }) => (
          <RadioRow
            key={label}
            label={label}
            selected={label === chosen}
            onPress={() => {
              if (!busy) setChosen(label);
            }}
          />
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  intro: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
});
