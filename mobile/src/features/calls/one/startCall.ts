// M8-T07: starts a call like connectCall.ts, and shows a card for the two reasons that have a page of their own:
// the other person is in a call, and the microphone is blocked. The error goes on to the caller in both cases.
import { getRecordingPermissionsAsync } from "expo-audio";
import { startNativeChatCall } from "../engine/connectCall";
import { showErrorAsCard } from "./callCards";

/** The phone does not ask any more: only its Settings can allow the microphone. */
export async function microphoneBlocked(): Promise<boolean> {
  try {
    const right = await getRecordingPermissionsAsync();
    return !right.granted && right.canAskAgain === false;
  } catch {
    return false;
  }
}

export const startCallWithCard: typeof startNativeChatCall = async (company, conversation, device, kind, retryKey, isCurrent, consent) => {
  try {
    return await startNativeChatCall(company, conversation, device, kind, retryKey, isCurrent, consent);
  } catch (error) {
    const chat = { company, conversationId: conversation, video: kind === "video" };
    const busy = (error as { code?: unknown } | null)?.code === "user_busy";
    if (busy || (await microphoneBlocked())) {
      if (isCurrent())
        showErrorAsCard(error, busy ? { ...chat, type: "ended", ending: "busy", talked: "" } : { ...chat, type: "blocked" });
    }
    throw error;
  }
};
