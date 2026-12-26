// No drawing: follows NewTask
// M11-T16.2 and .3: check who may use the company: start, one decision for everybody, what will change, finish, and
// the earlier reviews. One review opens with /people/reviews?review=<id>.
import { router, useLocalSearchParams } from "expo-router";
import { useState, type ReactNode } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import type { AccessReviewView, PeopleContext, ReviewDecision } from "../../../people";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SearchField } from "../../../ui/SearchField";
import { SectionTitle } from "../../../ui/SectionTitle";
import { StatusWord } from "../../../ui/StatusWord";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { deadlineText } from "../../tasks/taskDetailWords";
import { changeLines, changeWords } from "../access/accessWords";
import { ReviewPersonCard } from "./ReviewPersonCard";
import { ReviewDetails } from "./ReviewDetails";
import { decisionWords, peopleCount, reviewStatus } from "./reviewWords";
import { REASON_MOST, useAccessReview, type AccessReviewState } from "./useAccessReview";

const TITLE = "Review access";
const OFFLINE = "The access review needs internet";

export function AccessReviewScreen() {
  const { review: shown } = useLocalSearchParams<{ review?: string }>();
  return shown ? <ReviewDetails id={shown} /> : <ReviewPage />;
}

function Frame({ children, strip, scroll = true }: { children: ReactNode; strip?: ReactNode; scroll?: boolean }) {
  return (
    <PageFrame
      page="/people/reviews"
      title={TITLE}
      offlineTitle={OFFLINE}
      scroll={scroll}
      strip={strip}
      testID="reviews-page"
    >
      {children}
    </PageFrame>
  );
}

