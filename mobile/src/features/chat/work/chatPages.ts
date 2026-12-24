// M7-T19, M11-T31: which page of work or boards stands over the open chat. A row in a sheet, in the details or in a
// message only asks for it here; <WorkPages> in the conversation shows it. While no conversation shows such pages,
// openChatPage says false.
import { useEffect, useSyncExternalStore } from "react";
import type { Message } from "../../shell/workspaceTypes";
import type { WorkKind } from "./usePublication";

export type ChatPage =
  | { page: "make"; message: Message; kind: WorkKind }
  | { page: "work"; onMessage: (messageId: string) => void }
  | { page: "boards"; conversationId: string; boardId?: string };

type State = { host: symbol | null; page: ChatPage | null };
let state: State = { host: null, page: null };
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

export const useCanOpenChatPages = () => useSyncExternalStore(subscribe, read).host !== null;

/** For <WorkPages>. The page goes away together with its chat. */
export function useChatPage(): ChatPage | null {
  useEffect(() => {
    const host = Symbol("chat");
    set({ host, page: null });
    return () => {
      if (state.host === host) set({ host: null, page: null });
    };
  }, []);
  return useSyncExternalStore(subscribe, read).page;
}
