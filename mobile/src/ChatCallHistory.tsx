import { Image, Pressable, Text, Box } from "./GluestackUI";
import type { CallKind } from "./Calls";
import type { Message } from "./Workspace";
import { colors, metrics, space, typeScale } from "./mobileTheme";
import phone from "../assets/tabs/phone.png";
import video from "../assets/tabs/video.png";
import missed from "../assets/tabs/phone-off.png";

export interface ChatCall {
  id: string;
  kind: CallKind;
  state: string;
  createdBy: string;
  createdAt: string;
  answered?: boolean;
  declined?: boolean;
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

/**
 * Projects a legacy call-history row (server state active/ended/missed plus the
 * derived answered/declined flags) onto the timeline label. A call closed by
 * the server after everyone left is `ended` + answered; the unanswered sweeper
 * (call_missed) produces `missed`.
 */
export function callHistoryStatus(call: ChatCall, user?: string) {
  const outgoing = call.createdBy === user;
  return call.declined || call.state === "declined" ? "Declined"
    : call.state === "active" ? "In progress"
    : call.answered ? "Completed"
    : outgoing ? "No answer" : "Missed";
}

export default function ChatCallHistory({ call, user, onCall }: {
  call: ChatCall;
  user?: string;
  onCall?: () => void;
}) {
  const outgoing = call.createdBy === user;
  const kind = call.kind === "video" ? "Video call" : "Voice call";
  const status = callHistoryStatus(call, user);
  const highlight = status === "Missed" || status === "Declined";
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
  return onCall ? (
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
}

const style = {
  row: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", minHeight: metrics.touch, gap: space.md, padding: space.md, borderWidth: 1, borderColor: colors.border, borderRadius: metrics.radius, backgroundColor: colors.surface, maxWidth: "94%" },
  outgoing: { alignSelf: "flex-end", backgroundColor: colors.accentSoft },
  pressed: { opacity: 0.75 },
  copy: { minWidth: 0, flexShrink: 1, gap: space.xs },
  title: { color: colors.text, fontSize: typeScale.support, fontWeight: "600" },
  subtitle: { color: colors.secondary, fontSize: typeScale.meta },
  icon: { width: 20, height: 20, tintColor: colors.accent },
  missedIcon: { tintColor: colors.error },
} as const;
