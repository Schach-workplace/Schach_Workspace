// M8-T04.1: a running call in the window on top: the full page, or the small card while the person uses other
// pages. That window is outside <CallRoom>, so the room and the call are handed over here: useCallRoom(),
// useLocalParticipant() and the others work in `children` and in the card.
import type { ReactNode } from "react";
import { RoomContext, useRoomContext } from "@livekit/react-native";
import { CallOutletContent } from "../../../calls/stage/callOutlet";
import { CallRoomContext, useCallRoom } from "../engine/callRoomContext";
import type { ScreenShare } from "../engine/useScreenShare";
import { CallMini } from "../mini/CallMini";
import { CallPage } from "./CallSurface";

export type RunningCallSurfaceProps = {
  /** useScreenShare() of this call. It lives as long as the call, also while the call is small. */
  share: ScreenShare;
  /** Leaves the call from the small card. */
  onLeave: () => void;
  children: ReactNode;
};

export function RunningCallSurface({ share, onLeave, children }: RunningCallSurfaceProps) {
  const live = useRoomContext();
  const room = useCallRoom();
  const { window: place, minimized } = room;
  return (
    <CallOutletContent full={!minimized}>
      <RoomContext.Provider value={live}>
        <CallRoomContext.Provider value={room}>
          {minimized ? (
            <CallMini share={share} onLeave={onLeave} />
          ) : (
            <CallPage onBack={() => place.setMinimized(true)}>{children}</CallPage>
          )}
        </CallRoomContext.Provider>
      </RoomContext.Provider>
    </CallOutletContent>
  );
}
