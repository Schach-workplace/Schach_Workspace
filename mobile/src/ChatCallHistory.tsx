import { Image, Pressable, Text, Box } from "./GluestackUI";
import type { CallKind } from "./Calls";
import type { Message } from "./Workspace";
import { callHistoryStatus, callKindLabel } from "../../shared/communication/callHistory";
import { isSessionCall } from "../../shared/communication/huddles";
import { colors, metrics, space, typeScale } from "./mobileTheme";
import phone from "../assets/tabs/phone.png";
import video from "../assets/tabs/video.png";
import missed from "../assets/tabs/phone-off.png";

export interface ChatCall {
  id: string;
  kind: CallKind;
  state: string;
  /** T028 canonical phase; absent on rows written before it. */
  phase?: string;
  createdBy: string;
  createdAt: string;
  answered?: boolean;
  declined?: boolean;
  /** T034: "huddle" or "voice_room" for a session that rang nobody. */
  mode?: string;
  meeting?: boolean;
  meetingId?: string;
  occurrenceId?: string;
}

export type ChatEntry = Message | ChatCall;
export const isChatCall = (item: ChatEntry): item is ChatCall => "kind" in item;

export function chatEntries(messages: Message[], calls: ChatCall[], hasMore: boolean): ChatEntry[] {
  const oldest = hasMore ? Date.parse(messages[0]?.createdAt ?? "") : -Infinity;
  const visible = calls.filter((call) => Date.parse(call.createdAt) >= oldest).slice().reverse();
  const entries: ChatEntry[] = [];
  let next = 0;
  for (const message of messages) {
    while (next < visible.length && Date.parse(visible[next].createdAt) <= Date.parse(message.createdAt)) {
      entries.push(visible[next++]);
    }
    entries.push(message);
  }
  return [...entries, ...visible.slice(next)];
}

// Shared with the web call history so both clients use the same labels (T008.03).
export { callHistoryStatus };

export default function ChatCallHistory({ call, user, onCall, onRecap }: {
  call: ChatCall;
  user?: string;
  onCall?: () => void;
  /** T046: opens the recap of a completed call. */
  onRecap?: () => void;
}) {
  const outgoing = call.createdBy === user;
  // T034: a session rang nobody, so it is never missed or unanswered, and its
  // row never re-dials a ringing call (it is joined from the Calls screen).
  const session = isSessionCall(call);
  const meeting = !!(call.meeting || call.meetingId || call.occurrenceId);
  const kind = meeting ? "Meeting" : session ? (call.mode === "voice_room" ? "Voice room" : "Huddle") : callKindLabel(call.kind);
  const status = meeting || session ? (call.state === "active" ? "In progress" : "Ended") : callHistoryStatus(call, user);
  const highlight = status === "Missed" || status === "Declined";
  if (session || meeting) onCall = undefined;
  const time = new Date(call.createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const direction = outgoing ? "Outgoing" : "Incoming";
  const content = (
    <>
      <Image accessible={false} source={highlight && call.kind !== "video" ? missed : call.kind === "video" ? video : phone} style={[style.icon, highlight && style.missedIcon]} />
      <Box style={style.copy}>
        <Text style={style.title}>{kind} · {status}</Text>
        <Text style={style.subtitle}>{direction} · {time}</Text>
      </Box>
    </>
  );
  const row = onCall ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${kind}, ${status}, ${direction}, ${time}`}
      accessibilityHint="Calls this conversation again."
      style={({ pressed }) => [style.row, outgoing && style.outgoing, pressed && style.pressed]}
      onPress={onCall}
    >
      {content}
    </Pressable>
  ) : <Box style={[style.row, outgoing && style.outgoing]}>{content}</Box>;
  if (!onRecap || status !== "Completed") return row;
  return (
    <Box>
      {row}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Recap of this ${kind.toLowerCase()}`}
        style={({ pressed }) => [style.recap, outgoing && style.recapOutgoing, pressed && style.pressed]}
        onPress={onRecap}
      >
        <Text style={style.recapText}>Recap</Text>
      </Pressable>
    </Box>
  );
}

const style = {
  row: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", minHeight: metrics.touch, gap: space.md, padding: space.md, borderWidth: 1, borderColor: colors.border, borderRadius: metrics.radius, backgroundColor: colors.surface, maxWidth: "94%" },
  outgoing: { alignSelf: "flex-end", backgroundColor: colors.accentSoft },
  pressed: { opacity: 0.75 },
  recap: { alignSelf: "flex-start", minHeight: metrics.touch, justifyContent: "center", paddingHorizontal: space.md },
  recapOutgoing: { alignSelf: "flex-end" },
  recapText: { color: colors.accent, fontSize: typeScale.support, fontWeight: "600" },
  copy: { minWidth: 0, flexShrink: 1, gap: space.xs },
  title: { color: colors.text, fontSize: typeScale.support, fontWeight: "600" },
  subtitle: { color: colors.secondary, fontSize: typeScale.meta },
  icon: { width: 20, height: 20, tintColor: colors.accent },
  missedIcon: { tintColor: colors.error },
} as const;
