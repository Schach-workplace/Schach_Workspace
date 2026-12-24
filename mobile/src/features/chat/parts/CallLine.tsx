import { StyleSheet, Text, View } from "react-native";
import { callHistoryStatus, callKindLabel } from "../../../../../shared/communication/callHistory";
import { isSessionCall } from "../../../../../shared/communication/huddles";
import { Button } from "../../../ui/Button";
import { icons, type AppIcon } from "../../../ui/icons";
import { avatar, border, color, radius, size, space, stroke, text } from "../../../ui/theme";
import { Bubble } from "./Bubble";
import { spokenLength } from "./VoiceBubble";
import type { ChatCall } from "./chatEntries";

export type CallLineProps = {
  call: ChatCall;
  user?: string; // my id: my own calls stand at the right
  name: string; // who called
  time: string; // ready words: "2:44 pm"
  showName?: boolean; // in a group
  follows?: boolean;
  onCall?: () => void; // calls back. Never used for a call that runs, a huddle, a voice room or a meeting
  onOpen?: () => void; // opens the meeting, its result, or a call that still runs
  onRecap?: () => void; // the result of a finished call
  testID?: string;
};

export type CallWords = {
  icon: AppIcon;
  title: string;
  detail: string;
  spokenDetail: string;
  problem: boolean; // red sign
  callsBack: boolean;
  finished: boolean; // people talked, so there can be a recap
};

// Seconds that people were connected, or nothing when the server does not say
export function callLength({ connectedAt, endedAt }: Pick<ChatCall, "connectedAt" | "endedAt">): number | undefined {
  const seconds = (Date.parse(endedAt ?? "") - Date.parse(connectedAt ?? "")) / 1000;
  return Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : undefined;
}

// 4:12, or 1:04:12
function clock(seconds: number): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

export function callWords(call: ChatCall, user?: string): CallWords {
  const runs = call.state === "active";
  const meeting = Boolean(call.meeting || call.meetingId || call.occurrenceId);
  const words = (icon: AppIcon, title: string, detail: string, more: Partial<CallWords> = {}): CallWords => ({
    icon,
    title,
    detail,
    spokenDetail: detail,
    problem: false,
    callsBack: false,
    finished: false,
    ...more,
  });

  // These rang nobody, so nobody missed them
  if (meeting) return words(icons.meetings, "Meeting", runs ? "In progress" : "Ended");
  if (isSessionCall(call)) {
    const room = call.mode === "voice_room";
    return words(room ? icons.sound : icons.people, room ? "Voice room" : "Huddle", runs ? "In progress" : "Ended");
  }

  const kind = callKindLabel(call.kind);
  const sign = call.kind === "video" ? icons.cameraOn : icons.call;
  const problem = { problem: true, callsBack: true };
  const mine = call.createdBy === user;
  const status = callHistoryStatus(call, user);
  switch (status) {
    case "In progress":
      return words(sign, kind, "In progress");
    case "Completed": {
      const length = callLength(call);
      const shown = length === undefined ? "" : clock(length);
      const spoken = length === undefined ? "" : spokenLength(length);
      if (call.phase === "failed") {
        return words(icons.missedCall, `${kind}, cut`, shown ? `${shown}, network dropped` : "Network dropped", {
          ...problem,
          finished: true,
          spokenDetail: spoken ? `${spoken}, network dropped` : "Network dropped",
        });
      }
      return words(sign, kind, shown || "Ended", { callsBack: true, finished: true, spokenDetail: spoken || "Ended" });
    }
    case "Missed":
      return words(icons.missedCall, `Missed ${kind.toLowerCase()}`, "You did not answer", problem);
    case "Declined":
      return words(icons.missedCall, kind, !mine && call.declined ? "You declined" : "Declined", problem);
    case "Failed":
      return words(icons.missedCall, kind, "Failed, could not connect", problem);
    case "Cancelled":
    case "No answer":
      return words(icons.missedCall, kind, status, problem);
  }
}

// A call as a line of the chat
export function CallLine({
  call,
  user,
  name,
  time,
  showName,
  follows,
  onCall,
  onOpen,
  onRecap,
  testID,
}: CallLineProps) {
  const own = call.createdBy === user;
  const { icon: Icon, title, detail, spokenDetail, problem, callsBack, finished } = callWords(call, user);
  const press = callsBack ? onCall : onOpen;
  const ink = own ? color.onBar : color.ink;
  return (
    <Bubble
      own={own}
      name={name}
      showName={showName}
      words={`${title}, ${spokenDetail}`}
      time={time}
      follows={follows}
      onPress={press}
      hint={press ? (callsBack ? "Calls back" : "Opens it") : undefined}
      testID={testID}
      after={
        finished && onRecap ? (
          <Button label="Recap" spokenLabel={`Recap of the ${title.toLowerCase()}, ${time}`} onPress={onRecap} style={styles.recap} />
        ) : undefined
      }
    >
      <View style={styles.call}>
        <View style={[styles.sign, problem && styles.problem]}>
          <Icon size={size.fieldIcon} color={color.white} strokeWidth={stroke.icon} />
        </View>
        <View style={styles.words}>
          <Text style={[styles.title, { color: ink }]}>{title}</Text>
          <Text style={[styles.detail, { color: ink }]}>{detail}</Text>
        </View>
      </View>
    </Bubble>
  );
}

// Not in the theme yet, see the report of M7-T04: size.callBubble
const NARROWEST = 210;

const styles = StyleSheet.create({
  call: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.near + border.line, // 11 in the design
    minWidth: NARROWEST,
    paddingVertical: space.xs,
  },
  sign: {
    width: avatar.bar,
    height: avatar.bar,
    borderRadius: radius.pill,
    backgroundColor: color.sub,
    alignItems: "center",
    justifyContent: "center",
  },
  problem: { backgroundColor: color.danger },
  words: { flexShrink: 1 },
  title: text.rowTitle,
  detail: text.meta,
  recap: { marginTop: space.snug, alignSelf: "auto" },
});
