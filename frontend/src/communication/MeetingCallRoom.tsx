// T042: the call screen that follows its person between a meeting's main room
// and its breakout rooms. joinCall (joinCall.ts) connects to the place the
// server says; MeetingCallRoom keeps reading that place (on a realtime frame, and by
// polling) and reconnects when it changed. The microphone and camera keep
// the state they had: a move never unmutes anyone. A call that belongs to
// no meeting behaves exactly as before.
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError } from '../data/api';
import CallRoom, { type CallMedia } from './CallRoom';
import { BreakoutCountdown, BreakoutManager, breakoutFailure } from './BreakoutManager';
import { acquireRealtime } from './realtime';
import { joinCall, type CompanyRequest, type PlacedConnection } from './joinCall';
import {
  BREAKOUT_POLL_MS,
  breakoutNoticeText,
  breakoutPaths,
  isBreakoutNotice,
  parseBreakouts,
  placeChanged,
  type BreakoutPlace,
  type BreakoutView,
} from '../../../shared/communication/breakouts';

const OVER = [404, 410];

type RoomProps = Omit<ComponentProps<typeof CallRoom>, 'connection' | 'media' | 'onMedia' | 'panel'>;

export default function MeetingCallRoom({
  connection: first,
  request,
  company,
  ...room
}: RoomProps & { connection: PlacedConnection; request: CompanyRequest; company?: string }) {
  const { userId, onClose, onDisconnected } = room;
  const callId = first.call.id;
  const meeting = !!first.place;
  const [at, setAt] = useState<{ connection: PlacedConnection; media?: CallMedia }>({ connection: first });
  const [view, setView] = useState<BreakoutView | null>(null);
  const [moving, setMoving] = useState(false);
  const [told, setTold] = useState('');
  const [error, setError] = useState('');
  const alive = useRef(true);
  const movingNow = useRef(false);
  const place = useRef<BreakoutPlace | undefined>(first.place ?? undefined);
  const media = useRef<CallMedia | undefined>(undefined);
  const close = useRef(onClose);
  close.current = onClose;
  // Callers pass a new function on every render; the polling keeps one.
  const ask = useRef(request);
  ask.current = request;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const follow = useCallback(async () => {
    if (movingNow.current) return;
    movingNow.current = true;
    setMoving(true);
    setError('');
    try {
      const next = await joinCall((...args) => ask.current(...args), userId, callId, () => alive.current);
      if (!alive.current) return;
      place.current = next.place ?? undefined;
      setAt({ connection: next, media: media.current });
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof ApiError && OVER.includes(e.status)) close.current();
      else setError(breakoutFailure(e, 'You could not be moved. Trying again.'));
    } finally {
      movingNow.current = false;
      if (alive.current) setMoving(false);
    }
  }, [callId, userId]);

  const show = useCallback(
    (next: BreakoutView) => {
      setView(next);
      if (placeChanged(place.current, next.me)) void follow();
    },
    [follow],
  );
  /** Reads the place; true when it is another one than the connection's. */
  const check = useCallback(async () => {
    const next = parseBreakouts(await ask.current<unknown>(breakoutPaths.forCall(callId), undefined, 'GET'));
    if (!next || !alive.current) return false;
    const changed = placeChanged(place.current, next.me);
    show(next);
    return changed;
  }, [callId, show]);

  useEffect(() => {
    if (!meeting) return;
    const read = () => void check().catch(() => undefined); // The next poll retries.
    read();
    const timer = window.setInterval(read, BREAKOUT_POLL_MS);
    return () => window.clearInterval(timer);
  }, [meeting, check]);
  useEffect(() => {
    if (!meeting || !company) return;
    const lease = acquireRealtime(company, userId);
    if (!lease) return;
    const stop = lease.connection.onModeration((m) => {
      if (m.callId !== callId || !isBreakoutNotice(m.action)) return;
      setTold(breakoutNoticeText(m.action));
      void check().catch(() => undefined);
    });
    return () => {
      stop();
      lease.release();
    };
  }, [meeting, company, userId, callId, check]);

  async function disconnected() {
    if (movingNow.current) return;
    // The server ends the old connection when it moves someone: look where
    // they are before treating it as the end of the call.
    if (meeting) {
      try {
        if (await check()) return;
      } catch {
        // Unknown: close, as without breakout rooms.
      }
      if (!alive.current) return;
    }
    onClose();
    onDisconnected?.();
  }

  async function goBack() {
    if (!view) return;
    setError('');
    try {
      const next = parseBreakouts(await request<unknown>(`${breakoutPaths.base(view.meetingId, view.occurrenceId)}/return`, { generation: view.me.generation }, 'POST'));
      if (next) show(next);
    } catch (e) {
      setError(breakoutFailure(e, 'You could not go back. Retry.'));
      void check().catch(() => undefined);
    }
  }

  const note = view?.announcements[0];
  const panel = meeting && view && (
    <div className="breakout-panel">
      {moving && <p role="status">{view.me.place === 'room' ? `Moving you to ${view.me.roomName}…` : 'Moving you to the main room…'}</p>}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {!moving && told && (
        <p role="status" className="connect-hint">
          {told}
        </p>
      )}
      {view.state === 'open' && (
        <>
          <p>
            <strong>{view.me.place === 'room' ? `Breakout room: ${view.me.roomName}` : 'Main room'}</strong>
            {view.me.canReturn && (
              <Button variant="secondary" size="workspace" className="button button-secondary" disabled={moving} onClick={() => void goBack()}>
                Return to the main room
              </Button>
            )}
          </p>
          {!view.canManage && <BreakoutCountdown view={view} />}
          {note && (
            <p role="status" className="breakout-note">
              <strong>{note.authorName}:</strong> {note.text}
            </p>
          )}
        </>
      )}
      {view.canManage && (
        <details>
          <summary>Breakout rooms</summary>
          <BreakoutManager view={view} request={request} onView={show} />
        </details>
      )}
    </div>
  );
  return (
    <CallRoom
      {...room}
      connection={at.connection}
      media={at.media}
      onMedia={meeting ? (next) => (media.current = next) : undefined}
      onClose={onClose}
      onDisconnected={meeting ? () => void disconnected() : onDisconnected}
      keepOpenOnDisconnect={meeting}
      panel={panel || undefined}
    />
  );
}
