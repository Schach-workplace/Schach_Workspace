import { useEffect, useRef, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import { connectStyle } from "./ConnectPresentation";
import {
  STALE_INTERACTIONS,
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
  const [revision, setRevision] = useState(message.revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [stale, setStale] = useState(false);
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
    // Pin with the server's revision so an edit while the sheet is open does
    // not turn a pin into a stale-revision conflict.
    setRevision(typeof result.revision === "number" ? result.revision : message.revision);
    setLoadError("");
    setStale(false);
  }
  function retryLoad() {
    setLoadError("");
    load().catch((e: Error) => alive.current && setLoadError(e.message));
  }
  useEffect(() => {
    setRevision(message.revision);
    retryLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  async function change(target: string, body: unknown, optimistic: () => void, done: string) {
    const previous = { reactions, pinned };
    setBusy(true);
    setError("");
    optimistic();
    try {
      await client.request(target, "POST", body);
      if (alive.current) setAnnouncement(done);
    } catch (e) {
      if (!alive.current) return;
      setReactions(previous.reactions);
      setPinned(previous.pinned);
      setError((e as Error).message);
    }
    // Server state is authoritative: it includes other people's changes.
    try {
      await load();
    } catch {
      if (alive.current) {
        setStale(true);
        setAnnouncement(STALE_INTERACTIONS);
      }
    }
    if (alive.current) setBusy(false);
  }

  const problem = [error, stale ? STALE_INTERACTIONS : ""].filter(Boolean).join(". ");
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
              { pinned: !pinned, expectedRevision: revision },
              () => setPinned(!pinned),
              pinned ? "Message unpinned." : "Message pinned.",
            )
          }
        />
      )}
      {!!loadError && (
        <>
          <Text accessibilityRole="alert" style={ui.subtitle}>
            Reactions and pin state could not be loaded: {loadError}
          </Text>
          <Action title="Retry loading reactions" onPress={retryLoad} />
        </>
      )}
      {!!problem && (
        <Text accessibilityRole="alert" style={ui.subtitle}>
          {problem}
        </Text>
      )}
      <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
        {announcement}
      </Text>
    </Box>
  );
}
