import { Button } from '@/components/ui/button';
import { useEffect, useRef, useState } from 'react';
import { useLocalParticipant, useMaybeRoomContext } from '@livekit/components-react';
import { Hand, Mic, Users } from 'lucide-react';
import {
  STAGE_REFRESH_MS,
  normalizeStage,
  silenceStageDevice,
  stageAudienceLabel,
  stageMaySpeak,
  stageOwnActions,
  stageStatus,
  type StageAction,
  type StagePerson,
  type StageRoomLike,
  type StageView,
} from '../../../shared/communication/stage';
import { WebinarQuestions } from './WebinarCard';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

export interface StageContext {
  conversation: string;
  command: Command;
  /** Changes when a room hint arrives (requests, role changes). */
  revision: number;
  nameOf: (userId: string) => string;
}

/**
 * The stage inside the call (T043.01): who speaks, how many listen, the
 * person's own place (ask to speak, accept, step down) and, for a moderator,
 * the queue. Nothing here opens a microphone: `onSources` only lets the call
 * screen show the microphone control, and the person turns it on. When the
 * person leaves the stage, capture on this device stops.
 */
export default function StagePanel({
  conversation,
  command,
  revision,
  nameOf,
  callId,
  userId,
  onSources,
}: StageContext & { callId: string; userId: string; onSources: (sources: string[]) => void }) {
  const room = useMaybeRoomContext() as unknown as StageRoomLike | undefined;
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const canPublish = localParticipant?.permissions?.canPublish;
  const [view, setView] = useState<StageView | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [inviting, setInviting] = useState(false);
  const sequence = useRef(0);
  const alive = useRef(true);
  const path = `/calls/${callId}/stage`;
  async function load() {
    const current = ++sequence.current;
    try {
      const raw = await command<{ stage: unknown }>(path, undefined, 'GET');
      if (alive.current && current === sequence.current) setView(normalizeStage(raw?.stage));
    } catch {
      // The stage ended or access was lost: the call connection ends too.
      // Keep the last view; its controls fail with the server's answer.
    }
  }
  useEffect(() => {
    alive.current = true;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, STAGE_REFRESH_MS);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
    };
  }, [path]);
  useEffect(() => {
    // A permission change at the media server is also news about the role.
    void load();
  }, [path, revision, canPublish]);
  const maySpeak = stageMaySpeak(view, canPublish);
  const sources = maySpeak ? view!.me.sources.join(',') : '';
  useEffect(() => onSources(sources ? sources.split(',') : []), [sources, onSources]);
  const spoke = useRef(false);
  useEffect(() => {
    if (spoke.current && !maySpeak) void silenceStageDevice(room);
    spoke.current = maySpeak;
  }, [maySpeak, room]);
  async function act(action: StageAction, person?: StagePerson) {
    if (working) return;
    setWorking(true);
    setError('');
    try {
      const answer = await command<{ stage: unknown }>(path, {
        action,
        ...(person ? { userId: person.userId, ...(person.revision ? { expectedRevision: person.revision } : {}) } : {}),
      });
      sequence.current++;
      if (alive.current) setView(normalizeStage(answer?.stage) ?? view);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
      void load();
    } finally {
      if (alive.current) setWorking(false);
    }
  }
  if (!view) return null;
  const name = (id: string) => (id === userId ? 'You' : nameOf(id) || 'Someone');
  const busy = new Set([...view.requests, ...view.invited].map((person) => person.userId));
  const invitable = view.listeners.filter((id) => id !== userId && !busy.has(id));
  const row = (person: StagePerson, actions: { action: StageAction; label: string; primary?: boolean }[]) => (
    <li key={person.userId}>
      <span>{name(person.userId)}</span>
      {actions.map(({ action, label, primary }) => (
        <Button
          key={action}
          type="button"
          className={`button button-small ${primary ? 'button-primary' : 'button-secondary'}`}
          disabled={working}
          aria-label={`${label}: ${name(person.userId)}`}
          onClick={() => void act(action, person)}
        >
          {label}
        </Button>
      ))}
    </li>
  );
  return (
    <section className="connect-stage" aria-label="Stage">
      <p role="status" className="connect-stage-status">
        {stageStatus(view.me, isMicrophoneEnabled)}
      </p>
      <div className="connect-call-actions">
        {stageOwnActions(view.me).map(({ action, label, primary }) => (
          <Button
            key={action}
            type="button"
            className={`button button-small ${primary ? 'button-primary' : 'button-secondary'}`}
            disabled={working}
            onClick={() => void act(action)}
          >
            {action === 'request' && <Hand size={14} aria-hidden="true" />}
            {label}
          </Button>
        ))}
      </div>
      <h4>
        <Mic size={14} aria-hidden="true" /> On stage
      </h4>
      <ul aria-label="Speakers">
        {view.speakers.map((person) =>
          row(person, view.me.moderator && person.userId !== userId ? [{ action: 'demote', label: 'Move to audience' }] : []),
        )}
        {!view.speakers.length && <li className="connect-hint">Nobody is on stage.</li>}
      </ul>
      <p className="connect-hint">
        <Users size={12} aria-hidden="true" /> {stageAudienceLabel(view)}
      </p>
      {view.me.moderator && (
        <>
          {!!view.requests.length && (
            <>
              <h4>
                <Hand size={14} aria-hidden="true" /> Asking to speak
              </h4>
              <ul aria-label="Requests to speak">
                {view.requests.map((person) =>
                  row(person, [
                    { action: 'approve', label: 'Bring on stage', primary: true },
                    { action: 'decline', label: 'Decline' },
                  ]),
                )}
              </ul>
            </>
          )}
          {!!view.invited.length && (
            <>
              <h4>Invited</h4>
              <ul aria-label="Invited to speak">
                {view.invited.map((person) => row(person, [{ action: 'withdraw_invite', label: 'Withdraw invitation' }]))}
              </ul>
            </>
          )}
          {!!invitable.length && (
            <Button
              type="button"
              className="button button-secondary button-small"
              aria-expanded={inviting}
              onClick={() => setInviting(!inviting)}
            >
              Invite a listener to speak
            </Button>
          )}
          {inviting && !!invitable.length && (
            <ul aria-label="Listeners">
              {invitable.map((id) => row({ userId: id, revision: 0 }, [{ action: 'invite', label: 'Invite to speak' }]))}
            </ul>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      <WebinarQuestions conversation={conversation} command={command} revision={revision} nameOf={nameOf} userId={userId} />
    </section>
  );
}
