import { FieldGroup } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUp,
  ArrowUpRight,
  LoaderCircle,
  MessageCircle,
  Sparkles,
  Square,
  SquarePen,
} from 'lucide-react';
import { request } from '../data/api';
import {
  type ReportQuestionCapabilities,
  type ReportQuestionResult,
  runReportQuestion,
} from '../data/reportQuestions';
import type { Person, View, WorkspaceData } from '../types';
import { ErrorMessage, Modal } from './UI';
import { TaskSourceDialog } from './ReportQuestions';
import '../styles/project-chat.css';

type Answer = {
  state: 'answered' | 'clarify';
  answer: string;
  context?: string;
  sources?: { taskId: string; label: string; detail: string }[];
  destinations?: ChatDestination[];
};

export type ChatDestination = {
  view: View;
  label: string;
  projectId?: string;
  expenseId?: string;
  create?: boolean;
};

const examples = ['Which tasks are pending?', 'What is overdue?', 'Which tasks are blocked?'];
const workspaceExamples = [
  'Which tasks are overdue?',
  'What should I do today?',
  'How are our goals doing?',
];

function mentionAt(text: string, caret: number | null) {
  if (caret === null) return;
  const before = text.slice(0, caret);
  const token = /(?:^|[\s([{])@([\p{L}\p{M} .'’-]{0,120})$/u.exec(before);
  if (!token) return;
  return {
    start: before.lastIndexOf('@'),
    end: caret + (text.slice(caret).match(/^[\p{L}\p{M}'’.-]+/u)?.[0].length ?? 0),
    query: token[1].trim(),
  };
}

function hasPersonMention(text: string, person: Person) {
  const label = `@${person.name}`;
  const start = text.indexOf(label);
  if (start < 0) return false;
  const after = text.slice(start + label.length);
  return !after || /^[\s.,!?:;)}\]]|^['’]s\b/u.test(after);
}

function normalizedName(name: string) {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

export function WorkspaceChatLauncher({
  data,
  currentProjectId,
  scope,
  onDestination,
}: {
  data: WorkspaceData;
  currentProjectId?: string;
  scope: string;
  onDestination: (destination: ChatDestination) => void;
}) {
  const [open, setOpen] = useState(false);
  const [project, setProject] = useState('');
  const selected = data.projects.find((item) => item.id === project);
  const capabilities = useQuery({
    queryKey: ['workspace', scope, 'report-question-capabilities'],
    enabled: open,
    retry: false,
    queryFn: ({ signal }) =>
      request<ReportQuestionCapabilities>(
        `/companies/${encodeURIComponent(data.company.id)}/reports/questions/capabilities`,
        { signal },
      ),
  });
  const frame = (children: ReactNode, dismissSuggestions?: () => boolean) => (
    <Modal
      title="Workspace chat"
      description="Ask about work and records you can access."
      className="workspace-chat-dialog"
      open={open}
      onClose={() => setOpen(false)}
      onEscapeKeyDown={(event) => {
        if (dismissSuggestions?.()) event.preventDefault();
      }}
      wide
    >
      <div className="workspace-chat-body">{children}</div>
    </Modal>
  );
  return (
    <>
      <Button
        type="button"
        className="icon-button workspace-chat-launcher"
        aria-label="AI Chat"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-tooltip="AI Chat"
        onClick={() => {
          setProject(currentProjectId ?? '');
          setOpen(true);
        }}
      >
        <Sparkles size={18} aria-hidden="true" />
        <span>AI Chat</span>
      </Button>
      {open &&
        (capabilities.data?.workspaceChat ? (
          <Conversation
            key={selected?.id ?? 'workspace'}
            companyId={data.company.id}
            directory={data}
            projectId={selected?.id}
            frame={frame}
            header={
              <ProjectSelector
                data={data}
                project={selected?.id ?? ''}
                onChange={setProject}
                workspace
              />
            }
            onDestination={(destination) => {
              setOpen(false);
              onDestination(destination);
            }}
          />
        ) : (
          frame(
            capabilities.isPending ? (
              <p role="status">Checking chat availability…</p>
            ) : (
              <p role={capabilities.isError ? 'alert' : undefined}>
                {capabilities.isError
                  ? 'Could not connect to Workspace chat.'
                  : 'Workspace chat is unavailable on this server.'}
              </p>
            ),
          )
        ))}
    </>
  );
}

export default function ProjectChat({ data }: { data: WorkspaceData }) {
  const [project, setProject] = useState('');
  const selected = data.projects.find((item) => item.id === project);
  return (
    <div className="page-content">
      <Card as="section" className="panel project-chat" aria-label="Project chat">
        <div className="project-chat-header">
          <div className="project-chat-title">
            <MessageCircle size={20} aria-hidden="true" />
            <h2>Project chat</h2>
          </div>
          <ProjectSelector data={data} project={selected?.id ?? ''} onChange={setProject} />
        </div>
        {selected ? (
          <Conversation
            key={selected.id}
            companyId={data.company.id}
            directory={data}
            projectId={selected.id}
          />
        ) : (
          <p className="project-chat-empty">
            {data.projects.length
              ? 'Choose a project to ask about its status, work, and deadlines.'
              : 'You have no visible projects in this workspace.'}
          </p>
        )}
      </Card>
    </div>
  );
}

function ProjectSelector({
  data,
  project,
  onChange,
  workspace = false,
}: {
  data: WorkspaceData;
  project: string;
  onChange: (project: string) => void;
  workspace?: boolean;
}) {
  return (
    <Label className="project-chat-scope">
      {workspace ? 'Scope' : 'Project'}
      <NativeSelect value={project} onChange={(event) => onChange(event.target.value)}>
        <NativeSelectOption value="">
          {workspace ? 'All visible work' : 'Choose a project'}
        </NativeSelectOption>
        {data.projects.map((item) => (
          <NativeSelectOption key={item.id} value={item.id}>
            {data.projects.some((other) => other.id !== item.id && other.name === item.name)
              ? `${item.name} · ${data.departments.find((d) => d.id === item.departmentId)?.name ?? item.id}`
              : item.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Label>
  );
}

function Conversation({
  companyId,
  directory,
  projectId,
  frame,
  header,
  onDestination,
}: {
  companyId: string;
  directory: Pick<WorkspaceData, 'people' | 'departments'>;
  projectId?: string;
  frame?: (children: ReactNode, dismissSuggestions?: () => boolean) => ReactNode;
  header?: ReactNode;
  onDestination?: (destination: ChatDestination) => void;
}) {
  const [messages, setMessages] = useState<
    { id: number; question: string; reply?: Answer; stopped?: boolean }[]
  >([]);
  const [draft, setDraft] = useState('');
  const [caret, setCaret] = useState<number | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [selectedPerson, setSelectedPerson] = useState<Person>();
  const suggestionsId = useId();
  const [pending, setPending] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState<{ result?: ReportQuestionResult; error?: string }>();
  const context = useRef<string | undefined>(undefined);
  const nextId = useRef(0);
  const pendingRequest = useRef<
    { controller: AbortController; id: number; text: string } | undefined
  >(undefined);
  const sourceRequest = useRef<AbortController | undefined>(undefined);
  const history = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const lastVisible = useRef<{ container: HTMLDivElement; id: number } | undefined>(undefined);
  const prompt = projectId ? 'Ask about this project' : 'Ask about Workspace';
  const mention = mentionAt(draft, caret);
  const suggestionsOpen =
    !!mention &&
    !(
      selectedPerson &&
      hasPersonMention(draft, selectedPerson) &&
      draft.slice(mention.start, caret ?? 0).startsWith(`@${selectedPerson.name}`)
    );
  const query = normalizedName(mention?.query ?? '');
  const people = suggestionsOpen
    ? directory.people
        .filter((person) => person.name && normalizedName(person.name).includes(query))
        .slice(0, 6)
    : [];
  const activeIndex = highlighted < people.length ? highlighted : 0;
  const activePerson = people[activeIndex];
  useEffect(
    () => () => {
      pendingRequest.current?.controller.abort();
      sourceRequest.current?.abort();
    },
    [],
  );
  useEffect(() => {
    const container = history.current;
    const id = messages.at(-1)?.id;
    if (!container || id === undefined) {
      lastVisible.current = undefined;
      return;
    }
    if (lastVisible.current?.id === id && lastVisible.current.container === container) return;
    const turn = container.lastElementChild;
    if (turn) {
      container.scrollTop +=
        turn.getBoundingClientRect().top - container.getBoundingClientRect().top - 12;
    }
    lastVisible.current = { container, id };
  }, [messages]);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setSlow(true), 4000);
    return () => window.clearTimeout(timer);
  }, [pending]);

  function stop() {
    const request = pendingRequest.current;
    if (!request) return;
    request.controller.abort();
    pendingRequest.current = undefined;
    setPending(false);
    setDraft((value) => (value.trim() ? value : request.text));
    setMessages((current) =>
      current.map((message) =>
        message.id === request.id ? { ...message, stopped: true } : message,
      ),
    );
    composer.current?.focus({ preventScroll: true });
  }

  function reset() {
    context.current = undefined;
    setMessages([]);
    setDraft('');
    setCaret(null);
    setSelectedPerson(undefined);
    setError('');
    composer.current?.focus({ preventScroll: true });
  }

  function dismissSuggestions() {
    if (!suggestionsOpen) return false;
    setCaret(null);
    return true;
  }

  function selectPerson(person: Person) {
    if (!mention) return;
    const suffix = draft.slice(mention.end);
    const label = `@${person.name}`;
    const separator = !suffix || !/^[\s.,!?:;)}\]]/u.test(suffix) ? ' ' : '';
    const value = draft.slice(0, mention.start) + label + separator + suffix;
    if (value.length > 500) return;
    const nextCaret = mention.start + label.length + separator.length;
    setDraft(value);
    setSelectedPerson(person);
    setCaret(null);
    composer.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => composer.current?.setSelectionRange(nextCaret, nextCaret));
  }

  async function send(question: string) {
    const text = question.trim();
    if (!text || pendingRequest.current) return;
    const id = ++nextId.current;
    const controller = new AbortController();
    pendingRequest.current = { controller, id, text };
    setDraft('');
    setCaret(null);
    setError('');
    setSlow(false);
    setPending(true);
    setMessages((current) => [...current.slice(-29), { id, question: text }]);
    try {
      const scope = projectId ? `/projects/${encodeURIComponent(projectId)}` : '';
      const reply = await request<Answer>(
        `/companies/${encodeURIComponent(companyId)}${scope}/chat`,
        {
          method: 'POST',
          body: {
            question: text.replace(/\r\n?|\n/g, ' '),
            ...(selectedPerson &&
              hasPersonMention(text, selectedPerson) && { personId: selectedPerson.id }),
            ...(context.current && { context: context.current }),
          },
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      context.current = reply.context;
      setMessages((current) =>
        current.map((message) => (message.id === id ? { ...message, reply } : message)),
      );
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(failure instanceof Error ? failure.message : 'Could not read Workspace records.');
      setDraft((value) => (value.trim() ? value : text));
      setMessages((current) => current.filter((message) => message.id !== id));
    } finally {
      if (!controller.signal.aborted) {
        pendingRequest.current = undefined;
        setPending(false);
      }
    }
  }

  async function openSource(id: string) {
    sourceRequest.current?.abort();
    const controller = new AbortController();
    sourceRequest.current = controller;
    setSource({});
    try {
      const result = await runReportQuestion(
        companyId,
        { intent: 'task_detail', filters: { taskId: id } },
        controller.signal,
      );
      if (!controller.signal.aborted) setSource({ result });
    } catch (failure) {
      if (!controller.signal.aborted)
        setSource({
          error: failure instanceof Error ? failure.message : 'Could not open this task.',
        });
    }
  }

  const newChat = (
    <Button
      className="button button-secondary button-small project-chat-reset"
      type="button"
      aria-label="New chat"
      title="New chat"
      onClick={reset}
      disabled={pending || (messages.length === 0 && !draft && !error)}
    >
      <SquarePen size={15} aria-hidden="true" /> <span>New chat</span>
    </Button>
  );
  const body = (
    <div className="project-chat-conversation">
      {header && (
        <div className="project-chat-toolbar">
          {header}
          {newChat}
        </div>
      )}
      <div
        className="project-chat-history"
        ref={history}
        role="log"
        aria-label={frame ? 'Workspace conversation' : 'Project conversation'}
      >
        {messages.length === 0 ? (
          <div className="project-chat-empty">
            <MessageCircle size={24} aria-hidden="true" className="project-chat-empty-icon" />
            <p className="project-chat-empty-title">What would you like to find?</p>
            <p>
              {projectId
                ? 'Ask about progress, tasks, or deadlines in this project.'
                : 'Ask about tasks, projects, goals, or finance.'}
            </p>
            <div className="project-chat-examples">
              {(projectId ? examples : workspaceExamples).map((question) => (
                <Button
                  variant="secondary"
                  size="workspace"
                  key={question}
                  type="button"
                  className="button button-secondary"
                  onClick={() => void send(question)}
                >
                  {question}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Button>
              ))}
            </div>
          </div>
        ) : (
          messages.map(({ id, question, reply, stopped }) => (
            <div className="project-chat-turn" key={id}>
              <p className="project-chat-user">
                <span className="sr-only">You: </span>
                {question}
              </p>
              {reply && (
                <div className="project-chat-answer">
                  <p className="project-chat-answer-label" aria-hidden="true">
                    Workspace
                  </p>
                  <p>
                    <span className="sr-only">{frame ? 'Workspace chat: ' : 'Project chat: '}</span>
                    {reply.answer}
                  </p>
                  {!!reply.sources?.length && (
                    <ul aria-label="Task sources">
                      {reply.sources.map((item) => (
                        <li key={item.taskId}>
                          <Button
                            type="button"
                            className="text-button"
                            onClick={() => void openSource(item.taskId)}
                          >
                            {item.label}
                          </Button>
                          <span>{item.detail}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!!reply.destinations?.length && onDestination && (
                    <div className="project-chat-destinations">
                      {reply.destinations.map((destination) => (
                        <Button
                          type="button"
                          className="button button-secondary button-small"
                          key={`${destination.view}/${destination.projectId ?? destination.expenseId ?? destination.label}`}
                          onClick={() => onDestination(destination)}
                        >
                          {destination.label}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {stopped && (
                <p className="project-chat-status" role="status">
                  Response stopped.
                </p>
              )}
              {pending && pendingRequest.current?.id === id && (
                <p className="project-chat-status" role="status">
                  <LoaderCircle size={16} aria-hidden="true" className="project-chat-spinner" />
                  {slow ? 'Still working on this question…' : 'Checking records…'}
                </p>
              )}
            </div>
          ))
        )}
      </div>
      <FieldGroup
        as="form"
        className="project-chat-form"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
          composer.current?.focus({ preventScroll: true });
        }}
      >
        <div className="project-chat-input">
          {suggestionsOpen &&
            (people.length ? (
              <ul
                className="project-chat-people"
                id={suggestionsId}
                role="listbox"
                aria-label="People suggestions"
              >
                {people.map((person, index) => {
                  const department = directory.departments.find(
                    ({ id }) => id === person.departmentId,
                  )?.name;
                  const description = [person.title, department].filter(Boolean).join(' · ');
                  return (
                    <li
                      key={person.id}
                      id={`${suggestionsId}-${index}`}
                      role="option"
                      aria-selected={activePerson?.id === person.id}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => selectPerson(person)}
                    >
                      <strong>{person.name}</strong>
                      {description && <span>{description}</span>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="project-chat-people project-chat-people-empty" role="status">
                No matching people.
              </p>
            ))}
          <Label>
            <span className="sr-only">{prompt}</span>
            <Textarea
              ref={composer}
              placeholder="Write a question…"
              value={draft}
              rows={2}
              enterKeyHint="send"
              maxLength={500}
              aria-autocomplete="list"
              aria-controls={people.length ? suggestionsId : undefined}
              aria-activedescendant={activePerson ? `${suggestionsId}-${activeIndex}` : undefined}
              onChange={(event) => {
                const { value, selectionStart, selectionEnd } = event.currentTarget;
                setDraft(value);
                setCaret(selectionStart === selectionEnd ? selectionEnd : null);
                setHighlighted(0);
                if (selectedPerson && !hasPersonMention(value, selectedPerson))
                  setSelectedPerson(undefined);
              }}
              onSelect={(event) => {
                const { selectionStart, selectionEnd } = event.currentTarget;
                setCaret(selectionStart === selectionEnd ? selectionEnd : null);
              }}
              onBlur={() => setCaret(null)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (suggestionsOpen && event.key === 'Escape') {
                  event.preventDefault();
                  dismissSuggestions();
                  return;
                }
                if (people.length && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                  event.preventDefault();
                  const step = event.key === 'ArrowDown' ? 1 : -1;
                  const index = (activeIndex + step + people.length) % people.length;
                  setHighlighted(index);
                  document
                    .getElementById(`${suggestionsId}-${index}`)
                    ?.scrollIntoView({ block: 'nearest' });
                  return;
                }
                if (
                  activePerson &&
                  !event.shiftKey &&
                  (event.key === 'Tab' || event.key === 'Enter')
                ) {
                  event.preventDefault();
                  selectPerson(activePerson);
                  return;
                }
                if (event.key !== 'Enter' || event.shiftKey) return;
                event.preventDefault();
                void send(draft);
              }}
            />
          </Label>
        </div>
        {pending ? (
          <Button
            key="stop"
            className="button button-secondary project-chat-send"
            type="button"
            onClick={(event) => {
              event.preventDefault();
              stop();
            }}
          >
            <Square size={14} aria-hidden="true" /> Stop
          </Button>
        ) : (
          <Button
            key="ask"
            className="button button-primary project-chat-send"
            type="submit"
            disabled={!draft.trim()}
          >
            <ArrowUp size={16} aria-hidden="true" /> Ask
          </Button>
        )}
        {!header && !!messages.length && newChat}
        <ErrorMessage error={error} />
      </FieldGroup>
    </div>
  );
  return (
    <>
      {frame ? frame(body, dismissSuggestions) : body}
      <TaskSourceDialog
        source={source}
        onSource={openSource}
        layer={frame ? 110 : 100}
        onClose={() => {
          sourceRequest.current?.abort();
          setSource(undefined);
        }}
      />
    </>
  );
}
