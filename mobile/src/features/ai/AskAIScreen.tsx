// M3-T05.2 to .4: Ask AI. A question goes only to the server of the company. The answer is plain text with
// the tasks it comes from.
import { router } from "expo-router";
import { useEffect, useRef, useState, type Ref } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
  type TextInputProps,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { client, companyNetworkMessage } from "../../client";
import { useExecutionRead, type ExecutionProject } from "../../execution";
import type { ReportQuestionCapabilities } from "../../reportQuestions";
import { useKeyboardOpen } from "../../ui/ActionStrip";
import { Button, usePressOnce } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { FilterChip } from "../../ui/FilterChip";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { TextButton } from "../../ui/TextButton";
import { icons } from "../../ui/icons";
import { color, radius, size, space, stroke, text } from "../../ui/theme";
import type { TopBarAction } from "../../ui/TopBar";
import { useTextSize } from "../../ui/useMotion";
import { useReportQuestionCapabilities } from "../../useReportQuestionCapabilities";
import { ReportSheet } from "../safety/ReportSheet";
import { NeedsInternet } from "../shell/NeedsInternet";
import { PageFrame, type PageFrameProps } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkDepartment } from "../shell/workspaceTypes";
import { aiIsOn, destinationLink, sourceWords, suggestedQuestions, type DestinationLink } from "./aiLinks";
import { ALL_WORK, ProjectChoiceSheet } from "./ProjectChoiceSheet";
import { SourceSheet } from "./SourceSheet";
import { QUESTION_LIMIT, useAskAI, type Answer, type AskProblem, type AskAIOptions } from "./useAskAI";

const FRAME = {
  page: "/ai-chat",
  title: "Ask AI",
  subtitle: "It can be wrong. Check the source.",
  testID: "ask-ai",
} as const satisfies Partial<PageFrameProps>;

export type AskAIScreenProps = {
  initialProject?: string; // from the page of a project
};

