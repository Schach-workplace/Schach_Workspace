// T042: the call screen that follows its person between a meeting's main room
// and its breakout rooms. joinCall (joinCall.ts) connects to the place the
// server says; MeetingCallRoom keeps reading that place (on a realtime frame, and by
// polling) and reconnects when it changed. The microphone and camera keep
// the state they had: a move never unmutes anyone. A call that belongs to
// no meeting behaves exactly as before.
//
// Integration with T033/T039/T043 (CallRoom): each place is its own CallRoom
// (keyed by its token), so a move starts fresh: its own reporter, renewal and
// grant. In a meeting, CallRoom's T039 rejoin (call_token_outdated) asks for a
// token for wherever the person is now (joinCall): the same place renews the
// grant in place, another place replaces the connection (onReplaced). A
// disconnect during a move is no news (following), and before CallRoom closes
// after a disconnect it asks whether that was a move (onRoomEnd).
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError } from '../data/api';
import CallRoom, { type CallConnection, type CallMedia } from './CallRoom';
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

type RoomProps = Omit<ComponentProps<typeof CallRoom>, 'connection' | 'startMedia' | 'onMedia' | 'panel' | 'breakoutTools' | 'following' | 'onRoomEnd' | 'meetingNotes'>;

type MeetingCallRoomProps = RoomProps & {
  connection: PlacedConnection;
  request: CompanyRequest;
  company?: string;
  /** Extra fields of a main-room token request (T028: lifecycleReports). */
  joinBody?: Record<string, unknown>;
  /** The server refused to let the person join again: the screen closed. */
  onRefused?: (error: unknown) => void;
  /** T044: answers a recording waiting for consent on main-room reentry. */
  consent?: <T>(callId: string, join: () => Promise<T>) => Promise<T>;
};

export default function MeetingCallRoom(props: MeetingCallRoomProps) {
  // A call identifies one occurrence's session; user/company changes must
  // retire the old in-memory notes and all pending room work.
  const scope = JSON.stringify([props.company, props.userId, props.connection.call.id]);
  return <MeetingCallSession key={scope} {...props} />;
}

function MeetingCallSession({
  connection: first,
  request,
  company,
  onRefused,
  joinBody,
  consent,
  ...room
}: MeetingCallRoomProps) {
  const { userId, onClose, onDisconnected, rejoin: mainRejoin, onReplaced: mainReplaced } = room;
  const callId = first.call.id;
  const meeting = !!first.place;
  const [at, setAt] = useState<{ connection: PlacedConnection; media?: CallMedia }>({ connection: first });
  const [view, setView] = useState<BreakoutView | null>(null);
  const [moving, setMoving] = useState(false);
  const [told, setTold] = useState('');
  const [error, setError] = useState('');
  const [notes, setNotes] = useState('');
  const alive = useRef(true);
  const movingNow = useRef(false);
  const place = useRef<BreakoutPlace | undefined>(first.place ?? undefined);
  const media = useRef<CallMedia | undefined>(undefined);
  const close = useRef({ onClose, onRefused });
  close.current = { onClose, onRefused };
  // Callers pass a new function on every render; the polling keeps one.
  const ask = useRef(request);
  ask.current = request;
  const extra = useRef(joinBody);
  extra.current = joinBody;
  const agree = useRef(consent);
  agree.current = consent;
  const joinHere = () => {
    const join = () => joinCall((...args) => ask.current(...args), userId, callId, () => alive.current, extra.current);
    return agree.current ? agree.current(callId, join) : join();
  };
  const keep = (next: PlacedConnection): PlacedConnection => ({ ...next, prejoin: first.prejoin });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Connects to where the person is. last: there is no working connection to keep when it fails. */
  const follow = useCallback(async (last = false) => {
    if (movingNow.current) return;
    movingNow.current = true;
    setMoving(true);
    setError('');
    try {
      const next = await joinHere();
      if (!alive.current) return;
      place.current = next.place ?? undefined;
      setAt({ connection: keep(next), media: media.current });
    } catch (e) {
      if (!alive.current) return;
      if (last || (e instanceof ApiError && OVER.includes(e.status))) {
        close.current.onClose();
        if (last) close.current.onRefused?.(e);
      } else setError(breakoutFailure(e, 'You could not be moved. Trying again.'));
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

  // T039: a refused token (a host changed what the person may publish) gets a
  // fresh one, for wherever they are now (CallRoom's rejoin). The same place
  // renews the grant in place; another one replaces the connection.
  async function rejoinHere(): Promise<CallConnection> {
    const next = await joinHere();
    place.current = next.place ?? undefined;
    return keep(next);
  }
  function replaced(next: CallConnection) {
    if (alive.current) setAt({ connection: next as PlacedConnection, media: media.current });
  }
  // Any other end of the connection in a meeting may be a move: look before
  // treating it as the end of the call.
  function roomEnd() {
    if (movingNow.current) return true;
    if (!meeting) return false;
    void check()
      .catch(() => false) // Unknown: close, as without breakout rooms.
      .then((moved) => {
        if (moved || !alive.current) return;
        onClose();
        onDisconnected?.();
      });
    return true;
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
    </div>
  );
  return (
    <CallRoom
      {...room}
      key={at.connection.token}
      company={company}
      connection={at.connection}
      startMedia={at.media}
      onMedia={meeting ? (next) => (media.current = next) : undefined}
      onClose={onClose}
      onDisconnected={onDisconnected}
      rejoin={meeting ? rejoinHere : mainRejoin}
      onReplaced={meeting ? replaced : mainReplaced}
      following={() => movingNow.current}
      onRoomEnd={roomEnd}
      panel={panel || undefined}
      breakoutTools={meeting && view?.canManage ? <BreakoutManager view={view} request={request} onView={show} /> : undefined}
      meetingNotes={meeting ? { value: notes, onChange: setNotes } : undefined}
    />
  );
}
