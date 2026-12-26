// A link that leads to no page of the app (phone finding 124). Android pauses the app for a moment when a link opens:
// the access is checked again then, and a message said before that goes away. So it waits for the end of the check.
import { useEffect, useSyncExternalStore } from "react";
import { useMessage } from "../../ui/Message";
import { unknownAddressMessage } from "./messages";
import { useWorkspace } from "./WorkspaceProvider";

const TOO_LATE_MS = 30_000; // for example first a long sign-in: nobody thinks of the link any more

let openedAt = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** app/+not-found.tsx calls this. */
export function unknownAddressOpened() {
  openedAt = Date.now();
  for (const listener of listeners) listener();
}

/** Says it once, as soon as the company data shows again. Stands beside the pages. */
export function UnknownAddressTold() {
  const { foreground } = useWorkspace();
  const say = useMessage();
  const opened = useSyncExternalStore(subscribe, () => openedAt, () => 0);
  useEffect(() => {
    if (!foreground || !openedAt) return;
    const inTime = Date.now() - openedAt < TOO_LATE_MS;
    openedAt = 0;
    if (inTime) say(unknownAddressMessage);
  }, [opened, foreground, say]);
  return null;
}
