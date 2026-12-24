// G-CHAT-D06: which picture a chat has, the same in the list and in the bar of the chat.
import type { NavSnapshot } from "../../../../../shared/communication/spaces";
import type { AnyChat } from "./chatRows";

export type ChatPicture =
  | { type: "person"; id: string }
  | { type: "emoji"; emoji: string }
  | { type: "project" | "channel" | "group" };

export type PicturedChat = Pick<AnyChat, "id" | "kind" | "peerId" | "icon" | "spaceId">;

export function chatPicture(chat: PicturedChat, spaces: NavSnapshot["spaces"] = []): ChatPicture {
  if (chat.kind === "dm") return { type: "person", id: chat.peerId ?? chat.id };
  const emoji = chat.icon?.trim();
  if (emoji) return { type: "emoji", emoji };
  if (chat.spaceId && spaces.some(({ id, kind }) => id === chat.spaceId && kind === "project")) return { type: "project" };
  return { type: chat.kind === "channel" ? "channel" : "group" };
}
