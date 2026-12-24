// M8-T04.2 and M8-T11: the two sheets of a call, Sound and More. The sound itself has one owner for the whole call
// (useActiveCall.ts), so it also follows a headset while no sheet is open.
import type { ReactNode } from "react";
import { useCallRoom } from "../engine/callRoomContext";
import { CallToolsSheet, type CallToolsSheetProps } from "../sheets/CallToolsSheet";
import { SoundSheet } from "../sheets/SoundSheet";

export type CallPanel = "" | "sound" | "more";

export type CallToolPanelProps = Omit<CallToolsSheetProps, "open" | "onClose" | "children"> & {
  open: CallPanel;
  onClose: () => void;
  /** More of the caller, under the tiles. */
  tools?: ReactNode;
};

export function CallToolPanel({ open, onClose, tools, ...more }: CallToolPanelProps) {
  const { sound } = useCallRoom();
  return (
    <>
      <SoundSheet open={open === "sound"} onClose={onClose} routes={sound} />
      <CallToolsSheet {...more} open={open === "more"} onClose={onClose}>
        {tools}
      </CallToolsSheet>
    </>
  );
}
