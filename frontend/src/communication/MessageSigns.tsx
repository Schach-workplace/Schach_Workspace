import { useState } from 'react';
import { reactionLabel, type ReactionSummary } from '../../../shared/communication/reactions';
import './MessageInteractions.css';

export type MessageSignsProps = {
  reactions?: readonly ReactionSummary[];
  canReact: boolean;
  /** Adds or takes back my reaction. The changed message then comes from the server. */
  onReact: (emoji: string, active: boolean) => Promise<unknown>;
};

/** The reactions of a message, under it. A press adds the same one or takes it back. */
export default function MessageSigns({ reactions = [], canReact, onReact }: MessageSignsProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const shown = reactions.filter(({ count }) => count > 0);
  if (!shown.length) return null;
  async function react({ emoji, reacted }: ReactionSummary) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onReact(emoji, !reacted);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Your reaction was not saved. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="connect-message-signs" role="group" aria-label="Reactions">
      {shown.map((one) => (
        <button
          type="button"
          key={one.emoji}
          aria-pressed={one.reacted}
          aria-label={reactionLabel(one)}
          disabled={!canReact}
          onClick={() => void react(one)}
        >
          <span aria-hidden="true">{one.emoji}</span>
          <span aria-hidden="true">{one.count}</span>
        </button>
      ))}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
