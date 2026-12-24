// M8-T10.2: the words in the small window of a call.
import type { CallRoomState } from "../engine/callRoomContext";
import type { CallFacts } from "../engine/useCallFacts";

export type MiniStateInput = Pick<CallRoomState, "connected" | "reconnecting" | "session" | "error" | "deviceNotice"> & {
  interruption: Pick<CallRoomState["interruption"], "notice" | "cameraPaused">;
  media: Pick<CallRoomState["media"], "notice">;
  word: CallFacts["word"] | undefined;
  /** "4:12", or "" while it is not known. */
  clock: string;
  /** What did not work a moment ago. */
  problem: string;
};

/** `told`: a screen reader says it when it changes. The time is never told by itself. */
export interface MiniState {
  text: string;
  told: boolean;
  weak?: boolean;
}

export function miniState(call: MiniStateInput): MiniState {
  if (call.reconnecting) return { text: "Weak network. Connecting again…", told: true, weak: true };
  const words = call.problem || call.interruption.notice || call.error || call.deviceNotice || call.media.notice;
  if (words) return { text: words, told: true };
  // A huddle or voice room rings nobody
  if (call.word === "ringing" && !call.session) return { text: "Ringing…", told: true };
  if (!call.connected) return { text: "Connecting…", told: true };
  return call.clock ? { text: call.clock, told: false } : { text: "Connected", told: true };
}
