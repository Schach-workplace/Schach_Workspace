// M8-T07.1: one table: how a call ended, and what the card says. Also for endings without a drawing.
import { icons, type AppIcon } from "../../../ui/icons";
import type { CallEnding } from "../engine/callEnding";

export interface CallResult {
  icon: AppIcon;
  title: string;
  /** "" when there is nothing more to say. */
  sentence: string;
  /** It did not go as wanted: the sign is red. */
  problem: boolean;
  /** A new call makes sense. */
  again: boolean;
  /** The chat is still open to this person. */
  message: boolean;
}

/** `name`: the first name. `talked`: "4:12", or "" when nobody talked or the time is not known. */
export function callResult(ending: CallEnding, name: string, talked: string): CallResult {
  const over = { icon: icons.leave, problem: false, again: true, message: true };
  const failed = { ...over, problem: true };
  const time = talked ? `You talked for ${talked}.` : "";
  const results: Record<CallEnding, CallResult> = {
    ended_by_me: { ...over, title: "Call ended", sentence: talked ? `You talked with ${name} for ${talked}.` : "" },
    ended_by_them: { ...over, title: `${name} ended the call`, sentence: time },
    ended: { ...over, title: "Call ended", sentence: time },
    no_answer: {
      ...failed,
      icon: icons.missedCall,
      title: `${name} did not answer`,
      sentence: "Try again later, or send a message.",
    },
    declined: {
      ...failed,
      icon: icons.close,
      title: `${name} is busy`,
      sentence: "The call was declined. You can send a message.",
    },
    busy: {
      ...failed,
      icon: icons.close,
      title: `${name} is busy`,
      sentence: `${name} is in another call. You can send a message.`,
    },
    cut: {
      ...failed,
      icon: icons.offline,
      title: "The call was cut",
      sentence: `The network dropped${talked ? ` after ${talked}` : ""}. Check Wi-Fi or mobile data, then call again.`,
    },
    could_not_connect: {
      ...failed,
      icon: icons.offline,
      title: "Could not connect",
      sentence: "Check Wi-Fi or mobile data, then call again.",
    },
    removed: { ...over, title: "You were removed from the call", sentence: time },
    moved: {
      ...over,
      icon: icons.thisPhone,
      title: "The call moved to your other device",
      sentence: "It goes on there.",
      again: false,
    },
    access_ended: {
      ...failed,
      icon: icons.close,
      title: "Call ended",
      sentence: "You no longer have access to this call.",
      again: false,
      message: false,
    },
  };
  return results[ending];
}
