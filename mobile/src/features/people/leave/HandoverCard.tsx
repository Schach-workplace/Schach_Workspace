// No drawing: follows NewTask
// M11-T17.2: one open point of a person who leaves, and who takes it over.
import { StyleSheet, Text, View } from "react-native";
import type { DepartureItem, DepartureReplacement } from "../../../people";
import { Card } from "../../../ui/Card";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { PersonPicker } from "../../../ui/PersonPicker";
import { RadioRow } from "../../../ui/RadioRow";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { roleWords } from "../access/accessWords";
import { kindOf } from "./leaveWords";

export type HandoverCardProps = {
  item: DepartureItem;
  choice: DepartureReplacement | undefined;
  missing: boolean; // Check was pressed without a choice
  editable: boolean;
  onChoose: (newUserId: string) => void; // empty: nobody
  onRoute: (action: DepartureReplacement["action"]) => void;
};

export function HandoverCard({ item, choice, missing, editable, onChoose, onRoute }: HandoverCardProps) {
  const { words, icon } = kindOf(item);
  const { candidates, title } = item;
  const nobody = !!choice && !choice.newUserId;
  return (
    <Card strong testID="handover-card">
      <View style={styles.head}>
        <IconBox icon={icon} />
        <View style={styles.words}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.kind}>{words}</Text>
        </View>
      </View>
      {candidates.length ? (
        <PersonPicker
          label={item.kind === "reporting_manager" ? "New manager" : "New person"}
          required
          people={candidates.map(({ id, name, role }) => ({ id, name, detail: roleWords(role) }))}
          value={choice?.newUserId ? [choice.newUserId] : []}
          // Only after it was chosen: without a choice the field must look empty
          none={nobody ? "No manager" : undefined}
          onChange={([id]) => {
            if (editable && id) onChoose(id);
          }}
          error={missing && !choice ? "Choose who takes this over." : undefined}
        />
      ) : nobody ? (
        <Text style={styles.kind}>No manager from now on.</Text>
      ) : (
        <Text style={styles.kind}>Nobody can take this over now. Solve it first, then check again.</Text>
      )}
      {item.allowsNoManager && !nobody ? (
        <TextButton
          label="No manager for now"
          spokenLabel={`No manager for ${title} for now`}
          icon={icons.rejectPerson}
          testID="handover-nobody"
          onPress={() => {
            if (editable) onChoose("");
          }}
        />
      ) : null}
      {item.kind === "expense_review_route" && choice?.newUserId ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={`How to hand over ${title}`}>
          <RadioRow
            label="Send it to this person"
            selected={choice.action === "transfer"}
            onPress={() => editable && onRoute("transfer")}
          />
          <RadioRow
            label="This person has it already"
            detail="The person can approve it now and keeps it"
            selected={choice.action === "retain_current_reviewer"}
            onPress={() => editable && onRoute("retain_current_reviewer")}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  words: { flex: 1, minWidth: 0, gap: space.xxs },
  title: { ...text.rowTitle, color: color.ink },
  kind: { ...text.meta, color: color.sub },
});
