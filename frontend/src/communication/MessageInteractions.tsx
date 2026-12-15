import { useEffect, useRef, useState } from 'react';
import { Pin, PinOff, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  STALE_INTERACTIONS,
  pinLabel,
  reactionLabel,
  reactionName,
  reactionSummaries,
  toggleReaction,
  type MessageInteractions as Summary,
  type ReactionSummary,
} from '../../../shared/communication/reactions';
import './MessageInteractions.css';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

/**
 * Connect 2.0 T011 (C10): every supported reaction with selected state and
 * count, toggle-off, and pin/unpin, all read back from the server.
 */
export default function MessageInteractions({
  conversationId,
  message,
  canReact,
  canPin,
  command,
}: {
  conversationId: string;
  message: { id: string; revision: number };
  canReact: boolean;
  canPin: boolean;
  command: Command;
}) {
  const root = `/conversations/${conversationId}/messages/${message.id}`;
  const [reactions, setReactions] = useState<ReactionSummary[] | null>(null);
  const [pinned, setPinned] = useState(false);
  const [revision, setRevision] = useState(message.revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [stale, setStale] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function load() {
    const result = await command<Summary>(`${root}/interactions`, undefined, 'GET');
    if (!alive.current) return;
    setReactions(reactionSummaries(result.reactions));
    setPinned(result.pinned);
    // Pin with the revision the server reports, so an edit while the sheet is
    // open does not turn a pin into a stale-revision conflict.
    setRevision(typeof result.revision === 'number' ? result.revision : message.revision);
    setLoadError('');
    setStale(false);
  }
  function retryLoad() {
    setLoadError('');
    load().catch((e: Error) => alive.current && setLoadError(e.message));
  }
  useEffect(() => {
    setRevision(message.revision);
    retryLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  async function change(path: string, body: unknown, optimistic: () => void, done: string) {
    const previous = { reactions, pinned };
    setBusy(true);
    setError('');
    optimistic();
    try {
      await command(path, body);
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

  function react(reaction: ReactionSummary) {
    const name = reactionName(reaction.emoji);
    void change(
      `${root}/reactions`,
      { emoji: reaction.emoji, active: !reaction.reacted },
      () => setReactions((rows) => rows && toggleReaction(rows, reaction.emoji)),
      reaction.reacted ? `${name} reaction removed.` : `${name} reaction added.`,
    );
  }

  function pin() {
    void change(
      `${root}/pin`,
      { pinned: !pinned, expectedRevision: revision },
      () => setPinned(!pinned),
      pinned ? 'Message unpinned.' : 'Message pinned.',
    );
  }

  return (
    <div className="connect-action-group" role="group" aria-label="Reactions and pin">
      <h3>Reactions</h3>
      {reactions && (
        <div className="connect-reaction-row">
          {reactions.map((reaction) => (
            <button
              type="button"
              key={reaction.emoji}
              className="connect-reaction"
              aria-pressed={reaction.reacted}
              aria-label={reactionLabel(reaction)}
              disabled={!canReact || busy}
              onClick={() => react(reaction)}
            >
              <span aria-hidden="true">{reaction.emoji}</span>
              {reaction.count > 0 && <span aria-hidden="true">{reaction.count}</span>}
            </button>
          ))}
        </div>
      )}
      {canPin && reactions && (
        <Button aria-label={pinLabel(pinned)} disabled={busy} onClick={pin}>
          {pinned ? <PinOff size={16} aria-hidden="true" /> : <Pin size={16} aria-hidden="true" />}
          <span>{pinned ? 'Unpin' : 'Pin'}</span>
        </Button>
      )}
      {loadError && (
        <>
          <p role="alert">Reactions and pin state could not be loaded: {loadError}</p>
          <Button onClick={retryLoad}>
            <RotateCw size={16} aria-hidden="true" />
            <span>Retry loading reactions</span>
          </Button>
        </>
      )}
      {(error || stale) && (
        <p role="alert">{[error, stale ? STALE_INTERACTIONS : ''].filter(Boolean).join('. ')}</p>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
