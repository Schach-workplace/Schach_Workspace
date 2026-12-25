import { chatMediaBody } from "../../../../../shared/communication/media";
import { messageMentionTargets, messagePlainText } from "../../../../../shared/communication/richText";
import type { Message } from "../../shell/workspaceTypes";

/** A document alone: the server sends its name as the words of the message. */
export const documentName = (m: Message) =>
  m.mediaIds?.length === 1 && !m.images?.length && !m.recordings?.length &&
  (m.documents?.length ? m.documents[0].fileName === m.body : /^[^\n]+\.[a-z0-9]{2,5}$/i.test(m.body))
    ? m.body
    : "";

/** What the person wrote. Empty for a photo, a voice note, a file or an invitation alone. */
export const writtenWords = (m: Message) =>
  m.removed || m.format === "meeting-invitation" || documentName(m) ? "" : chatMediaBody(m.body, m);

/** The words without signs of bold and lists, one message under the other. */
export const textToCopy = (messages: readonly Message[], names: Record<string, string>) =>
  messages
    .map((m) => messagePlainText(writtenWords(m), { format: m.format, mentions: messageMentionTargets(m, names) }))
    .filter((words) => words.trim())
    .join("\n");
