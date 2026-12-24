// M11-T25.4 and M11-T26: the form and the page of one request lie over the list. When they sent or changed something, the
// list under them reads itself again.
import { useSyncExternalStore } from "react";

function counter() {
  const listeners = new Set<() => void>();
  let count = 0;
  return {
    tell: () => {
      count++;
      for (const listener of listeners) listener();
    },
    listen: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read: () => count,
  };
}

const sent = counter();
const changed = counter();

export const tellRequestSent = sent.tell;
/** How many requests to other teams this phone sent since the app started. */
export const useRequestsSent = () => useSyncExternalStore(sent.listen, sent.read, sent.read);

export const tellChatRequestChanged = changed.tell;
/** How many requests from chat this phone changed since the app started. */
export const useChatRequestsChanged = () => useSyncExternalStore(changed.listen, changed.read, changed.read);
