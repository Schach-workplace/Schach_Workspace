// M6-T01.3: the numbers at the top of a goal: the value, how far it is from the target, and the way as a picture.
// Lower is better: a line with a knob and a sentence. Higher is better: the thick bar.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { MeasuredGoal } from "../../../../shared/goals/types";
import { icons } from "../../ui/icons";
import { ProgressBar } from "../../ui/ProgressBar";
import { border, color, font, radius, size, space, stroke, text } from "../../ui/theme";
import {
  gapText,
  hasResult,
  lowerIsBetter,
  noResultText,
  noWayText,
  numberText,
  percentOfWay,
  percentText,
  valueText,
  waySentence,
} from "./goalMath";

/** measureName: "Rework now", only when somebody wrote one (G-KPI-B01). */
export type GoalLineProps = { goal: MeasuredGoal & { measureName?: string } };

export function GoalLine({ goal }: GoalLineProps) {
  const percent = percentOfWay(goal);
  if (!hasResult(goal))
    return (
      <View testID="goal-no-result" style={styles.group}>
        <Text style={styles.none}>{noResultText}</Text>
        <Ends goal={goal} />
      </View>
    );
  const lower = lowerIsBetter(goal);
  const percentUnit = goal.unit.trim() === "%";
  const name = goal.measureName?.trim() ?? "";
  const gap = gapText(goal);
  // As in the design: above the gap when lower is better, under the percent when higher is better
  const nameFirst = percent === null || lower;
  const nowWords = name || (percentUnit ? "Now" : `${goal.unit.trim()} now`.trim());
  return (
    <View>
      <View
        accessible
        accessibilityLabel={`${name ? `${name},` : "Now"} ${valueText(goal.current, goal.unit)}, ${gap}`}
        style={styles.now}
      >
        {/* A long unit does not fit beside the big number. The words at the right say it */}
        <Text style={styles.number}>{percentUnit ? valueText(goal.current, goal.unit) : numberText(goal.current)}</Text>
        <View style={styles.beside}>
          <Text style={[styles.words, styles.strong]}>
            {percent === null || nameFirst ? nowWords : `${percentText(percent)} of the way`}
          </Text>
          <Text style={styles.words}>{nameFirst || gap === "Target reached" ? gap : name || gap}</Text>
        </View>
      </View>
      {percent === null ? (
        <View style={styles.group}>
          <Text style={styles.words}>{noWayText}</Text>
          <Ends goal={goal} />
        </View>
      ) : lower ? (
        <>
          <Way goal={goal} percent={percent} />
          <View style={styles.sentence}>
            {/* icons.ts has no arrow for a number that rises */}
            {goal.current <= goal.baseline ? (
              <icons.trendDown size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
            ) : null}
            <Text style={[styles.words, styles.rest]}>
              <Text style={styles.strong}>{`${percentText(percent)} of the way.`}</Text>
              {` ${waySentence(goal)}`}
            </Text>
          </View>
        </>
      ) : (
        <View style={styles.bar}>
          <ProgressBar value={percent} max={100} thick spokenLabel="The way to the target" valueText={percentText(percent)} />
          <Ends goal={goal} />
        </View>
      )}
    </View>
  );
}

function Ends({ goal }: GoalLineProps) {
  return (
    <View style={styles.ends}>
      <Text style={styles.end}>
        {"Started at "}
        <Text style={styles.endValue}>{valueText(goal.baseline, goal.unit)}</Text>
      </Text>
      <Text style={styles.end}>
        {"Target "}
        <Text style={styles.endValue}>{valueText(goal.target, goal.unit)}</Text>
      </Text>
    </View>
  );
}