function ReviewPage() {
  const { company, work } = useWorkspace();
  const { strip: connection } = useConnection();
  const say = useMessage();
  const review = useAccessReview();
  const { context, draft, open, finishing, checking } = review;
  const { question } = useLeaveQuestion(review.typed && !finishing, review.discard);
  const [asking, setAsking] = useState<"finish" | "stop" | "forget" | null>(null);
  const [tried, setTried] = useState(false); // Check was pressed: now also show what is missing
  const [knownMe, setKnownMe] = useState(work?.me);
  if (work && work.me !== knownMe) setKnownMe(work.me);
  const lists = context.shown;
  const total = draft.decisions.length;

  if (context.denied)
    return (
      <Frame>
        <ScreenState
          icon={icons.lock}
          title="You cannot review the access"
          detail="Only the company leaders can. Your access may have changed."
          action={{ label: "Try again", icon: icons.retry, onPress: context.retry }}
        />
      </Frame>
    );
  if (!lists || !knownMe)
    return (
      <Frame>
        {context.error ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load the people"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: context.retry }}
          />
        ) : (
          <Loading label="Loading the people" />
        )}
        {question}
      </Frame>
    );

  /** False: it says why nothing can be sent now. */
  function mayGoOn() {
    if (phoneOffline(connection)) {
      say({ kind: "failed", title: "No internet", detail: "Your decisions stay here. Try again when you are online." });
      return false;
    }
    if (!review.ready) {
      say({ kind: "info", title: "We are checking your access", detail: "Your decisions stay here. Try again in a moment." });
      return false;
    }
    return true;
  }

  function finish() {
    setAsking(null);
    if (!mayGoOn()) return;
    void review.complete(({ id }) => {
      say({ kind: "done", title: "Review finished", detail: total ? peopleCount(total) : undefined });
      review.startAgain();
      router.push({ pathname: "/people/reviews", params: { company, review: id } });
    });
  }

  const problem = review.error ? <Notice kind="red" text={review.error} /> : null;

  // The answer was lost. Until it is clear, no new review can start
  if (review.unknown && !finishing)
    return (
      <Frame
        strip={
          <ActionStrip aboveTabs note="Result not known" noteIcon={icons.question}>
            <Button label="Forget it" onPress={() => setAsking("forget")} />
            <Button label="Check again" kind="primary" icon={icons.retry} onPress={finish} />
          </ActionStrip>
        }
      >
        <View style={styles.page}>
          <Notice
            kind="red"
            text="No answer came, so we do not know if the review is finished. Check again sends the same review. Nothing happens twice."
          />
        </View>
        <ConfirmSheet
          open={asking === "forget"}
          title="Forget this review?"
          detail="It can be finished already. Look at the earlier reviews and at the people before you start a new one."
          confirmLabel="Forget it"
          danger
          onConfirm={() => {
            setAsking(null);
            review.abandon();
          }}
          onClose={() => setAsking(null)}
        />
        {question}
      </Frame>
    );

  if (!total)
    return (
      <Frame
        strip={
          <ActionStrip aboveTabs note={peopleCount(lists.people.length)} noteIcon={icons.people}>
            <Button
              label="Start a review"
              kind="primary"
              icon={icons.security}
              testID="review-start"
              onPress={() => {
                if (!mayGoOn()) return;
                setTried(false);
                review.capture(true);
              }}
            />
          </ActionStrip>
        }
      >
        <View style={styles.page}>
          {problem}
          <Text style={styles.words}>
            Check from time to time who may use the company. You decide for everybody. Nothing changes before you finish.
          </Text>
        </View>
        <EarlierReviews history={review.history} />
      </Frame>
    );

  if (review.presented) {
    const changed = draft.decisions.filter(({ action }) => action !== "keep");
    const ends = changed.filter(({ action }) => action === "revoke_access");
    const sends = changed.some(({ action }) => action === "revoke_access" || action === "change");
    return (
      <Frame
        strip={
          <ActionStrip aboveTabs note={finishing ? "Finishing the review" : "Nothing is changed yet"} noteIcon={icons.record}>
            {finishing ? null : (
              <Button
                label="Change"
                spokenLabel="Change the decisions"
                icon={icons.edit}
                onPress={review.backToDecisions}
              />
            )}
            <Button
              label="Finish"
              kind="primary"
              icon={icons.check}
              busy={finishing}
              busyLabel="Finishing…"
              testID="review-finish"
              onPress={() => (sends ? setAsking("finish") : finish())}
            />
          </ActionStrip>
        }
      >
        <View style={styles.page}>
          {problem}
          {review.stale ? <Changed onPress={review.captureAgain} /> : null}
          <Text accessibilityRole="header" style={styles.heading}>
            What will change
          </Text>
          {changed.map((decision) => (
            <DecisionCard key={decision.userId} decision={decision} lists={lists} />
          ))}
          <Text style={styles.words}>
            {changed.length
              ? `${peopleCount(total - changed.length)} without a change.`
              : `Nothing changes. ${peopleCount(total)} keep the access as it is.`}
          </Text>
        </View>
        <ConfirmSheet
          open={asking === "finish"}
          title={ends.length ? `Stop the access of ${peopleCount(ends.length)}?` : "Finish the review?"}
          detail="Everybody who changes or loses the access is signed out on all devices, and running calls end. Other companies do not change."
          confirmLabel={ends.length ? "Stop access and finish" : "Finish"}
          confirmIcon={ends.length ? undefined : icons.check}
          danger={ends.length > 0}
          onConfirm={finish}
          onClose={() => setAsking(null)}
        >
          {ends.length ? (
            <Text style={styles.strong}>
              {ends.map(({ userId }) => nameOf(userId, lists)).join(", ")}
            </Text>
          ) : null}
        </ConfirmSheet>
        {question}
      </Frame>
    );
  }

  const decided = total - open.length;
  const reasonMissing = !draft.reason.trim();
  const shownPeople = draft.decisions.filter(({ userId }) => review.visibleIDs.includes(userId));

  function check() {
    if (checking) return;
    const missing = open.length
      ? {
          title: `${peopleCount(open.length)} without a decision`,
          detail: review.search ? "The search hides some people. Clear it to see everybody." : "Decide for everybody first.",
        }
      : reasonMissing
        ? { title: "The reason is missing", detail: "Write at the top why you review the access." }
        : !review.capacitiesValid
          ? { title: "Hours a week are not right", detail: "Look at the people with a change." }
          : null;
    if (missing) {
      setTried(true);
      say({ kind: "missing", ...missing });
      return;
    }
    if (mayGoOn()) void review.preview();
  }

  return (
    <Frame
      scroll={false}
      strip={
        <ActionStrip aboveTabs note={`${decided} of ${total} decided`} noteIcon={icons.checklist}>
          <Button
            label="Check"
            kind="primary"
            icon={icons.next}
            busy={checking}
            busyLabel="Checking…"
            testID="review-check"
            onPress={check}
          />
        </ActionStrip>
      }
    >
      <FlatList
        style={styles.fill}
        data={shownPeople}
        keyExtractor={({ userId }) => userId}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.page}
        ListHeaderComponent={
          <View style={styles.head}>
            {problem}
            {context.error ? (
              <Notice
                kind="red"
                text="We could not check the people again. Nothing can be sent before that."
                action={{ label: "Try again", onPress: context.retry }}
              />
            ) : null}
            {review.stale ? <Changed onPress={review.captureAgain} /> : null}
            <Field
              label="Reason"
              required
              multiline
              maxLength={REASON_MOST}
              help="Why you review the access now. It stays with the review."
              value={draft.reason}
              onChangeText={review.setReason}
              editable={!checking}
              error={tried && reasonMissing ? "Write why you review the access." : undefined}
              testID="review-reason"
            />
            <SearchField label="Find a person" value={review.search} onChange={review.setSearch} />
          </View>
        }
        renderItem={({ item }) => {
          const person = lists.people.find(({ id }) => id === item.userId);
          return person ? (
            <ReviewPersonCard
              person={person}
              me={knownMe}
              decision={item}
              open={review.isOpen(item.userId)}
              lists={lists}
              editable={!checking}
              onChange={(change) => review.update(item.userId, change)}
            />
          ) : null;
        }}
        ListEmptyComponent={<Text style={styles.words}>No person found. Try a shorter word.</Text>}
        ListFooterComponent={
          <View style={styles.head}>
            {open.length ? (
              <Button
                label={open.length === total ? "Keep everybody" : `Keep the other ${open.length}`}
                icon={icons.check}
                testID="review-keep-others"
                onPress={review.keepOthers}
              />
            ) : null}
            <TextButton
              label="Stop this review"
              onPress={() => (review.typed ? setAsking("stop") : review.discard())}
            />
          </View>
        }
      />
      <ConfirmSheet
        open={asking === "stop"}
        title="Stop this review?"
        detail="Your decisions are lost. Nobody's access changes."
        confirmLabel="Stop the review"
        cancelLabel="Go on"
        danger
        onConfirm={() => {
          setAsking(null);
          review.discard();
        }}
        onClose={() => setAsking(null)}
      />
      {question}
    </Frame>
  );
}

