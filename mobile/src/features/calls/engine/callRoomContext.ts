// M8-T02: the running call. useCallRoom() is the only way a screen reads or changes it.
//
// Words that meetings (M9) and the phone's own call screens (M10) need:
//   prejoinNativeCall, answerNativeCall   CallRuntime.tsx: check the phone, then join. Give the result to setCall.
//   useCallRoom()       the call that runs now. It works inside <CallRoom> only.
//   connection          the call, the grant and the place of this person, as the server gave them.
//   place, breakouts    connection.place says main room or small room; breakouts follows the person between them.
//   meeting, moderation the meeting of this call (null: an ordinary call), its rights and the actions of the host.
//   publish, listening  what this person may send now. `publish` is undefined on an old server: everything.
//   connected           media can be sent now. Between a drop and the new connection it is false.
//   status              the one word for the link: connecting, connected, reconnecting, could not connect.
//   reconnectEnd        "handed_off": the call moved to another device; the room is off until leave().
//   window, minimized   small or full screen. Changing it never touches the connection.
//   leave()             this person goes, the call goes on.
//   end(ask)            ends it for everyone. For a meeting `ask` must answer true first.
//
// The call is drawn in the window on top (calls/stage/callOutlet.tsx), which is outside <CallRoom>. A part
// that is drawn there and calls useCallRoom() itself needs <CallRoomContext.Provider value={room}> around it.
import { createContext, useContext } from "react";
import type { useActiveCall } from "./useActiveCall";

export type CallRoomState = ReturnType<typeof useActiveCall>["state"];

export const CallRoomContext = createContext<CallRoomState | null>(null);

export function useCallRoom(): CallRoomState {
  const room = useContext(CallRoomContext);
  if (!room) throw new Error("useCallRoom needs CallRoom around it.");
  return room;
}
