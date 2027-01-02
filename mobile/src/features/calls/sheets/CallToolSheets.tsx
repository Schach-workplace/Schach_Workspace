// M8-T11: Sound, More and everything that More opens in a running call: the notice of a recording, the question of a
// recording that needs consent, and captions.
import { useState } from "react";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { ConsentSheet } from "../incoming/ConsentSheet";
import { CallToolPanel, type CallToolPanelProps } from "../parts/CallToolPanel";
import { CaptionSheets, captionsOffered } from "./CaptionSheets";
import { RecordingNoticeSheet } from "./RecordingNoticeSheet";
import type { CallTools } from "./useCallTools";

export type CallToolSheetsProps = Omit<CallToolPanelProps, "captions" | "recording" | "tools"> & {
  tools: CallTools;
  /** "This call is being recorded": the person would rather go. */
  onLeave: () => void;
};

export function CallToolSheets({ tools: { recording, captions }, onLeave, ...panel }: CallToolSheetsProps) {
  const [captionsOpen, setCaptionsOpen] = useState(false);
  // Closing the question is no answer: More still has it
  const [later, setLater] = useState("");
  const { question, answer } = recording;
  const waits = !!question && later === question.id;
  return (
    <>
      <CallToolPanel
        {...panel}
        captions={captionsOffered(captions) ? { on: !!captions.session, onPress: () => setCaptionsOpen(true) } : undefined}
        recording={recording.busy ? undefined : recording}
        tools={
          waits ? (
            <MenuRow
              icon={icons.record}
              label="Answer about the recording"
              detail="Someone wants to record this call"
              onPress={() => {
                panel.onClose();
                setLater("");
              }}
              testID="call-tool-consent"
            />
          ) : undefined
        }
      />
      <CaptionSheets captions={captions} open={captionsOpen} onClose={() => setCaptionsOpen(false)} wait={!!recording.notice} />
      <RecordingNoticeSheet view={recording.notice} onOk={recording.noticeRead} onLeave={onLeave} />
      <ConsentSheet
        inCall
        view={waits ? null : question}
        onAnswer={(decision) => (decision === "dismissed" ? setLater(question?.id ?? "") : void answer(decision))}
      />
    </>
  );
}
