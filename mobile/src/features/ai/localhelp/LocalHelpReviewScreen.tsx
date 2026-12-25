// No drawing: follows ExpenseDetail
// M3-T07.3: one result of AI help, with the record behind every sentence.
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { IntelligenceCandidate, IntelligenceJob } from "../../../../../shared/intelligence/types";
import { useRamInput } from "../../../ramInput";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useAutoMore } from "../../../ui/loadMore";
import { useMessage } from "../../../ui/Message";
import { Meta } from "../../../ui/Meta";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { TextButton } from "../../../ui/TextButton";
import { border, color, space, text } from "../../../ui/theme";
import { notSentMessage } from "../../shell/keepForm";
import { NeedsInternet } from "../../shell/NeedsInternet";
import { isOffline, PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { jobKind, jobState } from "../useAIHistory";
import { LocalHelpDraftForm } from "./LocalHelpDraftForm";
import { LocalHelpSheet } from "./LocalHelpSheet";
import type { DraftKind, DraftResult } from "./useHelpDraft";
import { openSource, useHelpJob } from "./useHelpJob";

type OpenDraft = { index: number; kind: DraftKind } | null;
/** What a suggestion became, by its place in the list. */
type Made = Readonly<Record<number, { kind: DraftKind; id: string }>>;

const PLACES = { task: "/task/[id]", expense: "/expense/[id]", intake: "/intake/[id]" } as const;
const MADE: Record<DraftKind, string> = { task: "Task created", expense: "Expense created", intake: "Request sent" };

/** Give it a key with company, person, access and the ID. */
export function LocalHelpReviewScreen({ jobId }: { jobId: string }) {
  const { company } = useWorkspace();
  const { strip } = useConnection();
  const offline = isOffline(strip);
  const say = useMessage();
  const help = useHelpJob(jobId);
  const { job, status } = help;
  // Kept while another page is open, for example a source
  const [draft, setDraft] = useRamInput<OpenDraft>("$intelligence-panel", "draft:" + jobId, null);
  // The server does not stop a second task from the same suggestion of a task, so the page does
  const [made, setMade] = useRamInput<Made>("$intelligence-panel", "made:" + jobId, {});
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const [summing, setSumming] = useState(false);

  const openMade = ({ kind, id }: Made[number]) => router.push({ pathname: PLACES[kind], params: { company, id } });
  function created({ id, outcome }: DraftResult, here: boolean) {
    if (!draft) return;
    const { kind, index } = draft;
    setMade((old) => ({ ...old, [index]: { kind, id } }));
    // The answer can come late, while another suggestion is open: that one stays
    setDraft((now) => (now && now.index === index && now.kind === kind ? null : now));
    if (!here) return;
    say(
      outcome === "existing"
        ? { kind: "info", title: "This work was there already", detail: "What you wrote was not used." }
        : { kind: "done", title: MADE[kind] },
    );
    openMade({ kind, id });
  }
  async function remove() {
    setRemoving(true);
    setError("");
    try {
      await help.cancel();
      setAsking(false);
    } catch (failure) {
      const { title, detail } = notSentMessage(failure, { title: "It was not stopped", connected: !offline });
      setError([title, detail].filter(Boolean).join(". "));
    } finally {
      setRemoving(false);
    }
  }
  function open(key: string) {
    const source = job?.sources?.find(({ sourceKey }) => sourceKey === key);
    if (source)
      openSource(company, source).catch((failure) =>
        say(
          (failure as { status?: number }).status === 0
            ? notSentMessage(failure, { title: "The record did not open", connected: !offline })
            : { kind: "refused", title: "This record cannot be opened", detail: "It was changed, or your access is different now." },
        ),
      );
  }

  if (draft)
    return (
      <LocalHelpDraftForm
        key={`${draft.kind}:${draft.index}`}
        jobId={jobId}
        index={draft.index}
        kind={draft.kind}
        job={job?.state === "ready" ? job : undefined}
        refused={help.refused || (!!job && job.state !== "ready")}
        onBack={() => setDraft(null)}
        onCreated={created}
      />
    );

  const running = job && ["queued", "running", "retry_wait"].includes(job.state);
  const state = job && jobState(job);
  const history = {
    label: "AI history",
    icon: icons.history,
    onPress: () => router.dismissTo({ pathname: "/intelligence/[id]", params: { company, id: "history" } }),
  };

  function content() {
    if (status === "loading") return <Loading label="Loading the result" />;
    if (status === "failed")
      return offline ? (
        <NeedsInternet title="AI help needs internet" onRetry={help.readAgain} />
      ) : (
        <ScreenState
          icon={icons.failed}
          title="The result did not load"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: help.readAgain }}
        />
      );
    if (!job)
      return (
        <ScreenState
          icon={icons.lock}
          title="This is not available any more"
          detail={
            help.invalidated
              ? "A record in it was changed or taken away. Start AI help again from the record."
              : "It is too old, or your access is different now."
          }
          action={history}
        />
      );
    if (running)
      return (
        <View style={styles.working}>
          <Loading label={state?.word ?? "Working on it"} />
          <Text style={styles.center}>You can leave this page. The answer waits in AI history.</Text>
          <Button label="Stop" icon={icons.stop} onPress={() => setAsking(true)} testID="local-help-stop" />
        </View>
      );
    if (job.state !== "ready" || !job.result)
      return (
        <ScreenState
          icon={state ? icons[state.icon] : icons.askAi}
          title={state?.word ?? "There is no result"}
          detail="Start AI help again from the task, chat or report."
          action={history}
        />
      );
    return (
      <>
        <View style={styles.notice}>
          <Notice text="Written by AI. It can be wrong. Check the source." />
          {help.old ? (
            <Notice
              kind="red"
              text="This may be old. The newest answer did not arrive."
              action={{ label: "Try again", onPress: help.readAgain }}
            />
          ) : null}
        </View>
        <Result
          job={job}
          made={made}
          onMade={openMade}
          onSource={open}
          onReview={(index, kind) => setDraft({ index, kind })}
          onSummary={() => setSumming(true)}
        />
        <View style={styles.end}>
          <TextButton label="Delete this result" onPress={() => setAsking(true)} testID="local-help-delete" />
        </View>
      </>
    );
  }

  return (
    <>
      <PageFrame
        page="/intelligence/[id]"
        id={jobId}
        title="AI help"
        subtitle={job ? jobKind(job) : "Only you can see this"}
        offlineTitle="AI help needs internet"
        testID="local-help-result"
      >
        {content()}
      </PageFrame>
      <ConfirmSheet
        open={asking && !!job}
        title={running ? "Stop this request?" : "Delete this result?"}
        detail={running ? "Nothing more is read. There will be no result." : "Tasks you made from it stay."}
        confirmLabel={running ? "Stop" : "Delete result"}
        confirmIcon={running ? icons.stop : icons.remove}
        danger
        final={!running}
        busy={removing}
        busyLabel={running ? "Stopping…" : "Deleting…"}
        error={error || undefined}
        onConfirm={() => void remove()}
        onClose={() => {
          setAsking(false);
          setError("");
        }}
      />
      {summing && job?.result?.operation === "transcript" ? (
        <LocalHelpSheet
          choices={[{ label: "This transcript", source: { kind: "transcript", id: job.jobId, selectedFieldSet: "segments" } }]}
          operation="summary"
          onClose={() => setSumming(false)}
        />
      ) : null}
    </>
  );
}

