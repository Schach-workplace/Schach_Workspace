import { useEffect, useRef, useState } from 'react';
import { useLocalParticipant, useMaybeRoomContext, useRemoteParticipants } from '@livekit/components-react';
import { RoomEvent } from 'livekit-client';
import { Mic, Video } from 'lucide-react';
import { mayPublishNow } from '../../../shared/communication/callPermissions';
import { ApiError } from '../data/api';
import { communicationRequest } from './api';

/**
 * M8-T15.6: what people in an ordinary call ask of the call and of each
 * other: video in a voice call, "Ask to unmute", and one presenter at a time.
 * The server says in `can` what the person may ask for; an older server says
 * nothing, and then nothing here is shown.
 */

/** GET /calls/{call}, as far as the call screen reads it. */
export interface CallAnswer {
  call?: { kind?: string; state?: string; phase?: string };
  participants?: { userId: string; state: string }[];
  can?: { video?: boolean; present?: boolean; askUnmute?: boolean };
  /** What the person may publish now. */
  publish?: { sources?: unknown };
  /** Who presents; "" for nobody. */
  presenterId?: string;
  unmuteRequest?: { userId: string; at: string };
}

const IN_CALL = ['accepted', 'admitted', 'connecting', 'media_active', 'reconnecting'];
const ASK_AGAIN_MS = 10_000;
// The new rights reach the media server a moment after the answer.
const RIGHTS_TRIES = 40;
const RIGHTS_WAIT_MS = 250;

interface CallRoomLike {
  on(event: string, listener: (publication?: { source?: string }) => void): unknown;
  off(event: string, listener: (publication?: { source?: string }) => void): unknown;
  localParticipant?: {
    permissions?: { canPublish?: boolean; canPublishSources?: readonly number[] };
    isScreenShareEnabled?: boolean;
    setCameraEnabled?(enabled: boolean): Promise<unknown>;
    setMicrophoneEnabled?(enabled: boolean): Promise<unknown>;
    setScreenShareEnabled?(enabled: boolean): Promise<unknown>;
  };
}

interface RequestProps {
  company: string;
  callId: string;
  userId: string;
  /** The other person of a direct call; undefined in a group call. */
  peerName?: string;
  answer: CallAnswer;
  /** What a request changed, ahead of the next read of the call. */
  onAnswer: (change: Partial<CallAnswer>) => void;
  onError: (message: string) => void;
}

const useRoom = () => useMaybeRoomContext() as unknown as CallRoomLike | undefined;
const messageOf = (e: unknown) => (e instanceof Error && e.message ? e.message : 'This did not work. Try again.');
const post = <T,>(company: string, callId: string, action: string, body: object) =>
  communicationRequest<T>(company, `/calls/${encodeURIComponent(callId)}/${action}`, { method: 'POST', body });

/** Buttons for the call controls: Video, and Ask to unmute in a direct call. */
export function CallRequestButtons({ company, callId, userId, peerName, answer, onAnswer, onError }: RequestProps) {
  const room = useRoom();
  const remote = useRemoteParticipants({
    updateOnlyOn: [RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished],
  });
  const [turningOn, setTurningOn] = useState(false);
  const [asked, setAsked] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!asked) return undefined;
    const timer = window.setTimeout(() => setAsked(false), ASK_AGAIN_MS);
    return () => window.clearTimeout(timer);
  }, [asked]);

  async function turnOnVideo() {
    if (turningOn) return;
    setTurningOn(true);
    onError('');
    try {
      const result = await post<CallAnswer>(company, callId, 'kind', { kind: 'video' });
      // Everyone gets a video call; only this person's camera opens.
      for (let i = 0; i < RIGHTS_TRIES && mounted.current && !mayPublishNow(room?.localParticipant?.permissions, 'camera'); i++) {
        await new Promise((resolve) => window.setTimeout(resolve, RIGHTS_WAIT_MS));
      }
      if (!mounted.current) return;
      onAnswer({ call: result.call, publish: result.publish });
      await room?.localParticipant?.setCameraEnabled?.(true);
    } catch (e) {
      onError(messageOf(e));
    } finally {
      if (mounted.current) setTurningOn(false);
    }
  }

  const peer = peerName === undefined
    ? undefined
    : answer.participants?.find((person) => person.userId !== userId && IN_CALL.includes(person.state));
  const peerMuted = remote.length === 1 && !remote[0].isMicrophoneEnabled;
  async function askToUnmute() {
    if (!peer || asked) return;
    setAsked(true);
    onError('');
    try {
      await post(company, callId, 'ask-unmute', { userId: peer.userId });
    } catch (e) {
      onError(messageOf(e));
    }
  }

  return (
    <>
      {answer.can?.video && (
        <button type="button" className="connect-direct-action" aria-label="Turn on video" aria-disabled={turningOn} onClick={() => void turnOnVideo()}>
          <Video size={20} aria-hidden="true" />
          <span>Video</span>
        </button>
      )}
      {answer.can?.askUnmute && peer && peerMuted && (
        <button type="button" className="connect-direct-action" aria-label={`Ask ${peerName} to unmute`} aria-disabled={asked} onClick={() => void askToUnmute()}>
          <Mic size={20} aria-hidden="true" />
          <span>{asked ? 'Asked' : 'Ask to unmute'}</span>
        </button>
      )}
    </>
  );
}

