// M9-T12.2 and M9-T13.3: Meeting tools, opened with More in a meeting. A tool that this person may not use, or that
// this server does not have, is left out: the page leaves out its function. The page has one word for what is
// open, so opening the next sheet closes this one.
import type { ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { icons, type AppIcon } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";
import { Tile } from "../../../ui/Tile";
import { useTextSize } from "../../../ui/useMotion";
import { ReactionRow } from "./ReactionRow";
import type { MeetingLive } from "./useMeetingLive";

export type MeetingToolsSheetProps = {
  open: boolean;
  onClose: () => void;
  live: MeetingLive;
  /** People in the waiting room. Only for host and co-host. */
  waiting?: number;
  onPeople: () => void;
  onChat: () => void;
  onNotes: () => void;
  onPolls: () => void;
  /** Captions run already, or this person may start them. */
  onCaptions?: () => void;
  /** Only when this person may record (canRecord and available) or may stop it (canStop). */
  recording?: { running: boolean; onPress: () => void };
  /** People of the chat. Only for the organizer (canManage of the meeting). */
  onInvite?: () => void;
  /** Guest link. Only for host and co-host (canManage of the waiting room). */
  onShareLink?: () => void;
  /** Only for host and co-host (canManage of the small groups). */
  onSmallGroups?: () => void;
  onAskToPresent?: () => void;
  /** Only while the camera is on. */
  onSwitchCamera?: () => void;
  children?: ReactNode; // rows of the page, at the end
};

type Tool = { icon: AppIcon; label: string; detail?: string; testID: string; onPress?: () => void };

export function MeetingToolsSheet({
  open,
  onClose,
  live,
  waiting = 0,
  onPeople,
  onChat,
  onNotes,
  onPolls,
  onCaptions,
  recording,
  onInvite,
  onShareLink,
  onSmallGroups,
  onAskToPresent,
  onSwitchCamera,
  children,
}: MeetingToolsSheetProps) {
  const say = useMessage();
  const { width } = useWindowDimensions();
  const { large } = useTextSize();
  const columns = large ? 2 : 3;
  const tile = Math.floor((width - 2 * space.lg - (columns - 1) * space.near) / columns);
  const raised = !!live.myHand;

  const close = () => {
    live.clearProblem();
    onClose();
  };
  async function changeHand() {
    if (!(await (raised ? live.lowerHand() : live.raiseHand()))) return;
    close();
    say({ kind: "done", title: raised ? "Hand lowered" : "Hand raised" });
  }

  const tools: Tool[] = [
    { icon: icons.people, label: "People", detail: waiting ? `${waiting} waiting` : undefined, testID: "tool-people", onPress: onPeople },
    { icon: icons.chat, label: "Meeting chat", detail: live.news ? "New messages" : undefined, testID: "tool-chat", onPress: onChat },
    {
      icon: icons.raiseHand,
      label: raised ? "Lower hand" : "Raise hand",
      testID: "tool-hand",
      onPress: live.canAct ? () => void changeHand() : undefined,
    },
    { icon: icons.captions, label: "Captions", testID: "tool-captions", onPress: onCaptions },
    {
      icon: recording?.running ? icons.stop : icons.record,
      label: recording?.running ? "Stop recording" : "Record",
      testID: "tool-record",
      onPress: recording?.onPress,
    },
    { icon: icons.notes, label: "My notes", testID: "tool-notes", onPress: onNotes },
    { icon: icons.invite, label: "Invite", testID: "tool-invite", onPress: onInvite },
    { icon: icons.guestLink, label: "Share link", testID: "tool-link", onPress: onShareLink },
    { icon: icons.smallGroups, label: "Small groups", testID: "tool-groups", onPress: onSmallGroups },
    { icon: icons.present, label: "Ask to present", testID: "tool-ask-present", onPress: onAskToPresent },
    { icon: icons.kpis, label: "Polls", testID: "tool-polls", onPress: onPolls },
    { icon: icons.switchCamera, label: "Switch camera", testID: "tool-switch-camera", onPress: onSwitchCamera },
  ];

  return (
    <Sheet open={open} title="Meeting tools" onClose={close}>
      {/* Above the reactions: the sheet grows upwards, so no button moves under a finger that taps fast */}
      {live.problem ? (
        <View style={styles.notice}>
          <Notice kind="red" text={live.problem} />
        </View>
      ) : null}
      {live.canAct ? <ReactionRow onReact={(emoji) => void live.react(emoji)} /> : null}
      {live.loadError ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text={live.loadError}
            action={live.stopped ? undefined : { label: "Try again", onPress: live.retry }}
          />
        </View>
      ) : null}
      <View style={styles.tiles}>
        {tools.map(({ onPress, ...tool }) =>
          onPress ? <Tile key={tool.testID} kind="action" {...tool} onPress={onPress} style={{ width: tile }} /> : null,
        )}
      </View>
      {children}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  tiles: { paddingTop: space.snug, paddingHorizontal: space.lg, flexDirection: "row", flexWrap: "wrap", gap: space.near },
});
