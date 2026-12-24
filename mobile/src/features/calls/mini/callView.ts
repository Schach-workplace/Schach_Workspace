// M8-T10.3: the chat of a call shows the orange line, every other page the small window. The chat page and the
// window have no common parent, so they meet here. No LiveKit: the page of a chat loads this file.
import { useSyncExternalStore } from "react";

/** Calls whose chat is in front now, one entry for each page. */
let lines: readonly string[] = [];
const watching = new Set<() => void>();
const openers = new Set<() => void>();

function change(next: readonly string[]) {
  lines = next;
  for (const tell of [...watching]) tell();
}

/** The chat of this call is in front and shows the line. Returns what to do when it is not any more. */
export function showCallLine(callId: string): () => void {
  change([...lines, callId]);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const index = lines.indexOf(callId);
    change(lines.filter((_id, at) => at !== index));
  };
}

export function useCallLineShown(callId: string): boolean {
  return useSyncExternalStore(
    (tell) => {
      watching.add(tell);
      return () => void watching.delete(tell);
    },
    () => lines.includes(callId),
  );
}

/** The small window listens, also while it is hidden. */
export function onOpenCall(open: () => void): () => void {
  openers.add(open);
  return () => void openers.delete(open);
}

/** Makes the running call full. false: no small call is there. */
export function openCall(): boolean {
  for (const open of [...openers]) open();
  return openers.size > 0;
}
