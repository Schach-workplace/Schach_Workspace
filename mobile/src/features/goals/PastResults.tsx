// M6-T01.3 and M6-T03.4: the results of a goal, the newest first. A tap opens the facts of one result, its proof and
// Correct. A corrected result stays in the list.
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { GoalEvidenceView, MeasuredGoal } from "../../../../shared/goals/types";
import { FactRow } from "../../ui/FactRow";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useAutoMore } from "../../ui/loadMore";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { border, color, size, space, stroke, text } from "../../ui/theme";
import { Timeline, type TimelineItem } from "../../ui/Timeline";
import { deadlineText } from "../tasks/taskDetailWords";
import { numberText, valueText, wayText } from "./goalMath";
import { resultsOf, type GoalPage, type GoalResult } from "./useGoal";

const STEP = 20; // so many results are drawn at once

/** "22 Dec, 4:05 pm" on the clock of the company */
export const momentText = (instant: string, zone: string, now: Date) =>
  deadlineText({ deadlineMode: "timed", dueAt: instant }, zone, now);

/** What changed since the result before. */
export function changeText(result: GoalResult): string {
  const { before } = result;
  if (result.corrected) return "Corrected. A newer entry replaced it.";
  if (!before) return "The first result";
  if (before.unit !== result.unit || before.baseline !== result.baseline || before.target !== result.target)
    return "The goal was measured in another way before";
  const way = Number((result.value - before.value).toPrecision(12));
  const from = valueText(before.value, before.unit);
  return way === 0 ? `The same as before, ${from}` : `${way > 0 ? "Up" : "Down"} ${wayText(way, result.unit)} from ${from}`;
}

const PROOF: Record<NonNullable<GoalEvidenceView["kind"]>, { icon: typeof icons.tasks; label: string }> = {
  task: { icon: icons.tasks, label: "Task" },
  task_comment: { icon: icons.message, label: "Comment" },
  message: { icon: icons.chat, label: "Message" },
  report_snapshot: { icon: icons.reports, label: "Report" },
};

/** The page of a proof. A comment opens its task, a message opens its chat. */
function pageOfProof({ kind, sourceId, parentId }: GoalEvidenceView) {
  if (kind === "task" && sourceId) return { pathname: "/task/[id]", id: sourceId } as const;
  if (kind === "task_comment" && parentId) return { pathname: "/task/[id]", id: parentId } as const;
  if (kind === "message" && parentId) return { pathname: "/chat/[id]", id: parentId } as const;
  if (kind === "report_snapshot" && sourceId) return { pathname: "/report/[id]", id: sourceId } as const;
  return null;
}

export type PastResultsProps = {
  goal: MeasuredGoal;
  page: Pick<GoalPage, "measurements" | "historyLoading" | "historyFailed" | "historyGone" | "reload">;
  company: string;
  zone: string;
  now: Date;
  /** Missing: this person may not correct a result. */
  onCorrect?: (result: GoalResult) => void;
};