export function AskAIScreen({ initialProject = "" }: AskAIScreenProps) {
  const w = useWorkspace();
  const scope = useAskScope();
  const [projectId, setProjectId] = useState(initialProject);
  const [choosing, setChoosing] = useState(false);
  const [startsNew, setStartsNew] = useState(false);

  const { capabilities } = scope;
  const project = scope.projects?.find(({ id }) => id === projectId);
  const ready = aiIsOn(capabilities) && (projectId ? !!project : !!capabilities?.workspaceChat);
  const chooseProject = (hasTalk: boolean) => {
    setStartsNew(hasTalk);
    setChoosing(true);
  };
  const history: TopBarAction = {
    icon: icons.history,
    label: "History",
    onPress: () => router.push({ pathname: "/intelligence/[id]", params: { id: "history", company: w.company } }),
    testID: "ask-ai-history",
  };

  return (
    <>
      {ready ? (
        <Talk
          key={scope.version + ":" + projectId}
          company={w.company}
          projectId={projectId}
          projectName={project?.name}
          people={w.work?.people ?? []}
          departments={w.work?.departments ?? []}
          role={w.work?.me.role}
          firstName={w.session?.user.name.trim().split(/\s+/)[0]}
          history={history}
          accessIsSure={w.foreground}
          onChooseProject={capabilities?.projectChat ? chooseProject : undefined}
        />
      ) : (
        <PageFrame {...FRAME} actions={[history]}>
          <NotReady scope={scope} projectId={projectId} onChooseProject={() => chooseProject(false)} />
        </PageFrame>
      )}
      {w.foreground ? (
        <ProjectChoiceSheet
          open={choosing}
          projects={scope.projects}
          failed={!!scope.projectsError}
          onRetry={scope.retryProjects}
          value={projectId}
          allWork={!!capabilities?.workspaceChat}
          startsNew={startsNew}
          onChoose={(id) => {
            setProjectId(id);
            setChoosing(false);
          }}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </>
  );
}

/** What this person may ask about. */
type Kept = {
  identity: string; // server, company, person and access
  basis: string; // the rights inside the company
  version: number; // a new one ends the talk
  capabilities?: ReportQuestionCapabilities;
  projects?: readonly ExecutionProject[];
};

/**
 * The app reads the rights again each time it comes to the front. The talk stays behind that check
 * (PageFrame hides it) and goes on only for the same person with the same rights.
 */
function useAskScope() {
  const w = useWorkspace();
  const read = useReportQuestionCapabilities();
  const work = w.work?.company.id === w.company ? w.work : null;
  const identity = JSON.stringify([client.endpoint, w.company, w.session?.user.id, w.policyEpoch]);
  const basis = work
    ? JSON.stringify([
        work.readBasis,
        work.me.role,
        work.me.departmentId,
        work.me.membershipVersion,
        work.me.memberAccessEpoch,
        work.me.companyPermissionEpoch,
      ])
    : "";
  const [kept, setKept] = useState<Kept>({ identity, basis, version: 0 });

  let now = kept;
  if (now.identity !== identity || (basis && now.basis && basis !== now.basis))
    now = { identity, basis, version: now.version + 1 };
  else if (basis && !now.basis) now = { ...now, basis };
  if (read.capabilities) {
    if (read.capabilities !== now.capabilities) now = { ...now, capabilities: read.capabilities };
  } else if (read.error && read.error !== companyNetworkMessage && now.capabilities)
    now = { ...now, capabilities: undefined }; // refused

  const projects = useExecutionRead<{ projects: ExecutionProject[] }>(
    "/projects",
    now.capabilities?.projectChat === true,
  );
  if (projects.data) {
    if (projects.data.projects !== now.projects) now = { ...now, projects: projects.data.projects };
  } else if (projects.denied && now.projects) now = { ...now, projects: undefined };
  if (now !== kept) setKept(now);

  return {
    version: now.version,
    capabilities: now.capabilities,
    error: read.error,
    retry: read.retry,
    projects: now.projects,
    projectsError: projects.error,
    retryProjects: projects.retry,
  };
}

type NotReadyProps = {
  scope: ReturnType<typeof useAskScope>;
  projectId: string;
  onChooseProject: () => void;
};

function NotReady({ scope, projectId, onChooseProject }: NotReadyProps) {
  const { capabilities, error, projects, projectsError } = scope;
  if (!capabilities) {
    if (!error) return <Loading label="Opening Ask AI" />;
    if (error === companyNetworkMessage)
      return <NeedsInternet title="Ask AI needs internet" onRetry={scope.retry} />;
    return (
      <ScreenState
        icon={icons.failed}
        title="Ask AI did not open"
        detail={error}
        action={{ label: "Try again", icon: icons.retry, onPress: scope.retry }}
      />
    );
  }
  if (!aiIsOn(capabilities))
    return (
      <ScreenState
        icon={icons.askAi}
        title="AI is not switched on for your company"
        detail="The person who runs your company server can switch it on."
      />
    );
  if (projectId && !projects)
    return projectsError ? (
      <ScreenState
        icon={icons.failed}
        title="Your projects did not load"
        detail="Check your internet, then try again."
        action={{ label: "Try again", icon: icons.retry, onPress: scope.retryProjects }}
      />
    ) : (
      <Loading label="Checking this project" />
    );
  return (
    <ScreenState
      icon={icons.projects}
      title="Choose a project"
      detail={projectId ? "You cannot ask about this project. Choose another one." : "Ask AI answers about one project."}
      action={{ label: "Choose", icon: icons.projects, onPress: onChooseProject }}
    />
  );
}

const PROBLEM: Readonly<Record<AskProblem, string>> = {
  empty: "Write a question first.",
  offline: "There was no internet. Your question is still here.",
  network: "We could not reach your company server. Your question is still here.",
  failed: "The answer did not come. Your question is still here.",
};

type TalkProps = Omit<AskAIOptions, "offline"> & {
  projectName?: string;
  departments: readonly WorkDepartment[];
  role?: string;
  firstName?: string;
  history: TopBarAction;
  accessIsSure: boolean; // PageFrame hides the page while it is not, but a sheet is a window of its own
  onChooseProject?: (hasTalk: boolean) => void; // undefined: the server answers only about all the work
};

// The key of this part holds the person, the access and the project. A change starts it new, so nothing of
// the old talk can stay.
function Talk({
  company,
  projectId,
  projectName,
  people,
  departments,
  role,
  firstName,
  history,
  accessIsSure,
  onChooseProject,
}: TalkProps) {
  const connection = useConnection();
  const offline = connection.strip?.state === "off" && !connection.strip.server;
  const ai = useAskAI({ company, projectId, people, offline });
  const [reported, setReported] = useState({ question: "", answer: "" }); // stays while its sheet goes down
  const [reporting, setReporting] = useState(false);
  const { turns, draft, pending } = ai;
  const list = useRef<ScrollViewInstance>(null);
  const field = useRef<TextInputInstance>(null);
  const talking = turns.length > 0;
  const problem = ai.problem === "empty" && draft.trim() ? undefined : ai.problem;

  const reply = turns.at(-1)?.reply;
  useEffect(() => {
    // iOS has no live region
    if (reply && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(reply.answer);
  }, [reply]);

  function ask() {
    if (!draft.trim()) field.current?.focus();
    void ai.send();
  }
  function open({ href, tab }: DestinationLink) {
    if (tab) router.dismissTo(href);
    else router.push(href);
  }
  function openTask(id: string) {
    ai.closeSource();
    router.push({ pathname: "/task/[id]", params: { id, company } });
  }
  const detailOf = ({ title, departmentId }: TalkProps["people"][number]) =>
    [title, departments.find(({ id }) => id === departmentId)?.name].filter(Boolean).join(" · ") || undefined;

  const about = projectName ?? ALL_WORK;
  return (
    <>
      <PageFrame
        {...FRAME}
        scroll={false}
        actions={[
          ...(talking
            ? [{ icon: icons.newChat, label: "New chat", onPress: ai.newChat, testID: "ask-ai-new-chat" }]
            : []),
          history,
        ]}
        strip={
          <>
            {problem ? (
              <View style={styles.problem}>
                <Notice
                  kind="red"
                  text={PROBLEM[problem]}
                  action={
                    problem === "empty"
                      ? undefined
                      : {
                          label: "Try again",
                          onPress: () => {
                            if (offline) void connection.retry();
                            ask();
                          },
                        }
                  }
                />
              </View>
            ) : null}
            {ai.suggestions.length ? (
              <ScrollView style={styles.people} keyboardShouldPersistTaps="always">
                {ai.suggestions.map((person) => (
                  <MenuRow
                    key={person.id}
                    icon={icons.mention}
                    label={person.name}
                    detail={detailOf(person)}
                    spokenLabel={["Mention " + person.name, detailOf(person)].filter(Boolean).join(", ")}
                    onPress={() => ai.choosePerson(person)}
                  />
                ))}
              </ScrollView>
            ) : null}
            <QuestionBar
              ref={field}
              value={draft}
              selection={ai.selection}
              waiting={pending}
              onChangeText={ai.change}
              onSelect={ai.select}
              onSend={ask}
              onStop={ai.stop}
            />
          </>
        }
      >
        <ScrollView
          ref={list}
          style={styles.fill}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {talking ? null : (
            <Text accessibilityRole="header" style={styles.greeting}>
              {firstName ? `What do you want to know, ${firstName}?` : "What do you want to know?"}
            </Text>
          )}
          {onChooseProject ? (
            <FilterChip
              label={about}
              icon={icons.projects}
              spokenLabel={`Ask about: ${about}. Change`}
              onPress={() => onChooseProject(talking)}
              testID="ask-ai-project"
            />
          ) : null}
          {talking ? (
            turns.map((turn, index) => (
              <View
                key={turn.id}
                style={styles.turn}
                onLayout={({ nativeEvent: { layout } }) => {
                  // The last question stands at the top, so a long answer is read from its start
                  if (index === turns.length - 1) list.current?.scrollTo({ y: layout.y, animated: false });
                }}
              >
                <View accessible accessibilityLabel={"You asked: " + turn.question} style={styles.question}>
                  <Text style={styles.words}>{turn.question}</Text>
                </View>
                {turn.reply ? (
                  <Reply
                    reply={turn.reply}
                    company={company}
                    onSource={ai.openSource}
                    onOpen={open}
                    onReport={() => {
                      setReported({ question: turn.question, answer: turn.reply?.answer ?? "" });
                      setReporting(true);
                    }}
                  />
                ) : pending ? (
                  <Card>
                    <Loading label="Looking for the answer" />
                  </Card>
                ) : null}
              </View>
            ))
          ) : (
            <View style={styles.offers}>
              {suggestedQuestions({ role, project: !!projectId }).map((question) => (
                <Button key={question} label={question} icon={icons.askAi} onPress={() => void ai.send(question)} />
              ))}
              <Text style={styles.hint}>Write @ to name a person.</Text>
            </View>
          )}
        </ScrollView>
      </PageFrame>
      <ReportSheet
        open={reporting}
        company={company}
        target={{ kind: "ai_answer", text: `Question: ${reported.question}\n\nAnswer: ${reported.answer}` }}
        title="Report this answer"
        intro="The founder, the CEO and the administrators of your company see the question, the answer and your report."
        onClose={() => setReporting(false)}
      />
      {accessIsSure ? (
        <SourceSheet
          source={ai.source}
          onClose={ai.closeSource}
          onRetry={(id) => void ai.openSource(id)}
          onOpenTask={openTask}
        />
      ) : null}
    </>
  );
}

type ReplyProps = {
  reply: Answer;
  company: string;
  onSource: (taskId: string) => void;
  onOpen: (link: DestinationLink) => void;
  onReport: () => void;
};

// The words of the AI go only into Text: an address in them is not a link and nothing in them runs.
function Reply({ reply, company, onSource, onOpen, onReport }: ReplyProps) {
  const links = (reply.destinations ?? []).flatMap((destination) => destinationLink(destination, company) ?? []);
  return (
    <Card flush>
      <View style={styles.answer}>
        <Text accessibilityLiveRegion="polite" style={styles.words}>
          {reply.answer}
        </Text>
      </View>
      {reply.sources?.length ? (
        <View>
          <Text accessibilityRole="header" style={styles.sources}>
            Sources
          </Text>
          {reply.sources.map(({ taskId, label, detail }, index) => (
            <ListRow
              key={taskId}
              first={index === 0}
              title={label}
              second={sourceWords(detail)}
              spokenLabel={["Source: " + label, sourceWords(detail)].filter(Boolean).join(", ")}
              onPress={() => onSource(taskId)}
            />
          ))}
        </View>
      ) : null}
      {links.length ? (
        <View style={styles.links}>
          {links.map((link, index) => (
            <Button key={index} label={link.label} onPress={() => onOpen(link)} />
          ))}
        </View>
      ) : null}
      <TextButton
        label="Report"
        spokenLabel="Report this answer"
        onPress={onReport}
        style={styles.report}
        testID="ask-ai-report"
      />
    </Card>
  );
}

type QuestionBarProps = Pick<TextInputProps, "value" | "selection" | "onChangeText"> & {
  ref: Ref<TextInputInstance>;
  waiting: boolean; // the answer is on its way: the button stops it
  onSelect: (range: { start: number; end: number }) => void;
  onSend: () => void;
  onStop: () => void;
};

const LINES = 5; // then the text scrolls inside the field

function QuestionBar({ ref, waiting, onSelect, onSend, onStop, ...input }: QuestionBarProps) {
  const { bottom } = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const { scale } = useTextSize();
  // One button for both, so that a fast second tap on Ask does not stop the question
  const press = usePressOnce(waiting ? onStop : onSend);
  const Icon = waiting ? icons.stop : icons.send;
  return (
    <View style={[styles.bar, { paddingBottom: keyboardOpen ? space.sm : Math.max(bottom, space.block) }]}>
      <TextInput
        {...input}
        ref={ref}
        multiline
        submitBehavior="submit"
        returnKeyType="send"
        onSubmitEditing={onSend}
        maxLength={QUESTION_LIMIT}
        editable={!waiting}
        onSelectionChange={({ nativeEvent }) => onSelect(nativeEvent.selection)}
        placeholder="Ask a question"
        placeholderTextColor={color.sub}
        accessibilityLabel="Ask a question"
        accessibilityHint="Write @ to name a person."
        testID="ask-ai-question"
        style={[styles.input, { maxHeight: LINES * text.body.lineHeight * Math.max(scale, 1) + 2 * space.wide }]}
      />
      <Pressable
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={waiting ? "Stop" : "Ask"}
        testID="ask-ai-send"
        style={({ pressed }) => [styles.send, pressed && styles.sendPressed]}
      >
        <Icon size={size.topBarIcon} color={color.onOrange} strokeWidth={stroke.icon} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: space.lg, gap: space.md, flexGrow: 1 },
  greeting: { ...text.sheetTitle, color: color.ink },
  offers: { gap: space.sm, marginTop: space.snug },
  hint: { ...text.meta, color: color.sub, marginTop: space.xs },
  turn: { gap: space.sm, marginBottom: space.sm },
  question: {
    alignSelf: "flex-end",
    maxWidth: "92%",
    backgroundColor: color.soft,
    borderRadius: radius.card,
    borderBottomRightRadius: radius.bubbleCorner,
    padding: space.md,
  },
  words: { ...text.body, color: color.ink },
  answer: { padding: space.lg },
  report: { alignSelf: "flex-start", marginHorizontal: space.lg },
  sources: { ...text.metaStrong, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.sm },
  links: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, padding: space.lg },
  problem: { padding: space.md, backgroundColor: color.card },
  // About three names. More of them scroll, so that the keyboard leaves room for the question
  people: { flexGrow: 0, maxHeight: 3 * size.menuRow, backgroundColor: color.card },
  bar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.sm,
    paddingTop: space.sm,
    paddingHorizontal: space.sm,
    backgroundColor: color.bar,
  },
  input: {
    ...text.body,
    flex: 1,
    minWidth: 0,
    minHeight: size.composer,
    paddingVertical: space.wide,
    paddingHorizontal: space.lg + space.xxs, // 18 in the design
    borderRadius: radius.composer,
    backgroundColor: color.card,
    color: color.ink,
  },
  send: {
    width: size.composer,
    height: size.composer,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.orange,
  },
  sendPressed: { backgroundColor: color.orangePressed },
});