const nameOf = (id: string, { people }: Pick<PeopleContext, "people">) =>
  people.find((one) => one.id === id)?.name ?? "Somebody who is not in the list";

function Changed({ onPress }: { onPress: () => void }) {
  return (
    <Notice
      kind="red"
      text="The people changed meanwhile. Load them again. Decisions for people who are the same stay."
      action={{ label: "Load again", onPress }}
    />
  );
}

/** One person whose access changes, before it is sent. */
function DecisionCard({ decision, lists }: { decision: ReviewDecision; lists: PeopleContext }) {
  const person = lists.people.find(({ id }) => id === decision.userId);
  const lines =
    decision.action === "change" && person && decision.fields ? changeLines(person, decision.fields, lists) : [];
  return (
    <Card testID="review-change">
      <View style={styles.lines}>
        <Text style={styles.strong}>{nameOf(decision.userId, lists)}</Text>
        {lines.length ? (
          lines.map((line) => (
            <Text key={line.label} style={styles.words}>
              {changeWords(line)}
            </Text>
          ))
        ) : (
          <Text style={styles.words}>
            {decision.action === "change" ? "Nothing is different yet" : decisionWords[decision.action]}
          </Text>
        )}
        {decision.reason ? <Text style={styles.note}>{`Reason: ${decision.reason}`}</Text> : null}
      </View>
    </Card>
  );
}

function EarlierReviews({ history }: { history: AccessReviewState["history"] }) {
  const { company, work } = useWorkspace();
  // The newest first: the server gives no order by date
  const dateOf = (one: AccessReviewView) => Date.parse(one.completedAt || one.createdAt) || 0;
  const items = [...(history.data?.items ?? [])].sort((a, b) => dateOf(b) - dateOf(a));
  const zone = work?.company.timezone || "Asia/Kolkata";
  return (
    <View>
      <SectionTitle title="Earlier reviews" />
      {items.map((item, index) => (
        <ListRow
          key={item.id}
          title={item.reason}
          second={
            <>
              <StatusWord of={reviewStatus[item.state]} withIcon />
              <Text style={styles.note}>
                {deadlineText({ deadlineMode: "timed", dueAt: item.completedAt || item.createdAt }, zone, new Date())}
              </Text>
            </>
          }
          first={index === 0}
          testID="review-row"
          onPress={() => router.push({ pathname: "/people/reviews", params: { company, review: item.id } })}
        />
      ))}
      {items.length ? null : (
        <View style={styles.beside}>
          {history.ready ? (
            <Text style={styles.words}>No reviews yet.</Text>
          ) : history.error ? (
            <Notice
              kind="red"
              text="The earlier reviews could not be loaded."
              action={{ label: "Try again", onPress: history.retry }}
            />
          ) : (
            <Text style={styles.words}>Loading the earlier reviews…</Text>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { padding: space.lg, gap: space.lg },
  head: { gap: space.lg },
  lines: { gap: space.snug },
  beside: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  heading: { ...text.section, color: color.ink },
  words: { ...text.body, color: color.ink },
  strong: { ...text.rowTitle, color: color.ink },
  note: { ...text.meta, color: color.sub },
});
