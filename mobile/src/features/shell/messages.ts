// M2-T03.1: the rules of the one message card. Old pages still call
// useFeedback(message, tone); their three tones become the new kinds here.
// No look and no timer: the card reads this state and asks how long to stay.
import type { FeedbackTone } from "../../feedback";

/** The same six kinds as the shared component Message. */
export type MessageKind = "done" | "refused" | "failed" | "missing" | "working" | "info";

export interface AppMessage {
  kind: MessageKind;
  title: string;
  detail?: string;
  /** Undo or Try again. */
  action?: { label: string; onPress: () => void };
}

const KIND_OF_TONE: Record<FeedbackTone, MessageKind> = {
  success: "done",
  // The design has no warning: it is the grey information card.
  warning: "info",
  error: "failed",
};

// A full stop after these does not end a sentence.
const SHORT_FORM = /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|St|No|Nr|Rs|vs|approx|e\.g|i\.e|etc)\.$/i;

/** The first sentence is the title, the rest is the second line. */
export function splitSentence(text: string): { title: string; detail?: string } {
  const all = text.trim().replace(/\s+/g, " ");
  const end = /[.!?] /g;
  for (let match = end.exec(all); match; match = end.exec(all)) {
    const first = all.slice(0, match.index + 1);
    const next = all.charAt(match.index + 2);
    if (next === next.toLowerCase() || SHORT_FORM.test(first)) continue;
    return { title: withoutStop(first), detail: all.slice(match.index + 2) };
  }
  return { title: withoutStop(all) };
}
// Titles have no full stop ("Expense approved"); "Connecting again…" and "?" stay.
const withoutStop = (text: string) => (text.endsWith(".") && !text.endsWith("..") ? text.slice(0, -1) : text);

/** Turns a call of the old useFeedback into a new message; null for no text. */
export function fromFeedback(text: string, tone: FeedbackTone = "success"): AppMessage | null {
  const words = splitSentence(text);
  return words.title ? { kind: KIND_OF_TONE[tone], ...words } : null;
}

/**
 * How long the card stays, in milliseconds; null: until the person closes it
 * (failed) or the next message takes its place (working).
 */
export function messageTime(message: AppMessage): number | null {
  if (message.kind === "failed" || message.kind === "working") return null;
  return message.action ? 7000 : 4000;
}

/** What a screen reader says, once for each message ID. */
export const spokenMessage = (message: AppMessage) =>
  [message.title, message.detail].filter(Boolean).join(". ");
/** These interrupt what the screen reader says now. */
export const isAlert = (message: AppMessage) => message.kind === "failed" || message.kind === "missing";

export interface ShownMessage extends AppMessage {
  id: number;
}
/** scope: server, person, company and access. null: nobody is signed in. */
export interface MessageState {
  scope: string | null;
  now: ShownMessage | null;
  lastId: number;
}

export const noMessages = (scope: string | null = null): MessageState => ({ scope, now: null, lastId: 0 });

/** A new company, person or access: the old message goes away. */
export function changeMessageScope(state: MessageState, scope: string | null): MessageState {
  return scope === state.scope ? state : { ...state, scope, now: null };
}

/**
 * Shows a message. `owner` is the scope the page had when its work started, so
 * a late answer of the old company never shows in the new one: then the same
 * state comes back.
 */
export function showMessage(state: MessageState, owner: string | null, message: AppMessage): MessageState {
  if (owner === null || owner !== state.scope || !message.title.trim()) return state;
  const id = state.lastId + 1;
  return { ...state, lastId: id, now: { ...message, id } };
}

/** Closes one message; a timer of an older message does not close a newer one. */
export function hideMessage(state: MessageState, id: number): MessageState {
  return state.now?.id === id ? { ...state, now: null } : state;
}
