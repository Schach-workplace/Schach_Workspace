// M7-T19, M11-T31: which page of work or boards stands over the open chat. A row in a sheet, in the details or in a
// message only asks for it here; <WorkPages> in the conversation shows it. While no conversation shows such pages,
// openChatPage says false.
import { useEffect, useSyncExternalStore } from "react";
import type { Message } from "../../shell/workspaceTypes";
import type { WorkKind } from "./usePublication";

export type ChatPage =
  | { page: "make"; message: Message; kind: WorkKind }
  | { page: "work" }
  | { page: "boards"; conversationId: string; boardId?: string };

type State = { host: symbol | null; page: ChatPage | null };
let state: State = { host: null, page: null };
/** The page of a chat that is off the screen, because a task or a project was opened from it. */
let waiting: { chat: string; page: ChatPage } | null = null;
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const tell of listeners) tell();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const read = () => state;

/** false: nothing can show it now. */
export function openChatPage(page: ChatPage): boolean {
  if (!state.host) return false;
  set({ ...state, page });
  return true;
}
export const closeChatPage = () => set({ ...state, page: null });

/** For the route of the chat: when the person leaves the chat, nothing waits any more. */
export function useForgetChatPage(chat: string) {
  useEffect(
    () => () => {
      // The screen inside the route is taken down in the same step, and may come after this
      queueMicrotask(() => {
        if (waiting?.chat === chat) waiting = null;
      });
    },
    [chat],
  );
}

export const useCanOpenChatPages = () => useSyncExternalStore(subscribe, read).host !== null;

/**
 * For <WorkPages>. The chat leaves the screen while another page is in front: the page over it comes back with it.
 * A message that is being made into a task does not, because it may have changed.
 */
export function useChatPage(chat: string): ChatPage | null {
  useEffect(() => {
    const host = Symbol("chat");
    set({ host, page: waiting?.chat === chat ? waiting.page : null });
    waiting = null;
    return () => {
      if (state.host !== host) return;
      waiting = state.page && state.page.page !== "make" ? { chat, page: state.page } : null;
      set({ host: null, page: null });
    };
  }, [chat]);
  return useSyncExternalStore(subscribe, read).page;
}
