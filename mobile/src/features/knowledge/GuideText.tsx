import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { border, color, radius, size, space, text } from "../../ui/theme";
import type { GuidePart } from "./guideSteps";

export type GuideTextProps = { parts: readonly GuidePart[] };

// The text of a guide in its order: steps as white rows with their number, other text as paragraphs.
export function GuideText({ parts }: GuideTextProps) {
  return parts.map((part, at) =>
    part.kind === "text" ? (
      <Text key={at} selectable style={styles.paragraph}>
        {part.text}
      </Text>
    ) : (
      <StepRow key={at} number={part.number} spoken={part.text} first={parts[at - 1]?.kind !== "step"}>
        {part.text}
      </StepRow>
    ),
  );
}

export type StepRowProps = {
  number: number | string;
  spoken: string; // the words of the step, for the screen reader
  first?: boolean; // the first step has a line above it
  children: ReactNode; // words, also with bold parts
};

/** One step: a white row with its number. */
export function StepRow({ number, spoken, first = false, children }: StepRowProps) {
  return (
    <View accessible accessibilityLabel={`Step ${number}, ${spoken}`} style={[styles.step, first && styles.first]}>
      <View style={styles.circle}>
        <Text style={styles.number}>{number}</Text>
      </View>
      <Text style={styles.words}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  paragraph: { ...text.longText, color: color.ink, paddingVertical: space.wide, paddingHorizontal: space.lg },
  step: {
    paddingVertical: space.wide,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.wide,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  first: { borderTopWidth: border.line, borderTopColor: color.line },
  circle: {
    minWidth: size.messageBadge, // 40 in the design
    minHeight: size.messageBadge,
    paddingHorizontal: space.xs,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.ink,
  },
  number: { ...text.cardTitle, color: color.white },
  words: { ...text.lead, color: color.ink, flex: 1, minWidth: 0 },
});
