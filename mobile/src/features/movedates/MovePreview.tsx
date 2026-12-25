// M11-T32.3: step 2 of Move dates. Exactly what changes: old and new date of every task, before anything happens.
import { StyleSheet, Text, View } from "react-native";
import type { ScheduleProposalView } from "../../../../shared/business/types";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Meta } from "../../ui/Meta";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { color, space, text } from "../../ui/theme";
import { companyDate } from "../../workDates";
import { clockWords } from "../projects/planWords";
import { deadlineText, shortDay } from "../tasks/taskDetailWords";

type ProposalRow = ScheduleProposalView["rows"][number];

export type MovePreviewProps = {
  proposal: ScheduleProposalView;
  expired: boolean;
  outdated: readonly ProposalRow[];
  /** Sent, but no answer came. */
  unknown: boolean;
  zone: string;
  now: Date;
};

/** "T-12 deadline overlaps T-15 start; review …": the codes say little, so the names of the tasks stand there. */
export function overlapWords(advisory: string, rows: readonly Pick<ProposalRow, "code" | "title">[]): string {
  const [, before, after] = /^(\S+) deadline overlaps (\S+) start;/.exec(advisory) ?? [];
  if (!before) return advisory;
  const nameOf = (code: string) => rows.find((row) => row.code === code)?.title ?? code;
  return `${nameOf(after)} starts before ${nameOf(before)} ends. Look at the order of these two.`;
}

/** Old and new date, the start only when it moves too, and the first deadline when it was moved before. */
export function moveWords(
  { before, after, original }: Pick<ProposalRow, "before" | "after" | "original">,
  zone: string,
  now: Date,
): string[] {
  const today = companyDate(now, zone);
  const day = (value?: string) => (value ? shortDay(value, today) : "no date");
  const lines = [`From ${deadlineText(before, zone, now) || "no date"} to ${deadlineText(after, zone, now) || "no date"}`];
  if ((before.startDate ?? "") !== (after.startDate ?? ""))
    lines.push(`Start from ${day(before.startDate)} to ${day(after.startDate)}`);
  const first = deadlineText(original, zone, now);
  if (first && first !== deadlineText(before, zone, now)) lines.push(`First deadline ${first}`);
  return lines;
}

export function MovePreview({ proposal, expired, outdated, unknown, zone, now }: MovePreviewProps) {
  const { rows, advisories, expiresAt } = proposal;
  return (
    <View testID="move-preview">
      <View style={styles.top}>
        {unknown ? (
          <Notice kind="red" text="We do not know if the dates were moved. Send again is safe: nothing moves twice." />
        ) : outdated.length ? (
          <Notice
            kind="red"
            text={`Nothing was moved. Changed after this preview: ${outdated.map(({ title }) => title).join(", ")}.`}
          />
        ) : expired ? (
          <Notice kind="red" icon={icons.late} text="This preview is too old, make a new one." />
        ) : (
          <Notice text="Nothing is moved yet. All of these tasks move together, or none of them." />
        )}
        {(advisories ?? []).map((one) => (
          <Notice key={one} icon={icons.missing} text={overlapWords(one, rows)} />
        ))}
      </View>
      <SectionTitle title={rows.length === 1 ? "1 task gets a new date" : `${rows.length} tasks get new dates`} />
      {rows.map((row, index) => {
        const lines = moveWords(row, zone, now);
        const changed = outdated.some(({ taskId }) => taskId === row.taskId);
        return (
          <ListRow
            key={row.taskId}
            first={index === 0}
            title={row.title}
            lead={<IconBox icon={changed ? icons.failed : icons.dateSet} of={changed ? "red" : "grey"} />}
            second={
              <View style={styles.lines}>
                {lines.map((line) => (
                  <Text key={line} style={styles.date}>
                    {line}
                  </Text>
                ))}
                {changed ? (
                  <Meta icon={icons.failed} late>
                    Somebody changed it, not moved
                  </Meta>
                ) : null}
                <Text style={styles.reason}>{row.reason}</Text>
              </View>
            }
            spokenLabel={[row.title, ...lines, changed && "Somebody changed it, not moved", row.reason]
              .filter(Boolean)
              .join(", ")}
            testID="move-change"
          />
        );
      })}
      {expired || unknown ? null : (
        <Text style={styles.until}>{`This preview ends at ${clockWords(Date.parse(expiresAt), zone)}.`}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { padding: space.lg, paddingBottom: 0, gap: space.md },
  lines: { gap: space.xxs, flexShrink: 1 },
  date: { ...text.body, color: color.ink },
  reason: { ...text.note, color: color.sub },
  until: { ...text.note, color: color.sub, padding: space.lg },
});
