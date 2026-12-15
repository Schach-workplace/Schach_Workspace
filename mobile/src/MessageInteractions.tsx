import { useEffect, useRef, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import { connectStyle } from "./ConnectPresentation";
import {
  pinLabel,
  reactionLabel,
  reactionName,
  reactionSummaries,
  toggleReaction,
  type MessageInteractions as Summary,
  type ReactionSummary,
} from "../../shared/communication/reactions";

/**
 * Connect 2.0 T011 (C10): every supported reaction with selected state and
 * count, toggle-off, and pin/unpin, all read back from the server.
 */
export default function MessageInteractions({
  root,
  message,
  canReact,
  canPin,
}: {
  /** `/companies/{cid}/conversations/{id}` */
  root: string;
  message: { id: string; revision: number };
  canReact: boolean;
  canPin: boolean;
}) {
  const path = `${root}/messages/${message.id}`;
  const [reactions, setReactions] = useState<ReactionSummary[] | null>(null);
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function load() {
    const result = await client.request<Summary>(`${path}/interactions`);
    if (!alive.current) return;
    setReactions(reactionSummaries(result.reactions));
    setPinned(result.pinned);
  }
  useEffect(() => {
    load().catch((e: Error) => alive.current && setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  async function change(target: string, body: unknown, optimistic: () => void, done: string) {
    setBusy(true);
    setError("");
    optimistic();
    try {
      await client.request(target, "POST", body);
      if (alive.current) setAnnouncement(done);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    }
    // Server state is authoritative: it includes other people's changes.
    await load().catch(() => {});
    if (alive.current) setBusy(false);
  }

  return (
    <Box>
      <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Reactions and pins</Text>
      {reactions && (
        <Box style={ui.row}>
          {reactions.map((reaction) => (
            <Action
              key={reaction.emoji}
              title={reaction.count > 0 ? `${reaction.emoji} ${reaction.count}` : reaction.emoji}
              accessibilityLabel={reactionLabel(reaction)}
              selected={reaction.reacted}
              disabled={!canReact || busy}
              onPress={() => {
                const name = reactionName(reaction.emoji);
                void change(
                  `${path}/reactions`,
                  { emoji: reaction.emoji, active: !reaction.reacted },
                  () => setReactions((rows) => rows && toggleReaction(rows, reaction.emoji)),
                  reaction.reacted ? `${name} reaction removed.` : `${name} reaction added.`,
                );
              }}
            />
          ))}
        </Box>
      )}
      {canPin && reactions && (
        <Action
          title={pinned ? "Unpin message" : "Pin message"}
          accessibilityLabel={pinLabel(pinned)}
          disabled={busy}
          onPress={() =>
            void change(
              `${path}/pin`,
              { pinned: !pinned, expectedRevision: message.revision },
              () => setPinned(!pinned),
              pinned ? "Message unpinned." : "Message pinned.",
            )
          }
        />
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.subtitle}>
          {error}
        </Text>
      )}
      <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
        {announcement}
      </Text>
    </Box>
  );
}
