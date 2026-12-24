// M8-T07: the card that is shown after a call, or instead of one. Kept outside React, because the call is
// already gone, or never began, when it is needed. CallHost.tsx draws it.
import { useSyncExternalStore } from "react";
import type { CallEnding } from "../engine/callEnding";

interface CardOfChat {
  company: string;
  conversationId: string;
  video: boolean;
}

export type CallCard =
  | (CardOfChat & { type: "ended"; ending: CallEnding; talked: string })
  /** The microphone has no permission: there was no call. */
  | (CardOfChat & { type: "blocked" });

let card: CallCard | null = null;
const listeners = new Set<() => void>();

export function showCallCard(next: CallCard | null) {
  if (card === next) return;
  card = next;
  for (const listener of [...listeners]) listener();
}

const shown = new WeakSet<object>();

/** The person reads the reason of this failed start on the card: a message about it would say it twice. */
export const isShownAsCard = (error: unknown): boolean => typeof error === "object" && error !== null && shown.has(error);

export function showErrorAsCard(error: unknown, next: CallCard) {
  showCallCard(next);
  if (typeof error === "object" && error !== null) shown.add(error);
}

export function useCallCard(): CallCard | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => card,
  );
}
