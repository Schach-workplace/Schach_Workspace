// M8-T11: the recording and the captions of a running call. Use it once, beside the call: it goes on while the call
// is small. CallToolSheets.tsx and CallSigns.tsx draw it on the page.
import type { CallRoomState } from "../engine/callRoomContext";
import { useCallCaptions } from "./useCallCaptions";
import { useRecordingTools } from "./useCallRecording";

export type CallTools = ReturnType<typeof useCallTools>;

export function useCallTools({ company, connection }: Pick<CallRoomState, "company" | "connection">) {
  const { id, conversationId } = connection.call;
  const recording = useRecordingTools(company, id, conversationId, connection.recording, connection.participant?.reservationId);
  const captions = useCallCaptions(company, id, conversationId);
  return { recording, captions };
}
