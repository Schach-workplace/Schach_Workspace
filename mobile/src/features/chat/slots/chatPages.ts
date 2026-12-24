// The way from a row (the sheet of one message, the chat details) to a page over the conversation. ToolPages and
// ThreadSlot show the pages. Outside of a conversation nothing shows them, and their rows are not there.
import { useEffect, useSyncExternalStore } from "react";
import type { Message } from "../../shell/workspaceTypes";

export type ChatPage =
  | { kind: "request"; message: Message | null } // a new poll or question, for this message or alone
  | { kind: "saved" | "pinned" }
  | { kind: "requests"; recordId?: string } // all of them, or only the one of a link
  | { kind: "threads" };
type Group = "tools" | "threads"; // who shows it: ToolPages or ThreadSlot
type Host = { show: (page: ChatPage) => void; canPin: boolean };

const groupOf = (page: ChatPage): Group => (page.kind === "threads" ? "threads" : "tools");
const hosts = new Map<string, Host>();
const listeners = new Set<() => void>();
const keyOf = (conversation: string, group: Group) => `${group} ${conversation}`;
const changed = () => {
  for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Shows a page over the conversation. */
export const openChatPage = (conversation: string, page: ChatPage) =>
  hosts.get(keyOf(conversation, groupOf(page)))?.show(page);

/** Null while the pages of this group are not in the open conversation. */
export const useChatPages = (conversation: string, group: Group): Host | null =>
  useSyncExternalStore(subscribe, () => hosts.get(keyOf(conversation, group)) ?? null);

/** For the part that shows the pages. `show` must stay the same function. */
export function useShowChatPages(
  conversation: string,
  group: Group,
  show: (page: ChatPage) => void,
  canPin = false, // owners and moderators
) {
  useEffect(() => {
    const key = keyOf(conversation, group);
    const host: Host = { show, canPin };
    hosts.set(key, host);
    changed();
    return () => {
      if (hosts.get(key) === host) hosts.delete(key);
      changed();
    };
  }, [conversation, group, show, canPin]);
}
