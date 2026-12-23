// M3-T05.1: one talk with the AI: send, stop, follow-up question, a person named with @, and the source of
// an answer. Used by the page Ask AI and by the old AiChatScreen.
//
// The talk is only in the memory of this component. Give the component a key that changes with the
// company, the person, the access and the project: then the old talk and its late answers are gone.
import { useEffect, useRef, useState } from "react";
import { Keyboard } from "react-native";
import { client, NativeApiError } from "../../client";
import type { ReportQuestionResult } from "../../reportQuestions";
import type { Person } from "../shell/workspaceTypes";
import type { Destination } from "./aiLinks";

export interface AnswerSource {
  taskId: string;
  label: string;
  detail: string;
}
export interface Answer {
  /** clarify: the server asks back. */
  state: "answered" | "clarify";
  answer: string;
  /** For the next question ("Which ones?"). The server takes it for 15 minutes. */
  context?: string;
  sources?: AnswerSource[];
  destinations?: Destination[];
}
export interface Turn {
  id: number;
  question: string;
  person?: Person;
  reply?: Answer;
}
/** empty: nothing was written. offline: nothing was sent. network: no answer came. failed: the server refused. */
export type AskProblem = "empty" | "offline" | "network" | "failed";

export interface OpenSource {
  id: string;
  result?: ReportQuestionResult;
  problem?: "network" | "failed";
}

export const QUESTION_LIMIT = 500;
const TURNS_KEPT = 30;
const PEOPLE_SHOWN = 5;

type Selection = { start: number; end: number };

const normalizedName = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** The name that is being written after an @, up to the cursor. */
function mentionAt(text: string, caret: number) {
  const token = /(?:^|[\s([{])@([\p{L}\p{M} .'’-]{0,120})$/u.exec(text.slice(0, caret));
  if (!token) return undefined;
  return {
    start: text.lastIndexOf("@", caret - 1),
    end: caret + (text.slice(caret).match(/^[\p{L}\p{M}'’.-]+/u)?.[0].length ?? 0),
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

const problemOf = (failure: unknown) =>
  failure instanceof NativeApiError && failure.code === "network" ? "network" : "failed";

export interface AskAIOptions {
  company: string;
  /** "": all the work that the person may see. */
  projectId: string;
  people: readonly Person[];
  /** The phone has no internet: nothing is sent and the question stays. */
  offline: boolean;
}

export function useAskAI({ company, projectId, people, offline }: AskAIOptions) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [caret, setCaret] = useState<number>();
  const [selection, setSelection] = useState<Selection>();
  const [person, setPerson] = useState<Person>();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<AskProblem>();
  const [source, setSource] = useState<OpenSource>();
  const request = useRef<AbortController | null>(null);
  const sourceRequest = useRef<AbortController | null>(null);
  const context = useRef<string | undefined>(undefined);
  const nextTurn = useRef(0);

  const mention = caret !== undefined ? mentionAt(draft, caret) : undefined;
  const suggestions =
    mention && !pending && !(person && includesMention(draft, person))
      ? people
          .filter(({ active, name }) => active && name && normalizedName(name).includes(mention.query))
          .slice(0, PEOPLE_SHOWN)
      : [];

  useEffect(
    () => () => {
      request.current?.abort();
      sourceRequest.current?.abort();
    },
    [],
  );

  function change(text: string) {
    setDraft(text);
    if (caret === undefined || caret === draft.length) setCaret(text.length);
    if (person && !includesMention(text, person)) setPerson(undefined);
  }

  function select(range: Selection) {
    setSelection(undefined);
    setCaret(range.start === range.end ? range.end : undefined);
  }

  function choosePerson(chosen: Person) {
    if (!mention) return;
    const suffix = draft.slice(mention.end);
    const separator = !suffix || !/^[\s.,!?:;)}\]]/u.test(suffix) ? " " : "";
    const insert = `@${chosen.name}${separator}`;
    const text = draft.slice(0, mention.start) + insert + suffix;
    if (text.length > QUESTION_LIMIT) return;
    const position = mention.start + insert.length;
    setDraft(text);
    setCaret(undefined);
    setPerson(chosen);
    setSelection({ start: position, end: position });
  }

  function stop() {
    request.current?.abort();
    request.current = null;
    const last = turns.at(-1);
    if (last && !last.reply) {
      setDraft(last.question);
      setPerson(last.person);
    }
    setTurns((current) => current.filter((turn) => turn.reply));
    setPending(false);
  }

  function newChat() {
    stop();
    setTurns([]);
    setDraft("");
    setCaret(undefined);
    setPerson(undefined);
    setProblem(undefined);
    context.current = undefined;
  }

  async function send(text: string = draft) {
    // The server takes one line
    const question = text.trim().replace(/\r\n?|\n/g, " ");
    if (request.current) return;
    if (!question) {
      setProblem("empty");
      return;
    }
    if (offline) {
      setDraft(question);
      setProblem("offline");
      return;
    }
    const asked = person && includesMention(question, person) ? person : undefined;
    const id = ++nextTurn.current;
    const abort = new AbortController();
    request.current = abort;
    setPending(true);
    setProblem(undefined);
    setDraft("");
    setCaret(undefined);
    setPerson(undefined);
    Keyboard.dismiss();
    setTurns((current) => [...current.slice(1 - TURNS_KEPT), { id, question, person: asked }]);
    try {
      const reply = await client.requestReportQuestion<Answer>(
        company,
        projectId ? `/projects/${encodeURIComponent(projectId)}/chat` : "/chat",
        "POST",
        {
          question,
          ...(context.current && { context: context.current }),
          ...(asked && { personId: asked.id }),
        },
        abort.signal,
      );
      if (abort.signal.aborted) return;
      context.current = reply.context;
      setTurns((current) => current.map((turn) => (turn.id === id ? { ...turn, reply } : turn)));
    } catch (failure) {
      if (abort.signal.aborted) return;
      setTurns((current) => current.filter((turn) => turn.id !== id));
      setDraft(question);
      setPerson(asked);
      setProblem(problemOf(failure));
    } finally {
      if (request.current === abort) {
        request.current = null;
        setPending(false);
      }
    }
  }

  // The answer can be old. The server checks again if the person may see this task.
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
      if (!abort.signal.aborted) setSource({ id, problem: problemOf(failure) });
    }
  }

  function closeSource() {
    sourceRequest.current?.abort();
    setSource(undefined);
  }

  return {
    turns,
    draft,
    selection,
    /** People for the name after the @. */
    suggestions,
    pending,
    problem,
    source,
    change,
    select,
    choosePerson,
    send,
    stop,
    newChat,
    openSource,
    closeSource,
  };
}
