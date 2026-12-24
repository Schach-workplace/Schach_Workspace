// M7-T18.3: the rules and the words of a poll, a question to confirm, an event and a decision.
import { scheduleCandidates } from "../../../../../shared/communication/scheduling";
import { icons, type AppIcon } from "../../../ui/icons";
import type { ChatAnswer, ChatRequest } from "./useChatRequests";

export type RequestKind = "poll" | "ack" | "event" | "decision";

type KindWords = {
  choice: string; // in the switch of the form
  name: string; // on the card
  icon: AppIcon;
  what: string; // what the people do
  title: string; // label of the first field
  example: string;
};
export const KINDS: Readonly<Record<RequestKind, KindWords>> = {
  poll: {
    choice: "Poll", name: "Poll", icon: icons.checklist, what: "Everybody chooses one answer.",
    title: "Question", example: "Which day fits for the site visit?",
  },
  ack: {
    choice: "Confirm", name: "To confirm", icon: icons.question, what: "Everybody confirms that they have read it.",
    title: "What must they know?", example: "The gate is closed on Friday",
  },
  event: {
    choice: "Event", name: "Event", icon: icons.calendar, what: "Everybody says if they come.",
    title: "Event", example: "Team lunch on Friday at 1 pm",
  },
  decision: {
    choice: "Decision", name: "Decision", icon: icons.approval, what: "One other person says yes or no.",
    title: "What must be decided?", example: "Order the steel from Shree Steel",
  },
};
export const KIND_ORDER: readonly RequestKind[] = ["poll", "ack", "event", "decision"];
export const kindOf = (item: Pick<ChatRequest, "kind">): RequestKind =>
  Object.hasOwn(KINDS, item.kind) ? (item.kind as RequestKind) : "ack";

export const MOST_ANSWERS = 10;
export const ANSWER_LENGTH = 120;
export const TITLE_LENGTH = 240;
export const TEXT_LENGTH = 10_000;
export const MOST_PEOPLE = 100;

const ANSWER_WORDS: Readonly<Record<string, string>> = {
  acknowledged: "Confirmed",
  attending: "I come",
  maybe: "Maybe",
  declined: "I do not come",
  confirmed: "Yes",
  rejected: "No",
};
/** What can be answered. The words of a poll come from its author. */
export function choicesOf(item: Pick<ChatRequest, "kind" | "options">): { value: string; label: string }[] {
  const values: Record<RequestKind, readonly string[]> = {
    poll: item.options ?? [],
    ack: ["acknowledged"],
    event: ["attending", "maybe", "declined"],
    decision: ["confirmed", "rejected"],
  };
  return values[kindOf(item)].map((value) => ({ value, label: answerWords(item, value) }));
}
export const answerWords = (item: Pick<ChatRequest, "kind">, value: string) =>
  item.kind !== "poll" && Object.hasOwn(ANSWER_WORDS, value) ? ANSWER_WORDS[value] : value;

/** After the end nobody can answer, and a decision is final. */
export const isClosed = (item: Pick<ChatRequest, "state" | "dueAt">, now: number) =>
  item.state !== "open" || (!!item.dueAt && Date.parse(item.dueAt) <= now);

export function stateOf(item: Pick<ChatRequest, "state" | "dueAt">, now: number): { word: string; icon: AppIcon } {
  if (item.state === "confirmed") return { word: "Decided: yes", icon: icons.done };
  if (item.state === "rejected") return { word: "Decided: no", icon: icons.refused };
  return isClosed(item, now) ? { word: "Closed", icon: icons.lock } : { word: "Open", icon: icons.todo };
}

/** The answers to what stands there now. An answer to an older text does not count any more. */
export function resultOf(item: Pick<ChatRequest, "id" | "revision">, answers: readonly ChatAnswer[]) {
  const asked = answers.filter(({ recordId, revision }) => recordId === item.id && revision === item.revision);
  const given = asked.filter(({ response }) => !!response);
  const counts = new Map<string, number>();
  for (const { response } of given) counts.set(response, (counts.get(response) ?? 0) + 1);
  return { asked: asked.length, answered: given.length, count: (value: string) => counts.get(value) ?? 0 };
}

export type RequestDraft = {
  kind: RequestKind;
  title: string;
  body: string;
  answers: string[]; // of a poll
  people: string[];
  decider: string;
  day: string; // the end, or ""
  time: string;
};
export type DraftField = "title" | "answers" | "people" | "decider" | "end";
export type DraftProblem = { field: DraftField; text: string };

export const writtenAnswers = (answers: readonly string[]) => answers.map((one) => one.trim()).filter(Boolean);

/** The end as an instant, or "" when there is none or the clocks skip that time. */
export function endOf({ day, time }: Pick<RequestDraft, "day" | "time">, zone: string): string {
  // Of a time that comes twice the second one is taken: nobody is late then
  return day ? (scheduleCandidates(`${day}T${time}`, zone).at(-1) ?? "") : "";
}

/** What is missing or wrong, the first field first. */
export function draftProblems(draft: RequestDraft, zone: string, now: number): DraftProblem[] {
  const problems: DraftProblem[] = [];
  if (!draft.title.trim()) problems.push({ field: "title", text: "The first line is missing" });
  if (draft.kind === "poll") {
    const written = writtenAnswers(draft.answers);
    const different = new Set(written.map((one) => one.toLowerCase()));
    if (different.size < 2) problems.push({ field: "answers", text: "Give two different answers" });
    else if (different.size < written.length) problems.push({ field: "answers", text: "Two answers are the same" });
  }
  if (draft.kind === "decision") {
    if (!draft.decider) problems.push({ field: "decider", text: "Choose who decides" });
  } else if (!draft.people.length) problems.push({ field: "people", text: "Choose who answers" });
  else if (draft.people.length > MOST_PEOPLE)
    problems.push({ field: "people", text: `Choose at most ${MOST_PEOPLE} people` });
  if (draft.day) {
    const end = endOf(draft, zone);
    if (!end) problems.push({ field: "end", text: "This time does not exist on that day" });
    else if (Date.parse(end) <= now) problems.push({ field: "end", text: "The end is in the past" });
  }
  return problems;
}

/** What the server gets. The same draft makes the same request, so a second try never makes a second one. */
export function draftRequest(
  draft: RequestDraft,
  zone: string,
  anchor: { id: string; revision: number },
  retryKey: string,
) {
  const decision = draft.kind === "decision";
  return {
    retryKey,
    kind: draft.kind,
    anchorMessageId: anchor.id,
    sourceRevision: anchor.revision,
    title: draft.title.trim(),
    body: draft.body.trim(),
    options: draft.kind === "poll" ? writtenAnswers(draft.answers) : [],
    recipientIds: decision ? [draft.decider] : draft.people,
    reviewerId: decision ? draft.decider : "",
    dueAt: endOf(draft, zone),
  };
}
