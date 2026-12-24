// M11-T28.4: the page of one guide. The writer's form opens in its place, the check of the reviewer over it (M11-T29).
import { router, useIsFocused } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { KnowledgeReview } from "../../../../shared/knowledge/types";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { FloatingButton } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { StatusWord } from "../../ui/StatusWord";
import { border, color, space, text } from "../../ui/theme";
import { Timeline } from "../../ui/Timeline";
import { companyDate } from "../../workDates";
import { notSentMessage } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { mayCreateTask } from "../tasks/taskPeople";
import { GuideFormScreen } from "./GuideFormScreen";
import { GuideReviewSheet } from "./GuideReviewSheet";
import { guideParts, stepsOf, stepWords } from "./guideSteps";
import { fillTaskForm } from "./guideTask";
import { GuideText } from "./GuideText";
import { longDay, longDayOf } from "./guideWords";
import type { GuideSaved } from "./useGuideForm";
import { useGuide, useShareGuide } from "./useGuides";

export type GuideScreenProps = { id: string };

const SAVED: Record<GuideSaved["change"], { title: string; detail: string }> = {
  saved: { title: "Guide saved", detail: "It is a draft. The reviewer must check it now." },
  archived: { title: "Guide archived", detail: "You find it again in Knowledge, My guides." },
  restored: { title: "Guide restored", detail: "It is a draft. The reviewer must check it now." },
};

/** Every check and every change makes a new version. Right after "Sent back" it is the writer's turn. */
const waitsForWriter = (reviews: readonly KnowledgeReview[], version: number) => {
  const last = reviews.at(-1);
  return last?.decision === "return" && last.articleVersion + 1 === version;
};

