// Connect 2.0 T021.02: the message edit payload shared by web and native.
import { editedMentionAll, editedMentions } from "./mentions";
import { sanitizeRichInput } from "./richText";

export interface MessageEdit {
  expectedRevision: number;
  body: string;
  format?: string;
  mentionIds?: string[];
  mentionAll?: boolean;
}

interface Edited {
  body: string;
  revision: number;
  mentionIds?: string[];
  mentionAll?: boolean;
}

/**
 * With a negotiated format (a server that knows T021) the edit carries the
 * format and the narrowed mentions; the server refuses an edit that adds a
 * mention. Against an older server it is exactly the legacy
 * {expectedRevision, body}, which a strict decoder still accepts.
 */
export function messageEdit(
  message: Edited,
  body: string,
  format: string | undefined,
  names: Record<string, string>,
): MessageEdit {
  if (!format) return { expectedRevision: message.revision, body };
  const clean = sanitizeRichInput(body);
  return {
    expectedRevision: message.revision,
    body: clean,
    format,
    mentionIds: editedMentions(message.body, clean, message.mentionIds ?? [], names),
    ...(message.mentionAll ? { mentionAll: editedMentionAll(message.body, clean, true) } : {}),
  };
}
