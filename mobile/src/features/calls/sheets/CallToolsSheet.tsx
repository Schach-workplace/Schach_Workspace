// M8-T11.2: More in a call, in the look of MeetingTools. Only what works here and what this person may do: a tool
// that is left out has no tile.
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { icons, type AppIcon } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { OnOff } from "../../../ui/OnOff";
import { Sheet } from "../../../ui/Sheet";
import { Tile } from "../../../ui/Tile";
import { space } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import type { RecordingTools } from "./useCallRecording";

export type CallToolsSheetProps = {
  open: boolean;
  onClose: () => void;
  onPeople?: () => void;
  onChat?: () => void;
  /** Captions run now, or this person may turn them on. */
  captions?: { on: boolean; onPress: () => void };
  recording?: Partial<Pick<RecordingTools, "record" | "stop" | "withdraw">>;
  /** Only while the camera is on. */
  onSwitchCamera?: () => void;
  /** Group call: one large picture of who speaks, or all people. */
  speaker?: { large: boolean; onChange: (large: boolean) => void };
  /** Only in huddles and voice rooms. */
  pushToTalk?: { on: boolean; onChange: (on: boolean) => void };
  /** Only the owner and the moderators. The caller asks before it ends. */
  onEndForAll?: () => void;
  children?: ReactNode; // more of the page, at the end
};

type Tool = { key: string; icon: AppIcon; label: string; onPress: () => unknown };

export function CallToolsSheet({
  open, onClose, onPeople, onChat, captions, recording, onSwitchCamera, speaker, pushToTalk, onEndForAll, children,
}: CallToolsSheetProps) {
  const { large } = useTextSize();
  const { record, stop, withdraw } = recording ?? {};
  const all: (Tool | undefined)[] = [
    onPeople && { key: "people", icon: icons.people, label: "People", onPress: onPeople },
    onChat && { key: "chat", icon: icons.chat, label: "Chat", onPress: onChat },
    captions && {
      key: "captions", icon: icons.captions, label: captions.on ? "Captions are on" : "Captions", onPress: captions.onPress,
    },
    record && { key: "record", icon: icons.record, label: "Record", onPress: record },
    stop && { key: "stop-recording", icon: icons.stop, label: "Stop recording", onPress: stop },
    onSwitchCamera && { key: "switch-camera", icon: icons.switchCamera, label: "Switch camera", onPress: onSwitchCamera },
    speaker && {
      key: "speaker", icon: speaker.large ? icons.people : icons.fullScreen,
      label: speaker.large ? "Show everyone" : "Large speaker", onPress: () => speaker.onChange(!speaker.large),
    },
  ];
  const tools = all.filter((tool): tool is Tool => !!tool);
  const run = (action: () => unknown) => () => {
    onClose();
    void action();
  };
  return (
    <Sheet open={open} title="More" onClose={onClose}>
      <View style={styles.grid}>
        {tools.map(({ key, icon, label, onPress }) => (
          <Tile
            key={key} kind="action" icon={icon} label={label} onPress={run(onPress)} testID={`call-tool-${key}`}
            style={large ? styles.half : styles.third}
          />
        ))}
      </View>
      {pushToTalk ? (
        <OnOff
          icon={icons.micOn}
          label="Push to talk"
          detail={pushToTalk.on ? "Hold the button to talk" : "The microphone stays as you set it"}
          value={pushToTalk.on}
          onChange={pushToTalk.onChange}
        />
      ) : null}
      {withdraw ? (
        <MenuRow
          icon={icons.notAllowed} label="Take back my consent" detail="The recording stops"
          onPress={run(withdraw)} testID="call-tool-withdraw"
        />
      ) : null}
      {onEndForAll ? (
        <MenuRow
          icon={icons.leave} label="End for everyone" detail="Nobody can go on here"
          danger onPress={run(onEndForAll)} testID="call-tool-end-for-all"
        />
      ) : null}
      {children}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.near, padding: space.lg },
  // Three in a line, two with large text; the space between them is not part of the share
  third: { width: "31%" },
  half: { width: "48%" },
});
