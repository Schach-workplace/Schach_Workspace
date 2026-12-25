// M3-T06.2: AI history, at the address /intelligence/history. First the own questions with their answers, then
// the own requests for AI help. Only the person who asked can see them, also on the server.
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FactRow } from "../../ui/FactRow";
import { FloatingButton, useFloatingSpace } from "../../ui/FloatingButton";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Meta } from "../../ui/Meta";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import type { IntelligenceJob } from "../../../../shared/intelligence/types";
import { notAvailableText } from "../shell/accessRule";
import { notSentMessage } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { askedWords, deletedOn, jobKind, jobState, useAIHistory, type HistoryQuestion } from "./useAIHistory";

type Row =
  | { kind: "question"; key: string; question: HistoryQuestion; first: boolean }
  | { kind: "older"; key: string }
  | { kind: "title"; key: string }
  | { kind: "job"; key: string; job: IntelligenceJob; first: boolean };

const keyOf = (row: Row) => row.key;

export function AIHistoryScreen() {
  const underButton = { paddingBottom: useFloatingSpace() };
  const w = useWorkspace();
  const { company } = w;
  const history = useAIHistory();
  const { status, questions, jobs, older } = history;
  const say = useMessage();
  const [now] = useState(() => new Date());
  const [shown, setShown] = useState<HistoryQuestion>(); // stays while its sheet goes down
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<"one" | "all">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const moment = { zone: w.work?.company.timezone ?? "UTC", now };
  const ask = {
    label: "Ask",
    spokenLabel: "Ask AI",
    icon: icons.askAi,
    testID: "ai-history-ask",
    onPress: () => router.push({ pathname: "/ai-chat", params: { company } }),
  };
  const tryAgain = { label: "Try again", icon: icons.retry, onPress: history.readAgain };

  const rows: Row[] = [
    ...questions.map((question, at): Row => ({ kind: "question", key: `q:${question.id}`, question, first: !at })),
    ...(older ? [{ kind: "older", key: "older" } as const] : []),
    ...(questions.length && jobs.length ? [{ kind: "title", key: "title" } as const] : []),
    ...jobs.map((job, at): Row => ({ kind: "job", key: `j:${job.jobId}`, job, first: !at })),
  ];

  function startAsking(what: "one" | "all") {
    setError("");
    setAsking(what);
  }

  async function remove(what: "one" | "all") {
    // A second tap while the sheet goes down must not delete anything, and never more than was asked
    if (asking !== what || (what === "one" && !shown)) return;
    setBusy(true);
    setError("");
    try {
      await history.remove(what === "one" ? shown?.id : undefined);
      setAsking(undefined);
      setOpen(false);
      say({ kind: "done", title: what === "one" ? "Question deleted" : "Questions deleted" });
    } catch (failure) {
      const { title, detail } = notSentMessage(failure, { title: "It was not deleted" });
      setError([title, detail].filter(Boolean).join(". "));
    } finally {
      setBusy(false);
    }
  }

  const renderItem = ({ item }: { item: Row }) => {
    if (item.kind === "title") return <SectionTitle title="AI help" />;
    if (item.kind === "older")
      return (
        <View style={styles.older}>
          {older?.state === "failed" ? <Notice kind="red" text="The older questions did not load." /> : null}
          <Button
            label={older?.state === "failed" ? "Try again" : "Show older questions"}
            icon={older?.state === "failed" ? icons.retry : icons.expand}
            busy={older?.state === "loading"}
            busyLabel="Loading…"
            onPress={() => void history.loadOlder()}
            style={styles.olderButton}
            testID="ai-history-older"
          />
        </View>
      );
    if (item.kind === "question") {
      const { question } = item;
      return (
        <ListRow
          first={item.first}
          title={question.question}
          second={askedWords(question.askedAt, moment)}
          lead={<IconBox icon={icons.askAi} />}
          testID="ai-history-question"
          onPress={() => {
            setShown(question);
            setOpen(true);
          }}
        />
      );
    }
    const { job } = item;
    const state = jobState(job);
    const until = deletedOn(job.expiresAt, moment);
    return (
      <ListRow
        first={item.first}
        title={jobKind(job)}
        lead={<IconBox icon={icons.askAi} />}
        second={
          <>
            {state ? (
              <Meta icon={icons[state.icon]} late={state.bad}>
                {state.word}
              </Meta>
            ) : null}
            {until ? <Meta icon={icons.remove}>{`Deleted on ${until}`}</Meta> : null}
          </>
        }
        spokenLabel={[jobKind(job), state?.word, until && `Deleted on ${until}`].filter(Boolean).join(", ")}
        testID="ai-history-request"
        onPress={() => router.push({ pathname: "/intelligence/[id]", params: { company, id: job.jobId } })}
      />
    );
  };

  function content() {
    if (status === "loading") return <Loading label="Loading your history" />;
    if (status === "refused")
      return (
        <ScreenState
          icon={icons.lock}
          title={notAvailableText}
          detail="Your access may have changed. Try again, or ask the person who manages the company."
          action={tryAgain}
        />
      );
    if (status === "failed")
      return (
        <ScreenState
          icon={icons.failed}
          title="Your history did not load"
          detail="Check your internet, then try again."
          action={tryAgain}
        />
      );
    if (!rows.length && !history.problem)
      return (
        <ScreenState
          icon={icons.askAi}
          title="No AI requests yet"
          detail={
            history.keptDays
              ? `What you ask stands here for ${history.keptDays} days. Only you can see it.`
              : "Your requests for AI help stand here. Only you can see them."
          }
          action={{ label: "Ask AI", icon: icons.askAi, onPress: ask.onPress }}
        />
      );
    return (
      <FlatList
        testID="ai-history-list"
        style={styles.fill}
        contentContainerStyle={underButton}
        data={rows}
        keyExtractor={keyOf}
        renderItem={renderItem}
        initialNumToRender={12}
        // With requests under them the older questions come only with the button: the page must not jump
        onEndReached={older?.state === "" && !jobs.length ? () => void history.loadOlder() : undefined}
        onEndReachedThreshold={1}
        ListHeaderComponent={
          history.problem ? (
            <View style={styles.notice}>
              <Notice
                kind="red"
                text={
                  history.problem === "part"
                    ? "A part of your history did not load."
                    : "This may be old. The newest answer did not arrive."
                }
                action={{ label: "Try again", onPress: history.readAgain }}
              />
            </View>
          ) : undefined
        }
        refreshControl={
          <RefreshControl
            refreshing={history.asked}
            onRefresh={history.readAgain}
            tintColor={color.sub}
            colors={[color.ink]}
          />
        }
      />
    );
  }

  const hasList = status === "ready" && (rows.length > 0 || !!history.problem);
  const until = deletedOn(shown?.expiresAt, moment);
  const confirm = (what: "one" | "all") => (
    <ConfirmSheet
      open={asking === what && w.foreground && questions.length > 0}
      title={what === "one" ? "Delete this question?" : "Delete all your questions?"}
      detail={
        what === "one"
          ? "The question and its answer go away."
          : "All questions to Ask AI and their answers go away. Requests for AI help stay until their own last day."
      }
      confirmLabel={what === "one" ? "Delete question" : "Delete all"}
      confirmIcon={icons.remove}
      danger
      final
      busy={busy}
      busyLabel="Deleting…"
      error={error}
      onConfirm={() => void remove(what)}
      onClose={() => setAsking(undefined)}
    />
  );

  return (
    <>
      <PageFrame
        page="/intelligence/history"
        title="AI history"
        subtitle="Only you can see this"
        scroll={false}
        actions={
          questions.length
            ? [
                {
                  icon: icons.remove,
                  label: "Delete all questions",
                  testID: "ai-history-delete-all",
                  onPress: () => startAsking("all"),
                },
              ]
            : undefined
        }
        floating={hasList ? <FloatingButton main={ask} /> : undefined}
        testID="ai-history"
      >
        {content()}
      </PageFrame>
      {/* A sheet is a window of its own: the page cannot hide it while the access is checked */}
      <Sheet
        open={open && w.foreground && questions.some(({ id }) => id === shown?.id)}
        title="Your question"
        onClose={() => setOpen(false)}
        actions={
          <Button
            label="Delete"
            spokenLabel="Delete this question"
            icon={icons.remove}
            onPress={() => startAsking("one")}
            testID="ai-history-delete"
          />
        }
      >
        {shown && status === "ready" ? (
          <>
            <View style={styles.talk}>
              <Text style={styles.question}>{shown.question}</Text>
              <Text style={styles.answer}>{shown.answer}</Text>
              <Text style={styles.quiet}>This was the answer on that day. The work may be different now.</Text>
            </View>
            <FactRow icon={icons.time} label="Asked" value={askedWords(shown.askedAt, moment)} />
            {until ? <FactRow icon={icons.remove} label="Deleted on" value={until} /> : null}
          </>
        ) : null}
        {/* Inside the sheet: an iPhone does not open a second window beside an open one */}
        {confirm("one")}
      </Sheet>
      {confirm("all")}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  notice: { paddingVertical: space.md, paddingHorizontal: space.lg },
  older: { padding: space.lg, gap: space.md },
  olderButton: { alignSelf: "center" },
  talk: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
  question: { ...text.rowTitle, color: color.ink },
  answer: { ...text.body, color: color.ink },
  quiet: { ...text.meta, color: color.sub },
});