/**
 * The question to this person, and who presents. It also tells the server
 * when this person starts and stops sharing. The share button is not shown
 * while someone else presents (CallRoom), which also stops a share that
 * someone took over.
 */
export function CallRequestNotices({ company, callId, userId, peerName, answer, onAnswer, onError }: RequestProps) {
  const room = useRoom();
  const { isMicrophoneEnabled, isScreenShareEnabled } = useLocalParticipant();
  const remote = useRemoteParticipants({ updateOnlyOn: [RoomEvent.TrackPublished, RoomEvent.TrackUnpublished] });
  const [closed, setClosed] = useState('');
  const [taking, setTaking] = useState(false);
  const latest = useRef({ onAnswer, onError });
  latest.current = { onAnswer, onError };
  const mayPresent = !!answer.can?.present;

  useEffect(() => {
    if (!room || !mayPresent) return undefined;
    const tell = async (action: 'start' | 'stop') => {
      try {
        const result = await post<{ presenterId?: string }>(company, callId, 'present', { action });
        latest.current.onAnswer({ presenterId: result.presenterId ?? '' });
      } catch (e) {
        // Someone else was a moment faster: one screen at a time.
        if (action === 'start' && e instanceof ApiError && e.code === 'already_presenting') {
          await room.localParticipant?.setScreenShareEnabled?.(false)?.catch(() => undefined);
          latest.current.onError(e.message);
        }
      }
    };
    const published = (publication?: { source?: string }) => {
      if (publication?.source === 'screen_share') void tell('start');
    };
    const unpublished = (publication?: { source?: string }) => {
      if (publication?.source === 'screen_share') void tell('stop');
    };
    room.on(RoomEvent.LocalTrackPublished, published);
    room.on(RoomEvent.LocalTrackUnpublished, unpublished);
    return () => {
      room.off(RoomEvent.LocalTrackPublished, published);
      room.off(RoomEvent.LocalTrackUnpublished, unpublished);
    };
  }, [room, company, callId, mayPresent]);

  const presenter = answer.presenterId ?? '';
  async function presentInstead() {
    if (taking) return;
    setTaking(true);
    onError('');
    try {
      const result = await post<{ presenterId?: string }>(company, callId, 'present', { action: 'start', replaces: presenter });
      onAnswer({ presenterId: result.presenterId ?? '' });
    } catch (e) {
      onError(messageOf(e));
    } finally {
      setTaking(false);
    }
  }
  async function turnOnMicrophone(at: string) {
    try {
      await room?.localParticipant?.setMicrophoneEnabled?.(true);
      setClosed(at);
    } catch (e) {
      onError(messageOf(e));
    }
  }

  const question = answer.unmuteRequest;
  const presenterName = peerName ?? (remote.find((person) => person.isScreenShareEnabled)?.name || 'Someone');
  return (
    <>
      {question && question.at !== closed && !isMicrophoneEnabled && (
        <div role="alert" className="connect-hint">
          {peerName ?? 'Someone in this call'} asks you to turn on your microphone.{' '}
          <button type="button" className="button button-small button-primary" onClick={() => void turnOnMicrophone(question.at)}>Turn on</button>{' '}
          <button type="button" className="button button-small button-secondary" onClick={() => setClosed(question.at)}>Not now</button>
        </div>
      )}
      {!!presenter && presenter !== userId && (
        <div aria-live="polite" className="connect-hint">
          {presenterName} is presenting.{' '}
          {mayPresent && (
            <button type="button" className="button button-small button-secondary" disabled={taking} onClick={() => void presentInstead()}>Present instead</button>
          )}
        </div>
      )}
      {!!presenter && presenter === userId && !isScreenShareEnabled && (
        <p aria-live="polite" className="connect-hint">You can share your screen now.</p>
      )}
    </>
  );
}
