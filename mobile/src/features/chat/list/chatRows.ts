// M7-T11.1 and .2: what a row of the chat list says, and which chats a filter shows.
import { EXTERNAL_CHANNEL_BADGE } from "../../../../../shared/communication/externalChannels";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { includeInUnreadFilter } from "../../../../../shared/communication/pagination";
import type { NavSnapshot } from "../../../../../shared/communication/spaces";
import { chatWords } from "../../search/useOpenedRows";
import type { ChatSummary } from "../logic/useChatList";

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

export type ChatPicture =
  | { type: "person"; id: string }
  | { type: "emoji"; emoji: string }
  | { type: "project" | "channel" | "group" };

export type ChatRowInfo = {
  id: string;
  name: string;
  picture: ChatPicture;
  words: string; // the last message, or what kind of chat it is
  unread?: number; // left out when it is not known. Never show or say that as zero
};

type NamedPeople = readonly { id: string; name: string }[];

export function chatPicture(chat: AnyChat, spaces: NavSnapshot["spaces"] = []): ChatPicture {
  if (chat.kind === "dm") return { type: "person", id: chat.peerId ?? chat.id };
  const emoji = chat.icon?.trim();
  if (emoji) return { type: "emoji", emoji };
  if (chat.spaceId && spaces.some(({ id, kind }) => id === chat.spaceId && kind === "project")) return { type: "project" };
  return { type: chat.kind === "channel" ? "channel" : "group" };
}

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

/** The chats of a filter: those with new messages first, then the order of the server (G-CHAT-B05). */
export function listChats<T extends AnyChat>(
  chats: readonly T[],
  filter: ListFilter,
  unread: (id: string) => number | undefined,
): T[] {
  const shown = chats.filter((chat) => fits(chat.kind, unread(chat.id), filter));
  const isNew = (chat: T) => (unread(chat.id) ?? 0) > 0;
  return [...shown.filter(isNew), ...shown.filter((chat) => !isNew(chat))];
}

/** Chats on the phone whose name has the typed words. The server knows no names of chats with one person. */
export function chatsByName<T extends AnyChat>(chats: readonly T[], words: string, people: NamedPeople): T[] {
  const wanted = words.trim().toLowerCase();
  return wanted ? chats.filter((chat) => conversationDisplayName(chat, people).toLowerCase().includes(wanted)) : [];
}