export function PastResults({ goal, page, company, zone, now, onCorrect }: PastResultsProps) {
  const results = useMemo(() => resultsOf(page.measurements ?? []), [page.measurements]);
  const [shown, setShown] = useState(STEP);
  const [opened, setOpened] = useState<string | null>(null);
  // The last one stays while its sheet goes down
  const [last, setLast] = useState<GoalResult | null>(null);
  const found = results.find((one) => one.id === opened) ?? null;
  if (found && found !== last) setLast(found);
  const result = found ?? last;

  const items: TimelineItem[] = results.slice(0, shown).map((one) => ({
    id: one.id,
    title: valueText(one.value, one.unit),
    person: one.actorName,
    time: momentText(one.effectiveAt, zone, now),
    detail: one.corrected ? `Corrected. ${one.reason}` : one.reason,
    icon: one.corrected ? icons.undo : icons.history,
    onPress: () => setOpened(one.id),
  }));
  const more = results.length > shown;
  const showOlder = () => setShown((count) => count + STEP);
  useAutoMore({ more: !!page.measurements && more, busy: false, failed: false, load: showOlder });
  const old = goal.legacyObservedCurrent ?? (goal.currentMeasurementId || goal.measurementCoverageFrom ? null : goal.current);
  if (page.measurements && !more && old !== null)
    items.push({
      id: "before-results",
      title: valueText(old, goal.legacyObservedUnit || goal.unit),
      detail: "From before we kept results.",
    });

  function openProof(proof: GoalEvidenceView) {
    const target = pageOfProof(proof);
    if (!target) return;
    setOpened(null);
    router.push({ pathname: target.pathname, params: { id: target.id, company } });
  }

  return (
    <View testID="goal-results">
      <SectionTitle title="Past results" />
      {page.historyFailed ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text="The past results did not load."
            action={{ label: "Try again", spokenLabel: "Try again, past results", onPress: page.reload }}
          />
        </View>
      ) : null}
      {page.measurements ? (
        items.length ? (
          <View style={styles.lined}>
            <Timeline items={items} />
            {more ? (
              <View style={styles.more}>
                <TextButton
                  label="Show older results"
                  icon={icons.expand}
                  testID="goal-older-results"
                  onPress={showOlder}
                />
              </View>
            ) : null}
          </View>
        ) : (
          <View style={[styles.lined, styles.empty]}>
            <icons.history size={size.icon} color={color.sub} strokeWidth={stroke.icon} />
            <Text style={styles.emptyText}>
              Each new result is listed here with its date and reason, so you can see the trend.
            </Text>
          </View>
        )
      ) : page.historyGone ? (
        <View style={styles.notice}>
          <Notice text="The past results are not available for you." />
        </View>
      ) : page.historyLoading ? (
        <Loading label="Loading the past results" />
      ) : null}

      <Sheet
        open={!!found}
        title={result ? `Result ${valueText(result.value, result.unit)}` : "Result"}
        onClose={() => setOpened(null)}
      >
        {result ? (
          <View testID="goal-result-facts" style={styles.facts}>
            <FactRow icon={icons.person} label="By" value={result.actorName || "Unknown person"} />
            <FactRow icon={icons.date} label="Measured" value={momentText(result.effectiveAt, zone, now)} />
            <FactRow icon={icons.time} label="Saved" value={momentText(result.createdAt, zone, now)} />
            <FactRow icon={icons.history} label="Change" value={changeText(result)} />
            {result.correctsId ? <FactRow icon={icons.edit} label="Corrects" value="An older entry" /> : null}
            <FactRow
              icon={icons.goals}
              label="Goal then"
              value={`From ${numberText(result.baseline)} to ${valueText(result.target, result.unit)}`}
            />
            <FactRow icon={icons.description} label="Why" value={result.reason} />
            {result.evidence.map((proof, at) => (
              <ProofFact key={at} proof={proof} onOpen={() => openProof(proof)} />
            ))}
            {onCorrect && !result.corrected ? (
              <View style={styles.correct}>
                <TextButton
                  label="Correct"
                  spokenLabel="Correct this result"
                  icon={icons.edit}
                  testID="goal-correct"
                  onPress={() => {
                    setOpened(null);
                    onCorrect(result);
                  }}
                />
              </View>
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

function ProofFact({ proof, onOpen }: { proof: GoalEvidenceView; onOpen: () => void }) {
  const look = proof.kind ? PROOF[proof.kind] : undefined;
  if (proof.status === "evidence_unavailable" || !look)
    return <FactRow icon={icons.lock} label="Proof" value="Not available for you" />;
  const words = proof.label || look.label;
  return (
    <FactRow
      icon={look.icon}
      label="Proof"
      value={proof.status === "changed_since_measurement" ? `${words}. Changed later` : words}
      action={pageOfProof(proof) ? "Open" : undefined}
      onPress={onOpen}
    />
  );
}

const styles = StyleSheet.create({
  lined: { borderTopWidth: border.line, borderBottomWidth: border.line, borderColor: color.line, backgroundColor: color.card },
  notice: { paddingHorizontal: space.lg, paddingBottom: space.md },
  more: { alignItems: "center", paddingBottom: space.sm },
  empty: { padding: space.lg, flexDirection: "row", alignItems: "flex-start", gap: space.md },
  emptyText: { ...text.note, color: color.sub, flex: 1 },
  facts: { borderBottomWidth: border.line, borderBottomColor: color.line },
  correct: { paddingHorizontal: space.lg, paddingVertical: space.xs, alignItems: "flex-start", borderTopWidth: border.line, borderTopColor: color.line },
});