// The knob stands where the result is. Its label stands over it, but never outside of the line.
function Way({ goal, percent }: GoalLineProps & { percent: number }) {
  const [line, setLine] = useState(0);
  const [label, setLabel] = useState(0);
  const start = valueText(goal.baseline, goal.unit);
  const now = valueText(goal.current, goal.unit);
  const target = valueText(goal.target, goal.unit);
  const middle = (line * percent) / 100;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Started at ${start}, now ${now}, target ${target}`}
      onLayout={(event) => setLine(event.nativeEvent.layout.width)}
      style={styles.way}
    >
      <View style={styles.over}>
        <Text
          onLayout={(event) => setLabel(event.nativeEvent.layout.width)}
          style={[styles.overText, { marginLeft: Math.max(0, Math.min(line - label, middle - label / 2)) }]}
        >
          {`Now ${now}`}
        </Text>
      </View>
      <View style={styles.track}>
        <View style={styles.rail}>
          <View style={[styles.fill, { width: `${percent}%` }]} />
        </View>
        <View style={styles.target}>
          <icons.goals size={TARGET} color={color.ink} strokeWidth={stroke.icon} />
        </View>
        <View style={[styles.knob, { left: `${percent}%` }]}>
          <View style={styles.knobInside} />
        </View>
      </View>
      <View style={styles.under}>
        <View style={styles.half}>
          <Text style={styles.end}>Started at</Text>
          <Text style={styles.endValue}>{start}</Text>
        </View>
        <View style={[styles.half, styles.right]}>
          <Text style={[styles.end, styles.alignRight]}>Target</Text>
          <Text style={[styles.endValue, styles.alignRight]}>{target}</Text>
        </View>
      </View>
    </View>
  );
}

// From KPIDetail.html. No other part of the app has them
const KNOB = 36;
const KNOB_EDGE = 5; // white
const TARGET = 28;

const styles = StyleSheet.create({
  group: { gap: space.md },
  none: { ...text.sheetTitle, color: color.ink },
  now: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", columnGap: space.wide, rowGap: space.xs },
  // The design sets this line 8 lower than the number is high. The theme has it whole, so the space is less
  number: { ...text.goalNumber, color: color.ink, marginVertical: -space.xs },
  beside: { flexGrow: 1, flexShrink: 1, flexBasis: 120 }, // large text goes under the number
  words: { ...text.longText, lineHeight: text.rowTitle.lineHeight, color: color.ink },
  strong: { fontFamily: font.bold },
  rest: { flex: 1 },
  sentence: { marginTop: space.sm, flexDirection: "row", gap: space.near },
  bar: { marginTop: space.block, gap: space.near },
  ends: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: space.md },
  end: { ...text.note, lineHeight: text.meta.lineHeight, color: color.sub },
  endValue: { fontFamily: font.bold, fontSize: text.note.fontSize, lineHeight: text.meta.lineHeight, color: color.ink },
  way: { marginTop: space.block - space.xxs, marginHorizontal: space.sm },
  over: { minHeight: KNOB - 3, alignItems: "flex-start" }, // the middle of the knob is 51 under the top, as in the design
  overText: { ...text.rowTitleHeavy, color: color.ink },
  track: { height: KNOB, justifyContent: "center" },
  rail: { height: size.progress, borderRadius: radius.progress, backgroundColor: color.soft, overflow: "hidden" },
  fill: { height: "100%", borderRadius: radius.progress, backgroundColor: color.ink },
  target: {
    position: "absolute",
    right: -space.snug,
    borderRadius: radius.pill,
    backgroundColor: color.card,
  },
  knob: {
    position: "absolute",
    top: -border.control,
    width: KNOB + 2 * border.control,
    height: KNOB + 2 * border.control,
    marginLeft: -KNOB / 2 - border.control,
    padding: border.control,
    borderRadius: radius.pill,
    backgroundColor: color.ink,
  },
  knobInside: { flex: 1, borderRadius: radius.pill, borderWidth: KNOB_EDGE, borderColor: color.card, backgroundColor: color.ink },
  under: { marginTop: space.xs + 1,flexDirection: "row", justifyContent: "space-between", gap: space.md },
  half: { flex: 1 },
  right: { alignItems: "flex-end" },
  alignRight: { textAlign: "right" },
});
