import { StyleSheet, Text } from "react-native";
import type { KnowledgeArticle } from "../../../../shared/knowledge/types";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { statusLook } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { color, text } from "../../ui/theme";
import { firstLine, guideParts, stepsOf, stepWords } from "./guideSteps";
import { longDayOf } from "./guideWords";

export type GuideRowProps = {
  guide: KnowledgeArticle;
  zone: string;
  today: string;
  first: boolean;
  onOpen: (id: string) => void;
};

// "6 steps, updated 12 December". A guide without steps shows its first line and the date (G-KNOW-B01, G-KNOW-D03).
export function GuideRow({ guide, zone, today, first, onOpen }: GuideRowProps) {
  const steps = stepsOf(guideParts(guide.body)).length;
  const day = longDayOf(guide.updatedAt, zone, today);
  const date = steps
    ? [stepWords(steps), day && `updated ${day}`].filter(Boolean).join(", ")
    : day && `Updated ${day}`;
  const about = steps ? "" : firstLine(guide.body);
  // Only the writer and the reviewer get these from the server
  const state =
    guide.state !== "published" ? guide.state : guide.reviewDueDate && guide.reviewDueDate < today ? "expired" : null;
  return (
    <ListRow
      title={guide.title}
      lead={<IconBox icon={icons.knowledge} />}
      second={
        <>
          {state ? <StatusWord of={state} withIcon /> : null}
          {about ? (
            <Text numberOfLines={1} style={styles.second}>
              {about}
            </Text>
          ) : null}
          {date ? <Text style={styles.second}>{date}</Text> : null}
        </>
      }
      first={first}
      spokenLabel={[guide.title, state && statusLook[state].label, about, date].filter(Boolean).join(", ")}
      testID="guide-row"
      onPress={() => onOpen(guide.id)}
    />
  );
}

const styles = StyleSheet.create({
  second: { ...text.meta, color: color.sub, flexShrink: 1 },
});