export function GuideScreen({ id }: GuideScreenProps) {
  const { company, work } = useWorkspace();
  const say = useMessage();
  const guide = useGuide(id, {
    active: useIsFocused(),
    onMissed: (tryAgain) =>
      say({
        kind: "failed",
        title: "Guide not updated",
        detail: "Check your internet, then try again.",
        action: { label: "Try again", onPress: tryAgain },
      }),
  });
  const file = useShareGuide();
  const [sheet, setSheet] = useState<"edit" | "check" | "tools" | "toolsCheck" | null>(null);
  const [now] = useState(() => new Date());
  const { shown, status, refresh } = guide;
  // Nothing of a guide stays open after the access is gone, also not when it comes back
  if (status === "denied" && sheet) setSheet(null);

  if (!shown || !work)
    return (
      <PageFrame page="/knowledge/[id]" id={id} title="Guide" offlineTitle="This guide needs internet">
        {status === "denied" ? (
          <ScreenState
            icon={icons.lock}
            title="This guide is not available any more"
            detail="It was changed or removed, or you have no access to it."
            action={{
              label: "Back to Knowledge",
              onPress: () => router.dismissTo({ pathname: "/knowledge", params: { company } }),
            }}
          />
        ) : status === "failed" ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load this guide"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: refresh }}
          />
        ) : (
          <Loading label="Loading the guide" />
        )}
      </PageFrame>
    );

  const { article, reviews, canEdit, canReview } = shown;
  const parts = guideParts(article.body);
  const steps = stepsOf(parts);
  const zone = work.company.timezone || "Asia/Kolkata";
  const today = companyDate(now, zone);
  const published = article.state === "published";
  const nextCheck = longDay(article.reviewDueDate, today);
  const waitsForMe = canReview && article.state === "draft" && !waitsForWriter(reviews, article.version);

  const closeSheet = () => setSheet(null);
  const saved = () => {
    setSheet(null);
    refresh();
  };

  function makeTask() {
    if (work && !fillTaskForm(work, article.title, steps))
      say({
        kind: "info",
        title: "You have a task that is not sent",
        detail: "Send it or leave it first. Then make a task from this guide.",
      });
    router.push({ pathname: "/task/new", params: { company } });
  }

  async function shareFile() {
    const result = await file.share(article);
    if (result.shared) {
      setSheet(null);
      // The phone does not tell whether the file was really sent
      say({ kind: "done", title: "File is ready", detail: "It has the whole text of this guide." });
    } else if (result.changed) {
      saved();
      say({ kind: "info", title: "This guide has changed", detail: "Read it again, then share it." });
    } else if (result.error)
      say(notSentMessage(result.error, { title: "Guide not shared", tryAgain: () => void shareFile() }));
  }

  if (sheet === "edit" && canEdit)
    return (
      <GuideFormScreen
        article={article}
        onClose={closeSheet}
        onCommitted={({ change }) => {
          say({ kind: "done", ...SAVED[change] });
          closeSheet();
        }}
        onSaved={refresh}
      />
    );

  const check = (
    <GuideReviewSheet
      article={article}
      onClose={closeSheet}
      onCommitted={(decision) => {
        say({
          kind: "done",
          title: decision === "publish" ? "Guide published" : "Guide sent back",
          detail: decision === "publish" ? undefined : "The writer sees your reason in the history.",
        });
        closeSheet();
      }}
      onSaved={refresh}
    />
  );
  return (
    <PageFrame
      page="/knowledge/[id]"
      id={id}
      title={article.title}
      subtitle={steps.length ? `Guide, ${stepWords(steps.length)}` : "Guide"}
      offlineTitle="This guide needs internet"
      actions={[
        ...(canEdit
          ? [{ icon: icons.edit, label: "Edit guide", testID: "guide-edit", onPress: () => setSheet("edit") }]
          : []),
        { icon: icons.moreActions, label: "More for this guide", testID: "guide-more", onPress: () => setSheet("tools") },
      ]}
      onRefresh={refresh}
      refreshing={guide.refreshing}
      strip={
        waitsForMe ? (
          <ActionStrip aboveTabs note="Waiting for your check" noteIcon={icons.info}>
            <Button
              kind="primary"
              label="Check guide"
              icon={icons.review}
              testID="guide-check"
              onPress={() => setSheet("check")}
            />
          </ActionStrip>
        ) : undefined
      }
      floating={
        !waitsForMe && mayCreateTask(work) ? (
          <FloatingButton main={{ label: "Make a task", icon: icons.tasks, onPress: makeTask, testID: "guide-make-task" }} />
        ) : undefined
      }
    >
      {published ? null : (
        <View style={styles.state}>
          <StatusWord of={article.state === "archived" ? "archived" : "draft"} withIcon large />
          <Text style={styles.small}>Only the writer and the reviewer can read it.</Text>
        </View>
      )}
      <View testID="guide-text">
        <GuideText parts={parts} />
      </View>
      <View style={styles.facts}>
        {published ? (
          <Text style={styles.small}>
            {article.audience === "company" ? "Everybody in the company can read it." : "Only chosen people can read it."}
          </Text>
        ) : null}
        {nextCheck ? (
          <Text style={styles.small}>
            {article.reviewDueDate < today ? `The check was due on ${nextCheck}.` : `Next check on ${nextCheck}.`}
          </Text>
        ) : null}
      </View>
      {/* Only the writer and the reviewer get the history from the server */}
      {reviews.length ? (
        <>
          <SectionTitle title="History" />
          <Timeline
            items={[...reviews].reverse().map((review) => ({
              id: review.id,
              title: review.decision === "publish" ? "Published" : "Sent back",
              person: work.people.find((person) => person.id === review.reviewerId)?.name,
              time: longDayOf(review.createdAt, zone, today),
              detail: review.reason,
              icon: review.decision === "publish" ? icons.done : icons.undo,
              of: review.decision === "publish" ? "green" : "grey",
            }))}
          />
        </>
      ) : null}

      <Sheet
        open={sheet === "tools" || sheet === "toolsCheck"}
        title="More for this guide"
        onClose={closeSheet}
        busy={file.busy}
      >
        <MenuRow
          icon={icons.share}
          label="Share as a file"
          detail={file.busy ? "Getting the file ready…" : "Who gets the file keeps it, also without access to Workplace"}
          testID="guide-share"
          onPress={() => void shareFile()}
        />
        {canReview ? (
          <MenuRow
            icon={icons.review}
            label="Check this guide"
            detail="Publish it or send it back"
            testID="guide-check-again"
            onPress={() => setSheet("toolsCheck")}
          />
        ) : null}
        {/* Inside this sheet: an iPhone does not open a second window beside one that is closing */}
        {sheet === "toolsCheck" && canReview ? check : null}
      </Sheet>
      {sheet === "check" && canReview ? check : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  state: {
    paddingVertical: space.wide,
    paddingHorizontal: space.lg,
    gap: space.xxs,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  facts: { paddingVertical: space.wide, paddingHorizontal: space.lg, gap: space.xxs },
  small: { ...text.meta, color: color.sub },
});
