// M11-T30.2 (G-KNOW-B03): the steps of a plan. Ticks and the bar show only when the server saves finished steps. The
// person ticks; the mentor only sees it.
import { StyleSheet, Text, View } from "react-native";
import type { DevelopmentPlan } from "../../../../shared/growth/types";
import { useMessage } from "../../ui/Message";
import { ProgressBar } from "../../ui/ProgressBar";
import { SectionTitle } from "../../ui/SectionTitle";
import { StatusWord } from "../../ui/StatusWord";
import { border, color, size, space, text } from "../../ui/theme";
import { Tick } from "../../ui/Tick";
import { usePlanTicks } from "./useDevelopment";

export type PlanStepsProps = {
  plan: DevelopmentPlan;
  canTick: boolean;
  onReadAgain: () => void;
};

export function PlanSteps({ plan, canTick, onReadAgain }: PlanStepsProps) {
  const say = useMessage();
  const { done, tick } = usePlanTicks(plan, () => {
    say({ kind: "failed", title: "Step not saved", detail: "The plan shows what is saved. Check your internet, then try again." });
    onReadAgain();
  });
  const steps = plan.learningActions;
  const finished = done?.filter(Boolean).length ?? 0;
  const count = `${finished} of ${steps.length} ${steps.length === 1 ? "step" : "steps"} done`;
  return (
    <>
      {done ? (
        <View style={styles.progress}>
          <Text style={styles.count}>{count}</Text>
          <ProgressBar thick value={finished} max={steps.length} spokenLabel={plan.title} valueText={count} />
        </View>
      ) : null}
      <SectionTitle title="Steps" />
      {!steps.length ? (
        <Text style={styles.none}>No steps yet.</Text>
      ) : (
        <View style={styles.lined}>
          {steps.map((step, at) =>
            done && canTick ? (
              <Tick key={at} label={step} on={done[at]} onChange={(on) => void tick(at, on)} />
            ) : (
              <View
                key={at}
                accessible
                accessibilityLabel={[`Step ${at + 1}`, step, done?.[at] && "Done"].filter(Boolean).join(", ")}
                style={styles.step}
              >
                <Text style={styles.number}>{at + 1}</Text>
                <Text style={styles.words}>{step}</Text>
                {done?.[at] ? <StatusWord of="done" withIcon /> : null}
              </View>
            ),
          )}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  progress: {
    padding: space.lg,
    gap: space.near,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  count: { ...text.workTitle, color: color.ink },
  lined: { borderTopWidth: border.line, borderTopColor: color.line },
  step: {
    minHeight: size.tickRow,
    paddingHorizontal: space.lg,
    paddingVertical: size.tickRowSpace,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.wide,
  },
  number: { ...text.rowTitleHeavy, color: color.ink, minWidth: size.tickBox, textAlign: "center" },
  words: { ...text.body, color: color.ink, flex: 1, minWidth: 0 },
  none: { ...text.note, color: color.sub, paddingHorizontal: space.lg },
});
