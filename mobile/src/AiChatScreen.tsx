import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import { router, type Href } from "expo-router";
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { client } from "./client";
import { Action, Sheet, ui } from "./ConnectUI";
import { useExecutionRead, type ExecutionProject } from "./execution";
import KeyboardFrame from "./KeyboardFrame";
import { StatusNotice, mobileUI } from "./MobileUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import { ReportChoice } from "./ReportControls";
import { ReportQuestionResultView } from "./ReportQuestionResultView";
import type { ReportQuestionResult } from "./reportQuestions";
import { useReportQuestionCapabilities } from "./useReportQuestionCapabilities";
import { Page, useWorkspace, type Person } from "./Workspace";

interface Answer {
  state: "answered" | "clarify";
  answer: string;
  context?: string;
  sources?: { taskId: string; label: string; detail: string }[];
  destinations?: Destination[];
}

interface Destination {
  view: string;
  label: string;
  projectId?: string;
  expenseId?: string;
  create?: boolean;
}

interface Turn {
  id: number;
  question: string;
  reply?: Answer;
}

const workspaceExamples = [
  "Which tasks are overdue?",
  "What should I do today?",
  "How are our goals doing?",
];
const projectExamples = [
  "Who is working on this project?",
  "Which tasks are pending?",
  "What is overdue?",
];

const destinationRoutes: Readonly<Record<string, string>> = {
  overview: "/overview",
  tasks: "/(tabs)/work",
  "my-work": "/(tabs)/work",
  projects: "/projects",
  requests: "/team-requests",
  calendar: "/calendar",
  workload: "/workload",
  goals: "/goals",
  finance: "/finance",
  reports: "/reports",
  people: "/people",
  inbox: "/(tabs)/inbox",
  connect: "/(tabs)/chats",
  settings: "/account",
};

function destinationHref(
  destination: Destination,
  company: string,
): Href | undefined {
  if (destination.view === "projects" && destination.projectId)
    return {
      pathname: "/project/[id]",
      params: { id: destination.projectId, company },
    };
  if (destination.view === "finance" && destination.expenseId)
    return {
      pathname: "/expense/[id]",
      params: { id: destination.expenseId, company },
    };
  if (destination.view === "tasks" && destination.create)
    return { pathname: "/(tabs)/work", params: { company, create: "1" } };
  if (!Object.hasOwn(destinationRoutes, destination.view)) return;
  return {
    pathname: destinationRoutes[destination.view],
    params: { company },
  } as Href;
}

