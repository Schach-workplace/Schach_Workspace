// Connect 2.0 T011 (C10): supported reactions and accessible labels shared by
// web and native clients. The backend validation list lives in
// backend/platform/communication_interactions.go and
// TestCommunicationReactionsMatchSharedRegistry fails when the two drift.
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

/** Every supported reaction in display order, filled from a server summary. */
export function reactionSummaries(reactions: readonly ReactionSummary[] = []): ReactionSummary[] {
  const byEmoji = new Map(reactions.map((reaction) => [reaction.emoji, reaction]));
  return COMMUNICATION_REACTIONS.map(({ emoji }) => ({
    emoji,
    count: Math.max(0, byEmoji.get(emoji)?.count ?? 0),
    reacted: byEmoji.get(emoji)?.reacted ?? false,
  }));
}

/** Optimistic local toggle; the server summary replaces it after refresh. */
export function toggleReaction(reactions: readonly ReactionSummary[], emoji: string): ReactionSummary[] {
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
