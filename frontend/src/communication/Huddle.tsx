import { Button } from '@/components/ui/button';
import { useEffect, useRef, useState } from 'react';
import { Headphones, MessageSquareText, Users } from 'lucide-react';
import {
  huddleBadge,
  huddleTitle,
  rosterSummary,
  type HuddleJoinOptions,
  type HuddleState,
} from '../../../shared/communication/huddles';
import { STAGE_MAX_AUDIENCE } from '../../../shared/communication/stage';
import WebinarCard from './WebinarCard';
import { messageLink } from '../../../shared/communication/messageLink';

/** While somebody is in the session, the roster is re-read this often. */
export const HUDDLE_REFRESH_MS = 15_000;

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

/**
 * The room's huddle or voice room (T034.03): its name, the occupied badge,
 * who is in it, and Join / Start. Joining rings nobody. Room owners and
 * moderators of a channel also define, rename, archive, restore and delete
 * the channel's persistent voice room here. A reader who may not join (an
 * announcement channel, an archived room) sees the roster only.
 */
export default function HuddleCard({
  conversation,
  companyId,
  revision = 0,
  command,
  nameOf,
  userId,
  canAct,
  busy,
  inSession,
  onJoin,
}: {
  conversation: string;
  companyId?: string;
  revision?: number;
  command: Command;
  nameOf: (userId: string) => string;
  userId: string;
  /** Calls are allowed here and now (browser, readiness, room policy). */
  canAct: boolean;
  busy?: boolean;
  /** This browser is in the room's session right now. */
  inSession?: boolean;
  onJoin?: (options: HuddleJoinOptions & { kind: 'audio' | 'video' }) => Promise<void>;
}) {
  const [state, setState] = useState<HuddleState | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [naming, setNaming] = useState<'create' | 'rename' | null>(null);
  const [name, setName] = useState('');
  const [thread, setThread] = useState(false);
  const sequence = useRef(0);
  const alive = useRef(true);
  async function load() {
    const current = ++sequence.current;
    try {
      const next = await command<HuddleState>(`/conversations/${conversation}/huddle`, undefined, 'GET');
      if (alive.current && current === sequence.current) setState(next && typeof next === 'object' ? next : null);
    } catch {
      // An older server (no huddles) or a room this person can no longer
      // read: show nothing rather than a stale roster.
      if (alive.current && current === sequence.current) setState(null);
    }
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    void load();
  }, [conversation, revision, inSession]);
  const occupied = (state?.session?.occupied ?? 0) > 0;
  useEffect(() => {
    if (!occupied) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, HUDDLE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [occupied, conversation]);
  if (!state) return null;
  const { voiceRoom, session } = state;
  if (!voiceRoom && !session && !state.canJoin && !state.canManage) return null;
  const badge = huddleBadge(state);
  const title = huddleTitle(state);
  const roster = rosterSummary(session?.roster, (id) => (id === userId ? 'You' : nameOf(id)));
  const archived = voiceRoom?.state === 'archived';
  const notes =
    voiceRoom?.threadRootId && companyId
      ? messageLink(window.location.origin, { companyId, conversationId: conversation, messageId: voiceRoom.threadRootId })
      : '';
  async function act(work: () => Promise<unknown>) {
    if (working) return;
    setWorking(true);
    setError('');
    try {
      await work();
      await load();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setWorking(false);
    }
  }
  const saveName = () =>
    act(async () => {
      if (naming === 'create') await command(`/conversations/${conversation}/voice-room`, { name: name.trim() });
      else if (voiceRoom)
        await command(`/conversations/${conversation}/voice-room`, { expectedVersion: voiceRoom.version, name: name.trim() }, 'PATCH');
      setNaming(null);
    });
  // T043: a stage has an audience; only a moderator starts it.
  const stage = !!voiceRoom?.stage;
  const changeRoom = (change: Record<string, unknown>) =>
    act(() => command(`/conversations/${conversation}/voice-room`, { expectedVersion: voiceRoom!.version, ...change }, 'PATCH'));
  const join = state.canJoin && canAct && !inSession && onJoin;
  return (
    <section className="connect-huddle" aria-label={voiceRoom ? `Voice room ${title}` : 'Huddle'}>
      <div className="connect-huddle-head">
        <Headphones size={14} aria-hidden="true" />
        <strong>{title}</strong>
        {stage && <span className="connect-hint">{`Stage, up to ${voiceRoom!.audienceCap ?? 0} listeners`}</span>}
        {archived && <span className="connect-hint">Archived</span>}
        {badge ? (
          <span className="connect-huddle-badge" role="status" aria-label={badge.label}>
            <Users size={12} aria-hidden="true" />
            {badge.occupied}
          </span>
        ) : (
          <span className="connect-hint">{voiceRoom ? 'Nobody is here' : 'No huddle right now'}</span>
        )}
      </div>
      {!!roster && <p className="connect-hint">{`${roster} ${session!.roster.length === 1 && roster !== 'You' ? 'is' : 'are'} ${stage ? 'on this stage' : 'here'}.`}</p>}
      {!state.canJoin && (voiceRoom || session) && !archived && (
        <p className="connect-hint">
          {stage && !session
            ? 'The stage has not started. A moderator starts it.'
            : 'You can see who is here, but you cannot join in this room.'}
        </p>
      )}
      {stage && join && <p className="connect-hint">You join with your microphone off.</p>}
      <div className="connect-call-actions">
        {join && (
          <>
            <Button
              className="button button-primary button-small"
              disabled={busy || working}
              onClick={() => void act(() => onJoin!({ kind: voiceRoom?.kind === 'video' ? 'video' : 'audio', startThread: !voiceRoom && !session && thread, ...(stage || session?.call.stage ? { stage: true as const } : {}) }))}
            >
              <Headphones size={14} aria-hidden="true" />
              {session ? `Join ${voiceRoom ? title : 'huddle'}` : stage ? `Start ${title}` : voiceRoom ? `Join ${title}` : 'Start huddle'}
            </Button>
            {!voiceRoom && !session && (
              <label className="connect-hint">
                <input type="checkbox" checked={thread} onChange={(e) => setThread(e.target.checked)} /> Post a thread
                message
              </label>
            )}
          </>
        )}
        {!!notes && (
          <a className="button button-secondary button-small" href={notes}>
            <MessageSquareText size={14} aria-hidden="true" />
            Notes thread
          </a>
        )}
      </div>
      {state.canManage && (
        <div className="connect-huddle-manage">
          {naming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) void saveName();
              }}
            >
              <label>
                Voice room name
                <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus />
              </label>
              <Button type="submit" className="button button-primary button-small" disabled={working || !name.trim()}>
                {naming === 'create' ? 'Create voice room' : 'Rename'}
              </Button>
              <Button type="button" className="button button-secondary button-small" onClick={() => setNaming(null)}>
                Cancel
              </Button>
            </form>
          ) : voiceRoom ? (
            <>
              <Button
                className="button button-secondary button-small"
                disabled={working}
                onClick={() => {
                  setName(voiceRoom.name);
                  setNaming('rename');
                }}
              >
                Rename
              </Button>
              <Button
                className="button button-secondary button-small"
                disabled={working}
                onClick={() =>
                  void act(() =>
                    command(`/conversations/${conversation}/voice-room`, { expectedVersion: voiceRoom.version, archived: !archived }, 'PATCH'),
                  )
                }
              >
                {archived ? 'Restore voice room' : 'Archive voice room'}
              </Button>
              {!archived && (
                <Button
                  className="button button-secondary button-small"
                  // Fixed while people are in it: they joined under the other rules.
                  disabled={working || !!session}
                  onClick={() => void changeRoom({ stage: !stage })}
                >
                  {stage ? 'Make it a normal voice room' : 'Make it a stage'}
                </Button>
              )}
              {stage && !archived && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const limit = Number(new FormData(e.currentTarget).get('cap'));
                    if (Number.isInteger(limit) && limit >= 1 && limit <= STAGE_MAX_AUDIENCE) void changeRoom({ audienceCap: limit });
                  }}
                >
                  <label>
                    Audience limit
                    <input key={voiceRoom.version} name="cap" type="number" min={1} max={STAGE_MAX_AUDIENCE} required defaultValue={voiceRoom.audienceCap} />
                  </label>
                  <Button type="submit" className="button button-secondary button-small" disabled={working}>
                    Save limit
                  </Button>
                </form>
              )}
              <Button
                className="button button-secondary button-small connect-danger"
                disabled={working}
                onClick={() => {
                  if (!window.confirm(`Delete the voice room "${voiceRoom.name}"? Anyone in it is disconnected. Its notes thread stays in the channel.`)) return;
                  void act(() => command(`/conversations/${conversation}/voice-room`, { expectedVersion: voiceRoom.version }, 'DELETE'));
                }}
              >
                Delete voice room
              </Button>
            </>
          ) : (
            <Button
              className="button button-secondary button-small"
              disabled={working}
              onClick={() => {
                setName('');
                setNaming('create');
              }}
            >
              Add a voice room to this channel
            </Button>
          )}
        </div>
      )}
      {stage && (
        <WebinarCard conversation={conversation} command={command} revision={revision} nameOf={nameOf} userId={userId} />
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </section>
  );
}
