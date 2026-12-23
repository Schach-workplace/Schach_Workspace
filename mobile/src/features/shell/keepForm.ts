// M2-T06.3 (D-SHELL-03): one helper for all forms. When sending fails, the form
// keeps everything that was typed and the red card says what to do. Nothing is
// queued: only chat text waits and sends itself, so no word here may promise
// "Saved on this phone".
//
// The typed text stays in the memory of the app, never on the disk. It is still
// there when the page closes and opens again, and it ends with sign-out, a
// company switch or lost access (KeptForms.clear in the scope reset list).
import type { AppMessage } from "./messages";

interface Kept {
  values: unknown;
}

/** What was typed in open or failed forms, by the name of the form. */
export class KeptForms {
  private readonly forms = new Map<string, Kept>();

  /** Call it on every change of a form. */
  keep<V>(form: string, values: V): void {
    this.forms.set(form, { values });
  }
  /** Each form reads only its own name, so V is the type it kept. */
  read<V>(form: string): V | undefined {
    return this.forms.get(form)?.values as V | undefined;
  }
  has(form: string): boolean {
    return this.forms.has(form);
  }
  /** The person threw the form away. */
  drop(form: string): void {
    this.forms.delete(form);
  }
  /** For the question before a company switch. */
  get unsaved(): boolean {
    return this.forms.size > 0;
  }
  clear(): void {
    this.forms.clear();
  }

  /** Lets sendForm drop only what was really sent, not text typed meanwhile. */
  mark(form: string): () => void {
    const sent = this.forms.get(form);
    return () => {
      if (this.forms.get(form) === sent) this.forms.delete(form);
    };
  }
}

/** The forms of the app. */
export const keptForms = new KeptForms();

/** status 0 is what the client gives when no answer came. */
const withoutAnswer = (error: unknown) => (error as { status?: unknown } | null)?.status === 0;

/**
 * The red card for a form that was not sent.
 * @param connected true when the phone has internet, so that a server that does
 * not answer is not called "No internet".
 */
export function notSentMessage(
  error: unknown,
  { title, connected = false, tryAgain }: { title: string; connected?: boolean; tryAgain?: () => void },
): AppMessage {
  const action = tryAgain ? { action: { label: "Try again", onPress: tryAgain } } : {};
  if (withoutAnswer(error))
    return connected
      ? { kind: "failed", title: "We cannot reach Workplace", detail: "Try again in a moment.", ...action }
      : { kind: "failed", title: "No internet", detail: "Try again when you are online.", ...action };
  const detail = error instanceof Error ? error.message.trim() : "";
  return { kind: "failed", title, ...(detail ? { detail } : {}), ...action };
}

export type SendResult<R> =
  | { sent: true; result: R }
  /** The form stays open with its values; show the message. */
  | { sent: false; error: unknown; message: AppMessage };

export interface SendForm<V, R> {
  /** For example "expense/new" or "task/edit:" + id. */
  form: string;
  values: V;
  /**
   * No answer does not prove that nothing arrived. Where the server knows a
   * retry key, use the same key for every try of the same values.
   */
  send: (values: V) => Promise<R>;
  /** "Expense not sent": the title when the server refuses. */
  failedTitle: string;
  connected?: () => boolean;
  tryAgain?: () => void;
  forms?: KeptForms;
}

/** Sends a form. The typed values go away only after the server said yes. */
export async function sendForm<V, R>({
  form, values, send, failedTitle, connected, tryAgain, forms = keptForms,
}: SendForm<V, R>): Promise<SendResult<R>> {
  forms.keep(form, values);
  const dropSent = forms.mark(form);
  try {
    const result = await send(values);
    dropSent();
    return { sent: true, result };
  } catch (error) {
    return {
      sent: false,
      error,
      message: notSentMessage(error, { title: failedTitle, connected: connected?.(), tryAgain }),
    };
  }
}
