import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import type { MessageReceipt } from "../../../../../shared/communication/receipts";
import { usePressOnce } from "../../../ui/Button";
import { icons, type AppIcon } from "../../../ui/icons";
import { border, color, radius, size, space, stroke, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { ReplyQuote, type ReplyQuoteProps } from "./ReplyQuote";

export type BubbleState = "waiting" | "sending" | "sent" | "received" | "seen" | "notSent";

// Something inside or beside the bubble that a finger can press and a screen reader offers as an action
export type BubbleAction = { name: string; label: string; onPress: () => void };

export type BubbleProps = {
  name: string; // who wrote it
  own?: boolean; // my message: right and charcoal
  showName?: boolean; // in a group, on the first message of a person
  words: string; // what it says in one line, for the screen reader: "Photo"
  time: string; // ready words: "4:12 pm"
  state?: BubbleState; // only for my own messages
  seenBy?: number; // in a group: "Seen by 5". Without it: "Seen"
  edited?: boolean;
  removed?: boolean; // the bubble keeps its place and says "Message removed"
  automated?: boolean | string; // written by an automation, with its name if it is known
  guest?: boolean | string; // a person from outside, with the organisation
  forwarded?: string; // "Forwarded from Site team"
  quote?: Omit<ReplyQuoteProps, "own" | "silent">; // the first message, when this is an answer
  bare?: boolean; // without a bubble around it, for big emoji
  controls?: boolean; // the content has its own buttons (voice note, meeting card), so it is not one big button
  chosen?: boolean; // selected by a long press: an orange edge
  follows?: boolean; // right after another message of the same person
  onPress?: () => void; // what a tap does. Without it a tap opens the options
  onOptions?: () => void; // reply, forward, copy and so on. A long press always opens them
  hint?: string; // what a tap does, for the screen reader
  actions?: readonly BubbleAction[]; // links in the text
  after?: ReactNode; // under the bubble: ReactionSign, TaskButton
  children?: ReactNode;
  testID?: string;
};

// What the parts for photos, files and voice notes hand on to the bubble
export type BubbleFrameProps = Omit<BubbleProps, "words" | "bare" | "controls" | "onPress" | "hint" | "children">;

const STATE: Record<BubbleState, { icon: AppIcon; words: string }> = {
  waiting: { icon: icons.time, words: "Waiting for internet" },
  sending: { icon: icons.time, words: "Sending" },
  sent: { icon: icons.check, words: "Sent" },
  received: { icon: icons.delivered, words: "Received" },
  seen: { icon: icons.delivered, words: "Seen" },
  notSent: { icon: icons.missing, words: "Not sent" },
};

// A large group and a channel have no receipt: then the message is only "Sent", never "Seen"
export function sentState(receipt: MessageReceipt | null, direct: boolean): Pick<BubbleProps, "state" | "seenBy"> {
  if (!receipt || receipt.state === "sent") return { state: "sent" };
  if (receipt.state === "delivered") return { state: "received" };
  return direct ? { state: "seen" } : { state: "seen", seenBy: receipt.seenBy.length };
}

export type SignLineProps = { icon: AppIcon; children: string; own?: boolean };

// Small sign and its word, inside a bubble
export function SignLine({ icon: Icon, children, own = false }: SignLineProps) {
  const ink = own ? color.messageDetail : color.sub;
  return (
    <View style={styles.sign}>
      <Icon size={size.metaIcon} color={ink} strokeWidth={stroke.icon} />
      <Text style={[styles.signWords, { color: ink }]}>{children}</Text>
    </View>
  );
}

const named = (word: string, more: boolean | string) => (typeof more === "string" && more ? `${word}, ${more}` : word);
// "The slab is finished. 4:10 pm" but "Photo, 4:10 pm"
const pause = (words: string) => (/[.!?…]$/.test(words) ? `${words} ` : `${words}, `);
const nothing = () => undefined;

// One message. The content comes from outside: MessageText, or a ready card
export function Bubble({
  name,
  own = false,
  showName = false,
  words,
  time,
  state,
  seenBy,
  edited = false,
  removed = false,
  automated = false,
  guest = false,
  forwarded,
  quote,
  bare = false,
  controls = false,
  chosen = false,
  follows = false,
  onPress,
  onOptions,
  hint,
  actions = [],
  after,
  children,
  testID,
}: BubbleProps) {
  const { large } = useTextSize();
  const tap = usePressOnce(onPress ?? onOptions ?? nothing);
  const pressable = !removed && Boolean(onPress ?? onOptions);
  const plain = bare && !removed;
  const dark = own && !plain;

  const labels: { icon: AppIcon; words: string }[] = [];
  if (automated && !removed) labels.push({ icon: icons.settings, words: named("Sent automatically", automated) });
  if (guest) labels.push({ icon: icons.person, words: named("Guest", guest) });
  if (forwarded && !removed) labels.push({ icon: icons.forward, words: forwarded });

  const now = own && !removed && state ? STATE[state] : null;
  const stateWords = now && state === "seen" && seenBy ? `Seen by ${seenBy}` : now?.words;
  const changed = edited && !removed;

  const who = [own ? "You" : name, ...labels.map((label) => label.words)].join(", ");
  const what = removed ? "Message removed" : quote ? `Answer to ${quote.name}. ${words}` : words;
  const end = [time, changed && "edited", stateWords].filter(Boolean).join(", ");
  const sentence = `${who}: ${pause(what)}${end}`;

  const offered: BubbleAction[] = [];
  if (!removed) {
    if (quote?.onPress) offered.push({ name: "quote", label: `Go to the message of ${quote.name}`, onPress: quote.onPress });
    offered.push(...actions);
    if (onPress && onOptions) offered.push({ name: "options", label: "Open the options", onPress: onOptions });
  }
  const spoken = {
    accessibilityLabel: sentence,
    accessibilityHint: pressable ? (hint ?? (onPress ? undefined : "Opens the options of this message")) : undefined,
    accessibilityActions: offered.length ? offered.map((action) => ({ name: action.name, label: action.label })) : undefined,
    onAccessibilityAction: (event: AccessibilityActionEvent) =>
      offered.find((action) => action.name === event.nativeEvent.actionName)?.onPress(),
  };

  const ink = dark ? color.messageDetail : color.sub;
  const foot = (
    <>
      {changed ? (
        <>
          <icons.edit size={size.metaIcon} color={ink} strokeWidth={stroke.icon} />
          <Text style={[styles.time, { color: ink }]}>Edited</Text>
        </>
      ) : null}
      <Text style={[styles.time, { color: ink }]}>{time}</Text>
      {now ? (
        <>
          <now.icon size={size.metaIcon} color={ink} strokeWidth={stroke.icon} />
          <Text style={[styles.time, { color: ink }]}>{stateWords}</Text>
        </>
      ) : null}
    </>
  );
  const footLook = [styles.foot, !now && styles.footAlone];

  const inside = (
    <>
      {/* With controls inside, the line at the foot reads the whole sentence, so these words are not read twice */}
      <View aria-hidden={controls && !removed}>
        {showName && !own ? <Text style={styles.name}>{name}</Text> : null}
        {labels.map((label) => (
          <SignLine key={label.words} icon={label.icon} own={dark}>
            {label.words}
          </SignLine>
        ))}
      </View>
      {quote && !removed ? <ReplyQuote {...quote} own={dark} silent={!controls} /> : null}
      {removed ? (
        <SignLine icon={icons.remove} own={dark}>
          Message removed
        </SignLine>
      ) : (
        children
      )}
      {controls && pressable ? (
        <Pressable onPress={tap} onLongPress={onOptions} accessibilityRole="button" {...spoken} style={footLook}>
          {foot}
        </Pressable>
      ) : controls && !removed ? (
        <View accessible {...spoken} style={footLook}>
          {foot}
        </View>
      ) : (
        <View style={footLook}>{foot}</View>
      )}
    </>
  );

  const look = [
    styles.bubble,
    own ? styles.own : styles.other,
    plain && styles.bare,
    chosen && styles.chosen,
    { maxWidth: large ? ("100%" as const) : WIDEST },
  ];
  const single = controls && !removed ? { accessible: false } : { accessible: true, ...spoken };

  return (
    <View style={[styles.line, own && styles.lineOwn, follows && styles.follows]}>
      {pressable ? (
        <Pressable
          onPress={tap}
          onLongPress={onOptions}
          {...single}
          focusable={!controls}
          accessibilityRole={controls ? undefined : "button"}
          testID={testID}
          style={({ pressed }) => [look, pressed && (plain ? styles.pressedBare : own ? styles.pressedOwn : styles.pressed)]}
        >
          {inside}
        </Pressable>
      ) : (
        <View {...single} testID={testID} style={look}>
          {inside}
        </View>
      )}
      {after}
    </View>
  );
}

// Not in the theme yet, see the report of M7-T04: size.bubbleWidest
const WIDEST = 304;

const styles = StyleSheet.create({
  line: { alignItems: "flex-start", marginTop: space.md },
  lineOwn: { alignItems: "flex-end" },
  follows: { marginTop: space.xs },
  bubble: {
    minHeight: size.bubble,
    paddingTop: space.snug + border.line, // 7 in the design
    paddingHorizontal: space.near + border.line, // 11 in the design
    paddingBottom: space.snug,
    borderWidth: border.control,
    borderRadius: radius.card,
  },
  other: { backgroundColor: color.card, borderColor: color.line, borderBottomLeftRadius: radius.bubbleCorner },
  own: { backgroundColor: color.ink, borderColor: color.ink, borderBottomRightRadius: radius.bubbleCorner },
  bare: { backgroundColor: "transparent", borderColor: "transparent" },
  chosen: { borderColor: color.orange },
  pressed: { backgroundColor: color.soft },
  pressedOwn: { backgroundColor: color.barRaised },
  pressedBare: { opacity: 0.7 },
  name: { ...text.metaStrong, color: color.ink },
  sign: { flexDirection: "row", alignItems: "center", gap: space.xs },
  signWords: { ...text.meta, flexShrink: 1 },
  foot: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "flex-end",
    columnGap: space.xs,
  },
  footAlone: { paddingRight: space.xs }, // the design keeps the place of the ticks
  time: text.time,
});
