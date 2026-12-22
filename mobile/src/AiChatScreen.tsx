import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import { router, type Href } from "expo-router";
import { Keyboard, ScrollView, StyleSheet } from "react-native";
import { Pressable, Text, TextInput, Box } from "./GluestackUI";
import { client, companyNetworkMessage, NativeApiError } from "./client";
import { Action, Sheet, ui } from "./ConnectUI";
import { useExecutionRead, type ExecutionProject } from "./execution";
import KeyboardFrame from "./KeyboardFrame";
import { StatusNotice, mobileUI } from "./MobileUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import { ReportChoice } from "./ReportControls";
import { ReportQuestionResultView } from "./ReportQuestionResultView";
import type { ReportQuestionResult } from "./reportQuestions";
import { useReportQuestionCapabilities } from "./useReportQuestionCapabilities";
import { useDeviceOffline } from "./useDeviceOffline";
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
const offlineMessage = "You’re offline. Turn on Wi-Fi or mobile data to use AI Chat.";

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
  const offline = useDeviceOffline();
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
  const projectError = projects.error ? (
    <StatusNotice
      tone="error"
      action={<Action title="Retry projects" onPress={projects.retry} />}
    >
      Could not load projects for AI Chat.
    </StatusNotice>
  ) : null;

  return (
    <Page scroll={false} safeBottom showCompanyHeader={false}>
      <KeyboardFrame>
        <Box style={s.screen}>
          {scope && enabled && !loading && !error ? (
            <Conversation
              key={capabilityScope + ":" + scope.id}
              company={w.company}
              projectId={scope.id}
              people={w.work?.people ?? []}
              scopePicker={scopePicker}
              projectError={projectError}
              onClose={onClose}
              offline={offline}
            />
          ) : (
            <>
              <ChatHeader onClose={onClose} />
              {offline ? (
                <StatusNotice>{offlineMessage}</StatusNotice>
              ) : loading ? (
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
                  {projectError}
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
        </Box>
      </KeyboardFrame>
    </Page>
  );
}

function ChatHeader({
  onClose,
  onNewChat,
  newChatDisabled,
}: {
  onClose: () => void;
  onNewChat?: () => void;
  newChatDisabled?: boolean;
}) {
  return (
    <Box style={s.header}>
      <Text accessibilityRole="header" style={s.heading}>AI Chat</Text>
      <Box style={s.headerActions}>
        {onNewChat && (
          <Action
            title="New chat"
            quiet
            style={s.headerAction}
            disabled={newChatDisabled}
            onPress={onNewChat}
          />
        )}
        <Action variant="tertiary" title="Close" style={s.headerAction} onPress={onClose} />
      </Box>
    </Box>
  );
}

function Conversation({
  company,
  projectId,
  people,
  scopePicker,
  projectError,
  onClose,
  offline,
}: {
  company: string;
  projectId: string;
  people: Person[];
  scopePicker: ReactNode;
  projectError: ReactNode;
  onClose: () => void;
  offline: boolean;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [caret, setCaret] = useState<number>();
  const [selection, setSelection] = useState<{ start: number; end: number }>();
  const [person, setPerson] = useState<Person>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [focused, setFocused] = useState(false);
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
    if (!question || request.current || offline) return;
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
    } catch (failure) {
      if (abort.signal.aborted) return;
      setTurns((current) => current.filter((turn) => turn.id !== id));
      setDraft(question);
      setPerson(person);
      setError(failure instanceof NativeApiError && failure.code === "network"
        ? companyNetworkMessage
        : "Could not read Workspace records. Try again.");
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
    } catch (failure) {
      if (!abort.signal.aborted)
        setSource({
          id,
          error: failure instanceof NativeApiError && failure.code === "network"
            ? companyNetworkMessage
            : "This task source is unavailable.",
        });
    }
  }

  function openTask(id: string) {
    router.replace({ pathname: "/task/[id]", params: { id, company } });
  }

  return (
    <Box style={s.conversation}>
      <ChatHeader
        onClose={onClose}
        newChatDisabled={!turns.length && !draft && !error}
        onNewChat={() => {
          stop();
          setTurns([]);
          setDraft("");
          setCaret(undefined);
          setPerson(undefined);
          setError("");
          context.current = undefined;
        }}
      />
      {scopePicker}
      <ScrollView
        ref={history}
        style={s.history}
        contentContainerStyle={s.turns}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
      >
        {projectError}
        {!turns.length && (
          <Box style={s.intro}>
            <Text style={mobileUI.secondary}>
              {projectId
                ? "Ask about this project’s tasks, team, and deadlines."
                : "Ask about the work and records you can access."}
            </Text>
            <Text accessibilityRole="header" style={s.fieldLabel}>Suggested questions</Text>
            <Box style={s.suggestionsCard}>
              {(projectId ? projectExamples : workspaceExamples).map((example, index) => (
                <Pressable
                  key={example}
                  accessibilityRole="button"
                  accessibilityLabel={example}
                  accessibilityState={{ disabled: offline }}
                  disabled={offline}
                  onPress={() => void send(example)}
                  style={({ pressed }) => [
                    s.example,
                    index > 0 && s.divider,
                    pressed && s.sourcePressed,
                  ]}
                >
                  <Text style={[s.sourceTitle, offline && s.exampleDisabled]}>{example}</Text>
                </Pressable>
              ))}
            </Box>
          </Box>
        )}
        {turns.map((turn) => (
          <Box
            key={turn.id}
            style={s.turn}
            onLayout={({ nativeEvent: { layout } }) => {
              if (turn.id === turns.at(-1)?.id)
                history.current?.scrollTo({ y: layout.y, animated: false });
            }}
          >
            <Text style={[s.messageText, s.question]}>{turn.question}</Text>
            {turn.reply && (
              <Box style={s.answer}>
                <Text accessibilityLiveRegion="polite" style={s.messageText}>
                  {turn.reply.answer}
                </Text>
                {!!turn.reply.sources?.length && (
                  <Box>
                    <Text accessibilityRole="header" style={s.sourcesTitle}>Task sources</Text>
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
                        <Box style={s.sourceBody}>
                          <Text style={s.sourceTitle}>{record.label}</Text>
                          <Text style={mobileUI.secondary}>
                            {record.detail}
                          </Text>
                        </Box>
                        <Text accessible={false} style={mobileUI.chevron}>
                          ›
                        </Text>
                      </Pressable>
                    ))}
                  </Box>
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
              </Box>
            )}
            {!turn.reply && pending && (
              <Box style={s.answer}>
                <Text accessibilityLiveRegion="polite" style={mobileUI.secondary}>
                  Checking Workspace records…
                </Text>
              </Box>
            )}
          </Box>
        ))}
      </ScrollView>
      <Box testID="ai-chat-composer" style={s.composer}>
        {offline ? (
          <StatusNotice>{offlineMessage}</StatusNotice>
        ) : !!error && <StatusNotice tone="error">{error}</StatusNotice>}
        {suggestions.length > 0 && (
          <ScrollView
            style={s.suggestions}
            keyboardShouldPersistTaps="always"
            showsVerticalScrollIndicator={false}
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
        <Box style={s.composerLabel}>
          <Text style={s.fieldLabel}>Question</Text>
          <Text style={mobileUI.secondary}>Use @ to mention a person</Text>
        </Box>
        <Box style={s.composerRow}>
          <TextInput
            accessibilityLabel="Question"
            accessibilityHint="Use @ to mention a person."
            placeholder={projectId ? "Ask about this project" : "Ask Workspace"}
            placeholderTextColor={colors.secondary}
            multiline
            maxLength={500}
            value={draft}
            editable={!pending}
            selection={selection}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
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
            style={[ui.input, s.input, focused && s.inputFocused]}
            testID="ai-chat-question"
          />
          {pending ? (
            <Action title="Stop" style={s.sendAction} onPress={stop} />
          ) : (
            <Action
              title="Ask"
              testID="ai-chat-ask"
              primary
              style={s.sendAction}
              disabled={offline || !draft.trim()}
              onPress={() => void send(draft)}
            />
          )}
        </Box>
      </Box>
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
    </Box>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, minHeight: 0, paddingTop: space.sm, gap: space.sm },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  heading: {
    flexGrow: 1,
    flexShrink: 1,
    fontSize: typeScale.heading,
    lineHeight: leading.heading,
    fontWeight: "700",
    color: colors.text,
  },
  headerActions: {
    minWidth: 0,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  headerAction: { paddingHorizontal: space.sm },
  conversation: { flex: 1, minHeight: 0, gap: space.sm },
  history: { flex: 1, minHeight: 0, borderTopWidth: 1, borderTopColor: colors.border },
  turns: { paddingVertical: space.md, gap: space.lg },
  intro: { gap: space.md },
  suggestionsCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
    overflow: "hidden",
  },
  example: {
    justifyContent: "center",
    minHeight: metrics.touch,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  exampleDisabled: { color: colors.disabled },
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
    borderBottomRightRadius: space.xs,
    padding: space.md,
    backgroundColor: colors.accentSoft,
  },
  answer: {
    gap: space.md,
    borderRadius: metrics.radius,
    borderWidth: 1,
    borderColor: colors.border,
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
    gap: space.sm,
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
    alignItems: "flex-end",
    gap: space.sm,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: metrics.input,
    maxHeight: 104,
    marginVertical: 0,
    textAlignVertical: "top",
  },
  inputFocused: { borderColor: colors.focus },
  sendAction: { maxWidth: "40%", paddingHorizontal: space.md },
  suggestions: { maxHeight: 112 },
});
