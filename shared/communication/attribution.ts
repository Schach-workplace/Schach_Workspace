// T050: who really wrote a message. A workflow posts as its publisher (the
// accountable person), so every surface that shows a message, a preview of
// it or its notification also says it was automated. The server sends the
// field only with a message the reader can read; older servers omit it.

export interface MessageAutomation {
  workflowId: string;
  workflowName: string;
}

export const AUTOMATED = "Automated";

/** "" for a person's message. An unreadable field still says "Automated". */
export function automatedLabel(automation: unknown): string {
  if (automation === undefined || automation === null || automation === false) return "";
  const name = typeof automation === "object" ? (automation as Partial<MessageAutomation>).workflowName : "";
  const clean = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
  return clean ? `${AUTOMATED} · ${clean}` : AUTOMATED;
}

/** The author for a one-line preview or an accessible name. */
export function attributedAuthor(author: string, automation: unknown): string {
  const label = automatedLabel(automation);
  return label ? `${author} (${label})` : author;
}
