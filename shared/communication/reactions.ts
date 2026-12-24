// Connect 2.0 T011 (C10): the first-choice reactions and accessible labels
// shared by web and native clients. Any other single emoji is accepted too
// (isReactionEmoji). The backend list and rule live in
// backend/platform/communication_interactions.go and
// communication_message_extras.go; TestCommunicationReactionsMatchSharedRegistry
// and TestMobileChatReactionRuleMatchesSharedRule fail when they drift.
export const COMMUNICATION_REACTIONS = [
  { emoji: "👍", name: "Thumbs up" },
  { emoji: "👎", name: "Thumbs down" },
  { emoji: "❤️", name: "Heart" },
  { emoji: "🎉", name: "Celebrate" },
  { emoji: "✅", name: "Done" },
  { emoji: "👀", name: "Looking" },
  { emoji: "❓", name: "Question" },
] as const;

export interface ReactionSummary {
  emoji: string;
  count: number;
  reacted: boolean;
}

export interface MessageInteractions {
  messageId: string;
  revision: number;
  pinned: boolean;
  reactions: ReactionSummary[];
}

// The ranges are written out: not every JavaScript engine of a phone knows
// \p{Extended_Pictographic}, and an unknown name in a pattern stops the app.
const SKIN = "[\\u{1F3FB}-\\u{1F3FF}]";
const PICTURE =
  "[\\u{1F004}\\u{1F0CF}\\u{1F18E}\\u{1F191}-\\u{1F19A}\\u{1F201}-\\u{1F251}\\u{1F300}-\\u{1F64F}\\u{1F680}-\\u{1F6FF}\\u{1F7E0}-\\u{1F7F0}\\u{1F900}-\\u{1F9FF}\\u{1FA70}-\\u{1FAFF}]";
const OLD_PICTURE =
  "[\\u{231A}\\u{231B}\\u{23E9}-\\u{23EC}\\u{23F0}\\u{23F3}\\u{25FD}\\u{25FE}\\u{2614}\\u{2615}\\u{2648}-\\u{2653}\\u{267F}\\u{2693}\\u{26A1}\\u{26AA}\\u{26AB}\\u{26BD}\\u{26BE}\\u{26C4}\\u{26C5}\\u{26CE}\\u{26D4}\\u{26EA}\\u{26F2}\\u{26F3}\\u{26F5}\\u{26FA}\\u{26FD}\\u{2705}\\u{270A}\\u{270B}\\u{2728}\\u{274C}\\u{274E}\\u{2753}-\\u{2755}\\u{2757}\\u{2795}-\\u{2797}\\u{27B0}\\u{27BF}\\u{2B1B}\\u{2B1C}\\u{2B50}\\u{2B55}]";
/** An emoji only with the picture mark or a skin colour. */
const SIGN =
  "[\\u{A9}\\u{AE}\\u{203C}\\u{2049}\\u{2122}\\u{2139}\\u{2190}-\\u{2BFF}\\u{3030}\\u{303D}\\u{3297}\\u{3299}\\u{1F170}-\\u{1F17F}]";
/** What may follow a joining mark, so two whole emoji never pass as one. */
const JOINED =
  "[\\u{2194}\\u{2195}\\u{2620}\\u{2640}\\u{2642}\\u{2695}\\u{2696}\\u{26A7}\\u{2708}\\u{2744}\\u{2764}\\u{27A1}\\u{2B1B}\\u{1F308}\\u{1F32B}\\u{1F33E}\\u{1F373}\\u{1F37C}\\u{1F384}\\u{1F393}\\u{1F3A4}\\u{1F3A8}\\u{1F3EB}\\u{1F3ED}\\u{1F430}\\u{1F466}-\\u{1F469}\\u{1F48B}\\u{1F4A5}\\u{1F4A8}\\u{1F4AB}\\u{1F4BB}\\u{1F4BC}\\u{1F525}\\u{1F527}\\u{1F52C}\\u{1F5E8}\\u{1F680}\\u{1F692}\\u{1F7E9}\\u{1F7EB}\\u{1F91D}\\u{1F9AF}-\\u{1F9B3}\\u{1F9BA}\\u{1F9BC}\\u{1F9BD}\\u{1F9D1}\\u{1F9D2}\\u{1FA70}\\u{1FA79}\\u{1FAEF}]";
const MARK = "\\u{FE0F}";
const ONE_EMOJI = new RegExp(
  "^(?:" +
    "\\u{1F3F4}[\\u{E0020}-\\u{E007E}]+\\u{E007F}" +
    "|[\\u{1F1E6}-\\u{1F1FF}]{2}" +
    `|[0-9#*]${MARK}?\\u{20E3}` +
    `|(?:(?:${PICTURE}|${OLD_PICTURE})${MARK}?${SKIN}?|${SIGN}(?:${MARK}${SKIN}?|${SKIN}))` +
    `(?:\\u{200D}${JOINED}${MARK}?${SKIN}?){0,4}` +
    ")$",
  "u",
);

/** True for exactly one emoji: the server takes it as a reaction. */
export function isReactionEmoji(text: string): boolean {
  return text.length <= 32 && (COMMUNICATION_REACTIONS.some(({ emoji }) => emoji === text) || ONE_EMOJI.test(text));
}

/**
 * The first-choice reactions in display order, filled from a server summary,
 * then every other emoji that somebody used.
 */
export function reactionSummaries(reactions: readonly ReactionSummary[] = []): ReactionSummary[] {
  const byEmoji = new Map(reactions.map((reaction) => [reaction.emoji, reaction]));
  const first = COMMUNICATION_REACTIONS.map(({ emoji }) => ({
    emoji: emoji as string,
    count: Math.max(0, byEmoji.get(emoji)?.count ?? 0),
    reacted: byEmoji.get(emoji)?.reacted ?? false,
  }));
  return [
    ...first,
    ...reactions.filter(({ emoji, count }) => count > 0 && !first.some((known) => known.emoji === emoji)),
  ];
}

/** Optimistic local toggle; the server summary replaces it after refresh. */
export function toggleReaction(reactions: readonly ReactionSummary[], emoji: string): ReactionSummary[] {
  if (!reactions.some((reaction) => reaction.emoji === emoji)) {
    return [...reactions, { emoji, count: 1, reacted: true }];
  }
  return reactions.map((reaction) =>
    reaction.emoji !== emoji
      ? reaction
      : {
          ...reaction,
          reacted: !reaction.reacted,
          count: Math.max(0, reaction.count + (reaction.reacted ? -1 : 1)),
        },
  );
}

export function reactionName(emoji: string): string {
  return COMMUNICATION_REACTIONS.find((reaction) => reaction.emoji === emoji)?.name ?? emoji;
}

/** Screen-reader label announcing the count, the caller's state and the action. */
export function reactionLabel({ emoji, count, reacted }: ReactionSummary): string {
  const people = count === 1 ? "1 reaction" : `${count} reactions`;
  const state = reacted ? "including yours" : "you have not reacted";
  return `${reactionName(emoji)} ${emoji}: ${people}, ${state}. ${reacted ? "Remove your reaction" : "Add reaction"}.`;
}

/** Shown and announced when a change failed and the server state could not be re-read. */
export const STALE_INTERACTIONS = "Reactions may be out of date — reopen to refresh";

export function pinLabel(pinned: boolean): string {
  return pinned
    ? "Unpin message. Currently pinned for everyone in this conversation."
    : "Pin message for everyone in this conversation. Currently not pinned.";
}
