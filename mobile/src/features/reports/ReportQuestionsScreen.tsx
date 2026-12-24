// No drawing: follows Reports
// M6-T07.2 (G-KPI-C19, G-KPI-C20): choose one of 12 questions, or write it in own words, and read the answer. The
// answer can be printed or shared as a table. It never leaves the app before it was read once more.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ReportQuestionCapabilities } from "../../reportQuestions";
import { Button } from "../../ui/Button";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { PersonPicker } from "../../ui/PersonPicker";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { ShareCheckSheet } from "../../ui/ShareCheckSheet";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { border, color, size, space, text } from "../../ui/theme";
import { useReportQuestionCapabilities } from "../../useReportQuestionCapabilities";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { momentWords } from "./copyWords";
import { NamedField } from "./NamedField";
import { QUESTION_WORDS } from "./questionWords";
import { ReportAnswer } from "./ReportAnswer";
import { periodWords } from "./reportWeeks";
import { useSeenCopies } from "./seenCopies";
import { useOffline } from "./useOffline";
import { useReportQuestion, type ReportQuestionState } from "./useReportQuestion";

const PAGE = "/report/questions";
const TITLE = "Ask about tasks";
const NEEDS_INTERNET = "Questions need internet";

export function ReportQuestionsScreen() {
  const { company, session } = useWorkspace();
  return <QuestionsPage key={`${company}:${session?.user.id}`} />;
}

function QuestionsPage() {
  const { company, foreground } = useWorkspace();
  const offline = useOffline();
  const { capabilities, scope, loading, retry } = useReportQuestionCapabilities();
  // The questions of before stay while the server is asked again, so that nothing written is lost
  const [known, setKnown] = useState<ReportQuestionCapabilities | null>(null);
  if (capabilities && capabilities !== known) setKnown(capabilities);
  const now = capabilities ?? (loading || !foreground ? known : null);

  if (now?.enabled && now.intents.length) return <Questions capabilities={now} scope={scope} />;
  return (
    <PageFrame page={PAGE} title={TITLE} offlineTitle={NEEDS_INTERNET}>
      {capabilities ? (
        <ScreenState
          icon={icons.question}
          title="This is switched off"
          detail="Your company does not use questions about tasks now."
          action={{ label: "See reports", onPress: () => router.dismissTo({ pathname: "/reports", params: { company } }) }}
        />
      ) : loading ? (
        <Loading label="Loading the questions" />
      ) : (
        <ScreenState
          icon={offline ? icons.offline : icons.failed}
          title="The questions did not load"
          detail={offline ? "Check your connection." : "Try again in a moment."}
          action={{ label: "Try again", icon: icons.retry, onPress: retry }}
        />
      )}
    </PageFrame>
  );
}

function Questions({ capabilities, scope }: { capabilities: ReportQuestionCapabilities; scope: string }) {
  const { company } = useWorkspace();
  const say = useMessage();
  const state = useReportQuestion(capabilities, scope);
  const { selection, result, activity, error } = state;
  const [sheet, setSheet] = useState<"share" | "print" | "table" | null>(null);
  const mayShare = !!result && !result.choices?.length;
  const count = result?.tasks.length ?? 0;
  const rest = state.hasMore ? "Only the tasks that are on the screen now" : "";

  async function send(kind: "print" | "table") {
    const done = await state.send(kind);
    setSheet(null);
    if (done && kind === "table") say({ kind: "done", title: "File is ready", detail: "This app keeps no copy of it on your phone." });
  }

  return (
    <PageFrame
      page={PAGE}
      title={TITLE}
      offlineTitle={NEEDS_INTERNET}
      onBack={selection ? () => state.choose(null) : undefined}
      actions={
        mayShare
          ? [{ icon: icons.share, label: "Share the answer", onPress: () => setSheet("share"), testID: "report-answer-share" }]
          : undefined
      }
    >
      {selection ? (
        <>
          <SectionTitle
            title={QUESTION_WORDS[selection]}
            end={<TextButton label="Other question" onPress={() => state.choose(null)} />}
          />
          <Filters state={state} />
          {error ? (
            <View style={styles.around}>
              <Notice kind="red" text={error} />
            </View>
          ) : null}
          {activity === "ask" ? <Loading label="Looking for the answer" /> : null}
          {result ? (
            <ReportAnswer
              selection={selection}
              result={result}
              onOpenTask={(id) => router.push({ pathname: "/task/[id]", params: { id, company } })}
              onOpenCopy={(id) => router.push({ pathname: "/report/[id]", params: { id, company, kind: "snapshot" } })}
              onChooseTask={state.askTask}
              onMore={state.hasMore ? state.more : undefined}
              loadingMore={activity === "more"}
            />
          ) : null}
        </>
      ) : (
        <>
          <View style={styles.form}>
            <Field
              label="Ask in your own words"
              icon={icons.question}
              value={state.wording}
              onChangeText={state.setWording}
              maxLength={500}
              returnKeyType="search"
              onSubmitEditing={() => void state.find()}
              error={error || undefined}
              testID="report-question-words"
            />
            <Button
              label="Find a question"
              icon={icons.search}
              busy={activity === "find"}
              busyLabel="Looking…"
              testID="report-question-find"
              onPress={() => void state.find()}
            />
          </View>
          <SectionTitle title="Questions" />
          {state.options.map((one, index) => (
            <ListRow
              key={one}
              first={index === 0}
              title={QUESTION_WORDS[one]}
              testID={`report-question-${one}`}
              onPress={() => state.choose(one)}
            />
          ))}
        </>
      )}

      <Sheet open={sheet !== null && mayShare} title="Share the answer" onClose={() => setSheet(null)} busy={!!activity}>
        <MenuRow
          icon={icons.document}
          label="Print"
          detail="The answer on paper"
          testID="report-answer-print"
          onPress={() => setSheet("print")}
        />
        {count && result?.intent !== "task_detail" ? (
          <MenuRow
            icon={icons.sheetFile}
            label="Share as table"
            detail="A CSV file with one line for each task"
            testID="report-answer-table"
            onPress={() => setSheet("table")}
          />
        ) : null}
        {/* Inside this sheet: an iPhone does not open a second window beside one that is closing */}
        <ShareCheckSheet
          open={sheet === "print" || sheet === "table"}
          contents={[
            count === 1 ? "1 task" : count ? `${count} tasks` : "The numbers of this answer",
            count ? "Titles, status, dates, owners and reviewers" : "",
            rest,
          ].filter(Boolean)}
          shareLabel={sheet === "print" ? "Print" : "Share"}
          busy={!!activity}
          busyLabel="One moment…"
          onShare={() => void send(sheet === "print" ? "print" : "table")}
          onClose={() => setSheet("share")}
        />
      </Sheet>
    </PageFrame>
  );
}

