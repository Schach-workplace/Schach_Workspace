// No drawing: follows ExpenseDetail
// M11-T16.3 (G-PEOPLE-A02): one earlier review, only to read: who reviewed, why, and what was decided for whom.
import { StyleSheet, Text, View } from "react-native";
import { usePeopleRead, type AccessReviewView } from "../../../people";
import { FactRow } from "../../../ui/FactRow";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { StatusWord } from "../../../ui/StatusWord";
import { color, space, text } from "../../../ui/theme";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { deadlineText } from "../../tasks/taskDetailWords";
import { fieldLines } from "../access/accessWords";
import { decisionWords, reviewStatus } from "./reviewWords";

export type ReviewDetailsProps = { id: string };

export function ReviewDetails({ id }: ReviewDetailsProps) {
  const { work } = useWorkspace();
  const read = usePeopleRead<AccessReviewView>(`/people/access-reviews/${encodeURIComponent(id)}`);
  const { data: review, error, denied, retry } = read;
  const people = work?.people ?? [];
  const nameOf = (user: string) => people.find((one) => one.id === user)?.name ?? "Somebody who is not in the list";

  return (
    <PageFrame
      page="/people/reviews"
      title="Earlier review"
      offlineTitle="The access review needs internet"
      testID="review-details"
    >
      {!review || !work ? (
        denied ? (
          <ScreenState
            icon={icons.lock}
            title="You cannot see this review"
            detail="It is not in your company, or you have no access."
          />
        ) : error ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load the review"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: retry }}
          />
        ) : (
          <Loading label="Loading the review" />
        )
      ) : (
        <>
          <View style={styles.head}>
            <StatusWord of={reviewStatus[review.state]} withIcon large />
            <Text accessibilityRole="header" style={styles.reason}>
              {review.reason}
            </Text>
            {review.state === "draft" ? (
              <Notice
                text={
                  review.reviewerId === work.me.id
                    ? "You did not finish this review. It changed nothing. Start a new one."
                    : `${nameOf(review.reviewerId)} did not finish this review yet. Only this person can.`
                }
              />
            ) : null}
          </View>
          <FactRow check icon={icons.person} label="Reviewed by" value={nameOf(review.reviewerId)} />
          <FactRow
            check
            icon={icons.date}
            label={review.completedAt ? "Finished" : "Started"}
            value={deadlineText(
              { deadlineMode: "timed", dueAt: review.completedAt || review.createdAt },
              work.company.timezone || "Asia/Kolkata",
              new Date(),
            )}
          />
          <SectionTitle title="Decisions" />
          {(review.decisions ?? []).map((decision, index) => (
            <ListRow
              key={decision.userId}
              title={nameOf(decision.userId)}
              second={[
                decisionWords[decision.action],
                ...(decision.action === "change" && decision.fields
                  ? fieldLines(decision.fields, work)
                  : []),
                decision.reason && `Reason: ${decision.reason}`,
              ]
                .filter(Boolean)
                .join(". ")}
              first={index === 0}
              testID="review-decision"
            />
          ))}
        </>
      )}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  head: { padding: space.lg, gap: space.md },
  reason: { ...text.section, color: color.ink },
});
