// M7-T11.1 and .2: what a row of the chat list says, and which chats a filter shows.
import { EXTERNAL_CHANNEL_BADGE } from "../../../../../shared/communication/externalChannels";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { includeInUnreadFilter } from "../../../../../shared/communication/pagination";
import type { NavSnapshot } from "../../../../../shared/communication/spaces";
import { chatWords } from "../../search/useOpenedRows";
import { listTimeWords } from "../logic/chatTime";
import type { ChatSummary } from "../logic/useChatList";
import { chatPicture, type ChatPicture } from "./chatPicture";

export { chatPicture };

/** What a chat of the server, a saved chat and a found chat have in common. */
export type AnyChat = {
  id: string;
  title: string;
  kind: string;
  peerId?: string;
  peerName?: string;
  icon?: string;
  spaceId?: string | null;
  archived?: boolean;
  externalShared?: boolean;
};

export type ChatRowInfo = {
  id: string;
  name: string;
  picture: ChatPicture;
  words: string; // the last message, or what kind of chat it is
  time: string; // of the last message: "12:26 pm", "Yesterday". "" when there is none or it is not known
  unread?: number; // left out when it is not known. Never show or say that as zero
};

type NamedPeople = readonly { id: string; name: string }[];

export function chatRowInfo(
  chat: AnyChat,
  {
    people,
    me,
    spaces,
    summary,
  }: { people: NamedPeople; me: string; spaces?: NavSnapshot["spaces"]; summary?: ChatSummary },
): ChatRowInfo {
  return {
    id: chat.id,
    name: conversationDisplayName(chat, people) || "Chat",
    picture: chatPicture(chat, spaces),
    words: [chat.externalShared ? EXTERNAL_CHANNEL_BADGE : "", lastMessage(chat, summary, people, me)]
      .filter(Boolean)
      .join(", "),
    time: listTimeWords(summary?.latestAt, new Date()),
    unread: summary?.unread,
  };
}

function lastMessage(chat: AnyChat, summary: ChatSummary | undefined, people: NamedPeople, me: string): string {
  if (chat.archived) return `${chatWords(chat.kind)}, archived`;
  if (!summary?.latestSenderId) return chatWords(chat.kind);
  const text = summary.latestText?.trim().replace(/\s+/g, " ") || "File";
  if (summary.latestAutomation) return `Automated: ${text}`;
  if (summary.latestSenderId === me) return `You: ${text}`;
  // With one other person it is clear who wrote it
  const sender = chat.kind === "dm" ? "" : people.find(({ id }) => id === summary.latestSenderId)?.name.split(" ")[0];
  return sender ? `${sender}: ${text}` : text;
}

export const LIST_FILTERS = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "people", label: "People" },
  { value: "groups", label: "Groups" },
] as const;
export type ListFilter = (typeof LIST_FILTERS)[number]["value"];

/** D-CHAT-01: People are chats with one person, Groups are groups and channels. */
const fits = (kind: string, unread: number | undefined, filter: ListFilter) =>
  filter === "all" ||
  (filter === "unread" ? includeInUnreadFilter(unread) : filter === "people" ? kind === "dm" : kind !== "dm");

/**
 * The chats of a filter, the newest message on top (G-CHAT-B05). Chats without a known time stand below: those with
 * new messages first, then the order of the server.
 */
export function listChats<T extends AnyChat>(
  chats: readonly T[],
  filter: ListFilter,
  unread: (id: string) => number | undefined,
  latestAt: (id: string) => string | undefined = () => undefined,
): T[] {
  return chats
    .filter((chat) => fits(chat.kind, unread(chat.id), filter))
    .map((chat) => ({ chat, at: Date.parse(latestAt(chat.id) ?? "") || 0, isNew: (unread(chat.id) ?? 0) > 0 }))
    .sort((a, b) => b.at - a.at || Number(b.isNew) - Number(a.isNew))
    .map(({ chat }) => chat);
}

/** Chats on the phone whose name has the typed words. The server knows no names of chats with one person. */
export function chatsByName<T extends AnyChat>(chats: readonly T[], words: string, people: NamedPeople): T[] {
  const wanted = words.trim().toLowerCase();
  return wanted ? chats.filter((chat) => conversationDisplayName(chat, people).toLowerCase().includes(wanted)) : [];
}
