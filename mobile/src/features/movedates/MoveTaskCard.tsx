// M11-T32.3: one chosen task on the page Move dates: the date of now, the new dates and the reason.
import { StyleSheet, Text, View } from "react-native";
import { Card } from "../../ui/Card";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Meta } from "../../ui/Meta";
import { TextButton } from "../../ui/TextButton";
import { color, space, text, tone } from "../../ui/theme";
import { DeadlineFields } from "../milestones/DeadlineFields";
import { deadlineText } from "../tasks/taskDetailWords";
import { REASON_MOST, type MoveRow, type TaskEdit } from "./moveRules";

export type MoveTaskCardProps = {
  row: MoveRow;
  zone: string; // of the company
  now: Date;
  /** The person tried to go on: now also say what is missing. */
  tried: boolean;
  onEdit: (patch: TaskEdit) => void;
  onReasonForAll?: () => void;
};

export function MoveTaskCard({ row, zone, now, tried, onEdit, onReasonForAll }: MoveTaskCardProps) {
  const { task, byHand, mayStart, startDate, deadline, read, reason, problems } = row;
  const before = deadlineText(task, zone, now);
  const after = read.deadline ? deadlineText(read.deadline, zone, now) : "";
  return (
    <Card>
      <View style={styles.card} testID="move-card">
        <View style={styles.top}>
          <Text style={styles.title}>{task.title}</Text>
          <Meta icon={icons.date}>{before ? `Now ${before}` : "No date yet"}</Meta>
          {!byHand && after ? <Meta icon={icons.dateSet}>{`New ${after}`}</Meta> : null}
        </View>
        {byHand ? (
          <>
            {mayStart ? (
              <DateChoice
                label="Start"
                value={startDate}
                timeZone={zone}
                sheetTitle="Pick the start"
                onChange={(next) => onEdit({ startDate: next })}
                error={tried ? problems.start : undefined}
              />
            ) : null}
            <DeadlineFields
              label="Deadline"
              required
              value={deadline}
              read={read}
              companyZone={zone}
              tried={tried}
              onChange={(patch) => onEdit({ deadline: { ...deadline, ...patch } })}
            />
          </>
        ) : null}
        {tried && problems.start && !(byHand && mayStart) ? <Text style={styles.wrong}>{problems.start}</Text> : null}
        <Field
          label="Reason"
          accessibilityLabel={`Reason for ${task.title}`}
          required
          multiline
          maxLength={REASON_MOST}
          value={reason}
          onChangeText={(words) => onEdit({ reason: words })}
          error={tried ? problems.reason : undefined}
        />
        {onReasonForAll && reason.trim() ? (
          <TextButton small label="Use this reason for all" style={styles.link} onPress={onReasonForAll} />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  link: { alignSelf: "flex-start" },
  card: { gap: space.lg },
  top: { gap: space.xs },
  title: { ...text.rowTitle, color: color.ink },
  wrong: { ...text.note, color: tone.red[0] },
});