function normalizedName(name: string) {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

function mentionAt(text: string, caret: number) {
  const token = /(?:^|[\s([{])@([\p{L}\p{M} .'’-]{0,120})$/u.exec(
    text.slice(0, caret),
  );
  if (!token) return;
  return {
    start: text.lastIndexOf("@", caret - 1),
    end:
      caret + (text.slice(caret).match(/^[\p{L}\p{M}'’.-]+/u)?.[0].length ?? 0),
    query: normalizedName(token[1].trim()),
  };
}

function includesMention(question: string, person: Person) {
  const label = `@${person.name}`;
  const start = question.indexOf(label);
  if (start < 0) return false;
  const after = question.slice(start + label.length);
  return !after || /^[\s.,!?:;)}\]]|^['’]s\b/u.test(after);
}

export default function AiChatScreen({
  initialProject,
  onClose,
}: {
  initialProject?: string;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const [projectId, setProjectId] = useState(initialProject ?? "");
  const {
    capabilities,
    scope: capabilityScope,
    loading,
    error,
    retry,
  } = useReportQuestionCapabilities();
  const projects = useExecutionRead<{ projects: ExecutionProject[] }>(
    "/projects",
    capabilities?.projectChat === true,
  );
  const options = [
    ...(capabilities?.workspaceChat
      ? [{ id: "", name: "All visible work" }]
      : []),
    ...(capabilities?.projectChat ? (projects.data?.projects ?? []) : []),
  ];
  const scope = options.find((option) => option.id === projectId);
  const enabled = capabilities?.projectChat || capabilities?.workspaceChat;
  const scopePicker = (
    <ReportChoice
      label="Scope"
      value={projectId}
      options={options}
      onChange={setProjectId}
    />
  );

  return (
    <Page scroll={false} safeBottom showCompanyHeader={false}>
      <KeyboardFrame>
        <View style={s.screen}>
          <View style={s.header}>
            <Text
              accessibilityRole="header"
              style={[mobileUI.heading, s.heading]}
            >
              AI Chat
            </Text>
            <Action title="Close" onPress={onClose} />
          </View>
          {loading ? (
            <StatusNotice>Checking AI Chat availability…</StatusNotice>
          ) : error ? (
            <StatusNotice
              tone="error"
              action={<Action title="Try again" onPress={retry} />}
            >
              {error}
            </StatusNotice>
          ) : !enabled ? (
            <StatusNotice>
              AI Chat is unavailable on this Workspace server.
            </StatusNotice>
          ) : (
            <>
              {projects.error && (
                <StatusNotice
                  tone="error"
                  action={
                    <Action title="Retry projects" onPress={projects.retry} />
                  }
                >
                  Could not load projects for AI Chat.
                </StatusNotice>
              )}
              {scope ? (
                <Conversation
                  key={capabilityScope + ":" + scope.id}
                  company={w.company}
                  projectId={scope.id}
                  people={w.work?.people ?? []}
                  scopePicker={scopePicker}
                />
              ) : (
                <>
                  {scopePicker}
                  <StatusNotice>
                    {projectId &&
                    capabilities?.projectChat &&
                    !projects.data &&
                    !projects.error
                      ? "Checking current project access…"
                      : "Choose a visible scope to ask a question."}
                  </StatusNotice>
                </>
              )}
            </>
          )}
        </View>
      </KeyboardFrame>
    </Page>
  );
}

function Conversation({
  company,
  projectId,
  people,
  scopePicker,
}: {
  company: string;
  projectId: string;
  people: Person[];
  scopePicker: ReactNode;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [caret, setCaret] = useState<number>();
  const [selection, setSelection] = useState<{ start: number; end: number }>();
  const [person, setPerson] = useState<Person>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState<{
    id: string;
    result?: ReportQuestionResult;
    error?: string;
  }>();
  const request = useRef<AbortController | null>(null);
  const sourceRequest = useRef<AbortController | null>(null);
  const context = useRef<string | undefined>(undefined);
  const nextTurn = useRef(0);
  const history = useRef<ComponentRef<typeof ScrollView>>(null);
  const mention = caret !== undefined && mentionAt(draft, caret);
  const suggestions =
    mention && !pending && !(person && includesMention(draft, person))
      ? people
          .filter(
            (candidate) =>
              candidate.active &&
              candidate.name &&
              normalizedName(candidate.name).includes(mention.query),
          )
          .slice(0, 5)
      : [];

  useEffect(
    () => () => {
      request.current?.abort();
      sourceRequest.current?.abort();
    },
    [],
  );

  function selectPerson(selected: Person) {
    if (!mention) return;
    const suffix = draft.slice(mention.end);
    const separator = !suffix || !/^[\s.,!?:;)}\]]/u.test(suffix) ? " " : "";
    const insert = `@${selected.name}${separator}`;
    const text = draft.slice(0, mention.start) + insert + suffix;
    if (text.length > 500) return;
    const position = mention.start + insert.length;
    setDraft(text);
    setCaret(undefined);
    setPerson(selected);
    setSelection({ start: position, end: position });
  }

  function stop() {
    request.current?.abort();
    request.current = null;
    const last = turns.at(-1);
    if (last && !last.reply) setDraft(last.question);
    setTurns((current) => current.filter((turn) => turn.reply));
    setPending(false);
  }

  async function send(text: string) {
    const question = text.trim().replace(/\r\n?|\n/g, " ");
    if (!question || request.current) return;
    const id = ++nextTurn.current;
    const abort = new AbortController();
    request.current = abort;
    setPending(true);
    setError("");
    setDraft("");
    setCaret(undefined);
    setPerson(undefined);
    Keyboard.dismiss();
    setTurns((current) => [...current.slice(-29), { id, question }]);
    try {
      const reply = await client.requestReportQuestion<Answer>(
        company,
        projectId ? `/projects/${encodeURIComponent(projectId)}/chat` : "/chat",
        "POST",
        {
          question,
          ...(context.current && { context: context.current }),
          ...(person &&
            includesMention(question, person) && { personId: person.id }),
        },
        abort.signal,
      );
      if (abort.signal.aborted) return;
      context.current = reply.context;
      setTurns((current) =>
        current.map((turn) => (turn.id === id ? { ...turn, reply } : turn)),
      );
    } catch {
      if (abort.signal.aborted) return;
      setTurns((current) => current.filter((turn) => turn.id !== id));
      setDraft(question);
      setError("Could not read Workspace records. Try again.");
    } finally {
      if (request.current === abort) {
        request.current = null;
        setPending(false);
      }
    }
  }

  async function openSource(id: string) {
    Keyboard.dismiss();
    sourceRequest.current?.abort();
    const abort = new AbortController();
    sourceRequest.current = abort;
    setSource({ id });
    try {
      const result = await client.requestReportQuestion<ReportQuestionResult>(
        company,
        "/reports/questions",
        "POST",
        { intent: "task_detail", filters: { taskId: id } },
        abort.signal,
      );
      if (!abort.signal.aborted) setSource({ id, result });
    } catch {
      if (!abort.signal.aborted)
        setSource({ id, error: "This task source is unavailable." });
    }
  }

  function openTask(id: string) {
    router.replace({ pathname: "/task/[id]", params: { id, company } });
  }

  return (
    <View style={s.conversation}>
      <View style={s.toolbar}>
        <View style={s.scope}>{scopePicker}</View>
        <Action
          title="New chat"
          quiet
          disabled={!turns.length && !draft && !error}
          onPress={() => {
            stop();
            setTurns([]);
            setDraft("");
            setCaret(undefined);
            setPerson(undefined);
            setError("");
            context.current = undefined;
          }}
        />
      </View>
      <ScrollView
        ref={history}
        style={s.history}
        contentContainerStyle={s.turns}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {!turns.length && (
          <View style={s.intro}>
            <Text style={s.messageText}>
              {projectId
                ? "Ask about this project’s tasks, team, and deadlines."
                : "Ask about the work and records you can access."}
            </Text>
            {(projectId ? projectExamples : workspaceExamples).map(
              (example) => (
                <Action
                  key={example}
                  title={example}
                  onPress={() => void send(example)}
                />
              ),
            )}
          </View>
        )}
        {turns.map((turn) => (
          <View
            key={turn.id}
            style={s.turn}
            onLayout={({ nativeEvent: { layout } }) => {
              if (turn.id === turns.at(-1)?.id)
                history.current?.scrollTo({ y: layout.y, animated: false });
            }}
          >
            <Text style={[s.messageText, s.question]}>{turn.question}</Text>
            {turn.reply && (
              <View style={s.answer}>
                <Text accessibilityLiveRegion="polite" style={s.messageText}>
                  {turn.reply.answer}
                </Text>
                {!!turn.reply.sources?.length && (
                  <View>
                    <Text style={s.sourcesTitle}>Task sources</Text>
                    {turn.reply.sources.map((record) => (
                      <Pressable
                        key={record.taskId}
                        accessibilityRole="button"
                        accessibilityLabel={record.label}
                        accessibilityHint={record.detail}
                        onPress={() => void openSource(record.taskId)}
                        style={({ pressed }) => [
                          s.source,
                          pressed && s.sourcePressed,
                        ]}
                      >
                        <View style={s.sourceBody}>
                          <Text style={s.sourceTitle}>{record.label}</Text>
                          <Text style={mobileUI.secondary}>
                            {record.detail}
                          </Text>
                        </View>
                        <Text accessible={false} style={mobileUI.chevron}>
                          ›
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                {turn.reply.destinations?.map((destination, index) => {
                  const target = destinationHref(destination, company);
                  return target ? (
                    <Action
                      key={index}
                      title={destination.label}
                      onPress={() => router.replace(target)}
                    />
                  ) : null;
                })}
              </View>
            )}
          </View>
        ))}
        {pending && <StatusNotice>Checking Workspace records…</StatusNotice>}
        {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      </ScrollView>
      <View style={s.composer}>
        {suggestions.length > 0 && (
          <ScrollView
            style={s.suggestions}
            keyboardShouldPersistTaps="always"
            nestedScrollEnabled
          >
            {suggestions.map((candidate) => (
              <Action
                key={candidate.id}
                title={candidate.name}
                accessibilityLabel={`Mention ${candidate.name}`}
                onPress={() => selectPerson(candidate)}
              />
            ))}
          </ScrollView>
        )}
        <View style={s.composerLabel}>
          <Text style={s.fieldLabel}>Question</Text>
          <Text style={mobileUI.secondary}>Use @ to mention a person</Text>
        </View>
        <View style={s.composerRow}>
          <TextInput
            accessibilityLabel="Question"
            placeholder={projectId ? "Ask about this project" : "Ask Workspace"}
            placeholderTextColor={colors.secondary}
            multiline
            maxLength={500}
            value={draft}
            editable={!pending}
            selection={selection}
            onSelectionChange={({ nativeEvent: { selection: range } }) => {
              setSelection(undefined);
              setCaret(range.start === range.end ? range.end : undefined);
            }}
            onChangeText={(text) => {
              setDraft(text);
              if (caret === undefined || caret === draft.length)
                setCaret(text.length);
              if (person && !includesMention(text, person))
                setPerson(undefined);
            }}
            style={[ui.input, s.input]}
            testID="ai-chat-question"
          />
          {pending ? (
            <Action title="Stop" onPress={stop} />
          ) : (
            <Action
              title="Ask"
              testID="ai-chat-ask"
              primary
              disabled={!draft.trim()}
              onPress={() => void send(draft)}
            />
          )}
        </View>
      </View>
      {source && (
        <Sheet
          title="Task source"
          keyboard={false}
          onClose={() => {
            sourceRequest.current?.abort();
            setSource(undefined);
          }}
        >
          {source.result ? (
            <ReportQuestionResultView
              result={source.result}
              onOpenTask={openTask}
            />
          ) : source.error ? (
            <StatusNotice tone="error">{source.error}</StatusNotice>
          ) : (
            <StatusNotice>Checking current task access…</StatusNotice>
          )}
        </Sheet>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, paddingTop: space.sm, gap: space.sm },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  heading: { flex: 1, minWidth: 0 },
  conversation: { flex: 1, minHeight: 0, gap: space.sm },
  toolbar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
  },
  scope: { flexGrow: 1, flexBasis: 150, minWidth: 0 },
  history: {
    flex: 1,
    backgroundColor: colors.canvas,
    borderRadius: metrics.radius,
  },
  turns: { padding: space.md, gap: space.lg },
  intro: { gap: space.sm },
  turn: { gap: space.sm },
  messageText: {
    fontSize: typeScale.body,
    lineHeight: leading.body,
    color: colors.text,
  },
  question: {
    alignSelf: "flex-end",
    maxWidth: "92%",
    borderRadius: metrics.radius,
    padding: space.md,
    backgroundColor: colors.accentSoft,
  },
  answer: {
    gap: space.md,
    borderRadius: metrics.radius,
    padding: space.md,
    backgroundColor: colors.surface,
  },
  sourcesTitle: {
    color: colors.secondary,
    fontSize: typeScale.support,
    fontWeight: "600",
    marginBottom: space.xs,
  },
  source: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: metrics.touch,
    gap: space.sm,
    paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  sourceBody: { flex: 1, minWidth: 0, gap: space.xs },
  sourceTitle: {
    color: colors.accent,
    fontWeight: "600",
    fontSize: typeScale.body,
    lineHeight: leading.body,
  },
  sourcePressed: { backgroundColor: colors.accentSoft },
  composer: {
    gap: space.xs,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  composerLabel: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: space.xs,
  },
  fieldLabel: {
    color: colors.text,
    fontSize: typeScale.support,
    fontWeight: "600",
    lineHeight: leading.support,
  },
  composerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    gap: space.sm,
  },
  input: {
    flexGrow: 1,
    flexBasis: 180,
    minHeight: metrics.input,
    maxHeight: 104,
    textAlignVertical: "top",
  },
  suggestions: { maxHeight: 144 },
});