function Filters({ state }: { state: ReportQuestionState }) {
  const { work } = useWorkspace();
  const { selection, draft, change, fields, missing, zone } = state;
  const { seen } = useSeenCopies();
  const problem = (field: NonNullable<typeof missing>["field"]) => (missing?.field === field ? missing.text : undefined);
  return (
    <View style={styles.form}>
      {selection === "task_detail" ? (
        <Field
          label="Task"
          required
          help="Write its code or its name."
          error={problem("taskRef")}
          value={draft.taskRef}
          onChangeText={(taskRef) => change({ taskRef })}
          testID="report-question-task"
        />
      ) : null}
      {selection === "historical" ? (
        seen.length ? (
          <NamedField
            label="Fixed copy"
            icon={icons.copy}
            rows={seen.map((one) => ({
              id: one.id,
              name: periodWords(one.request),
              detail: `Made on ${momentWords(one.generatedAt, zone)}`,
            }))}
            value={draft.snapshotId}
            error={problem("snapshotId")}
            onChange={(snapshotId) => change({ snapshotId })}
          />
        ) : (
          <Notice text="Open a fixed copy of a report first. Then you can choose it here." />
        )
      ) : null}
      {fields.includes("ownerId") ? (
        <PersonPicker
          label="Person"
          people={(work?.people ?? []).map(({ id, name }) => ({ id, name }))}
          value={draft.ownerId ? [draft.ownerId] : []}
          none="Everyone"
          onChange={([ownerId = ""]) => change({ ownerId })}
        />
      ) : null}
      {fields.includes("departmentId") ? (
        <NamedField
          label="Department"
          all={state.askDepartment ? undefined : "All departments"}
          icon={icons.people}
          rows={state.departments}
          value={draft.departmentId}
          error={problem("departmentId")}
          onChange={(departmentId) => change({ departmentId })}
        />
      ) : null}
      {state.needsProject || fields.includes("projectId") ? (
        <NamedField
          label="Project"
          all={state.needsProject ? undefined : "All projects"}
          icon={icons.projects}
          rows={state.projects}
          value={draft.projectId}
          error={problem("projectId")}
          onChange={(projectId) => change({ projectId })}
        />
      ) : null}
      {state.needsDates ? (
        <>
          <DateChoice
            label="First day"
            sheetTitle="Pick the first day"
            days="back"
            timeZone={zone}
            value={draft.from}
            onChange={(from) => change({ from })}
          />
          <DateChoice
            label="Last day"
            sheetTitle="Pick the last day"
            days="back"
            timeZone={zone}
            value={draft.to}
            error={problem("to")}
            onChange={(to) => change({ to })}
          />
        </>
      ) : null}
      {selection === "historical" && !seen.length ? null : (
        <Button
          kind="primary"
          label="Show answer"
          icon={icons.check}
          busy={state.activity === "ask"}
          busyLabel="Looking…"
          testID="report-question-show"
          onPress={() => void state.ask()}
        />
      )}
      {state.askDepartment ? <Text style={styles.quiet}>More than one department fits your words.</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  around: { paddingHorizontal: space.lg, paddingVertical: space.md },
  form: {
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
    gap: space.fields,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  quiet: { ...text.meta, color: color.sub },
});