// --- The four kinds of results ---------------------------------------------------------------------------

const AT_ONCE = 40;
const KIND_WORD: Record<DraftKind, string> = { task: "Task", expense: "Expense", intake: "Request" };
const OPEN_WORD: Readonly<Record<string, string>> = {
  owner: "owner", ownerId: "owner", dueDate: "deadline", reviewer: "reviewer", reviewerId: "reviewer",
  amount: "amount", amountMinor: "amount", currency: "currency", category: "category", department: "department",
};

/** "1:05" */
const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

type ResultProps = {
  job: IntelligenceJob;
  made: Made;
  onMade: (one: Made[number]) => void;
  onSource: (key: string) => void;
  onReview: (index: number, kind: DraftKind) => void;
  onSummary: () => void;
};

function Result({ job, made, onMade, onSource, onReview, onSummary }: ResultProps) {
  const [shown, setShown] = useState(AT_ONCE);
  const { result, sources = [], publication } = job;
  const more = result?.operation === "transcript" && result.segments.length > shown;
  const showMore = () => setShown((count) => count + AT_ONCE);
  useAutoMore({ more, busy: false, failed: false, load: showMore });
  if (!result) return null;

  const links = (keys: readonly string[]) => (
    <View style={styles.links}>
      {[...new Set(keys)].map((key) => {
        const label = sources.find(({ sourceKey }) => sourceKey === key)?.label || "Chosen record";
        return <TextButton key={key} small label={label} spokenLabel={`Open the source, ${label}`} onPress={() => onSource(key)} />;
      })}
    </View>
  );
  const row = (key: number, words: string, keys: readonly string[], under?: ReactNode) => (
    <View key={key} style={styles.row}>
      <Text style={styles.words}>{words}</Text>
      {under}
      {links(keys)}
    </View>
  );
  const empty = <Text style={styles.none}>AI found nothing to say about these records.</Text>;
  const canMake = ({ kind }: IntelligenceCandidate) =>
    !!publication?.allowed && (kind === "task" || !!publication.conversationId);

  return (
    <>
      {result.operation === "summary" ? (
        <View style={styles.rows}>
          {result.claims.length
            ? result.claims.map(({ text: words, sourceKeys, confidence }, at) =>
                row(at, words, sourceKeys, confidence === "uncertain" ? <Meta icon={icons.question}>AI is not sure</Meta> : null),
              )
            : empty}
        </View>
      ) : null}
      {result.operation === "report_explanation" ? (
        <View style={styles.rows}>
          {result.items.length ? result.items.map((item, at) => row(at, item.text, item.sourceKeys)) : empty}
        </View>
      ) : null}
      {result.operation === "transcript" ? (
        <>
          <View style={styles.rows}>
            {result.segments.length
              ? result.segments
                  .slice(0, shown)
                  .map((part, at) =>
                    row(at, part.text, [part.sourceKey], (
                      <Meta icon={icons.time}>{`${clock(part.startMs)} to ${clock(part.endMs)}`}</Meta>
                    )),
                  )
              : empty}
          </View>
          <View style={styles.end}>
            {more ? <Button label="Show more" icon={icons.expand} onPress={showMore} /> : null}
            <Button label="Make a summary of it" icon={icons.askAi} onPress={onSummary} testID="local-help-summary" />
          </View>
        </>
      ) : null}
      {result.operation === "action_draft" ? (
        <View style={styles.cards}>
          {publication?.allowed === false ? (
            <Notice text="This comes from more than one private chat, so you can only read it." />
          ) : null}
          {result.candidates.length ? null : empty}
          {result.candidates.map((candidate, at) => {
            const open = [...new Set(candidate.unresolved.map((word) => OPEN_WORD[word]).filter(Boolean))];
            return (
              <Card key={at}>
                <Text style={styles.kind}>{KIND_WORD[candidate.kind]}</Text>
                <Text style={styles.title}>{candidate.title}</Text>
                {candidate.description ? <Text style={styles.words}>{candidate.description}</Text> : null}
                {open.length ? <Meta icon={icons.missing}>{`You still choose: ${open.join(", ")}`}</Meta> : null}
                {links(candidate.sourceKeys)}
                {made[at] ? (
                  <Button
                    label={`Open the ${KIND_WORD[made[at].kind].toLowerCase()}`}
                    icon={icons.done}
                    onPress={() => onMade(made[at])}
                    testID={`local-help-made-${at}`}
                  />
                ) : canMake(candidate) ? (
                  <Button
                    label="Check and create"
                    spokenLabel={`Check and create, ${candidate.title}`}
                    icon={icons.add}
                    onPress={() => onReview(at, candidate.kind)}
                    testID={`local-help-review-${at}`}
                  />
                ) : null}
              </Card>
            );
          })}
        </View>
      ) : null}
      {result.limitations.length ? (
        <>
          <SectionTitle title="Good to know" />
          <View style={styles.limits}>
            {result.limitations.map((words, at) => (
              <Text key={at} style={styles.small}>
                {words}
              </Text>
            ))}
          </View>
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  notice: { padding: space.lg, gap: space.sm },
  working: { padding: space.lg, gap: space.lg, alignItems: "center" },
  center: { ...text.body, color: color.sub, textAlign: "center" },
  rows: { borderTopWidth: border.line, borderTopColor: color.line },
  row: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.xs,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
    backgroundColor: color.card,
  },
  links: { flexDirection: "row", flexWrap: "wrap", columnGap: space.lg },
  words: { ...text.body, color: color.ink },
  none: { ...text.body, color: color.sub, padding: space.lg },
  cards: { paddingHorizontal: space.lg, gap: space.md },
  kind: { ...text.meta, color: color.sub },
  title: { ...text.rowTitle, color: color.ink },
  limits: { paddingHorizontal: space.lg, gap: space.xs },
  small: { ...text.note, color: color.sub },
  end: { padding: space.lg, gap: space.md, alignItems: "flex-start" },
});
