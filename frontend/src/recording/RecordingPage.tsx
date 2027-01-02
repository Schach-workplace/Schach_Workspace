import { useEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { ParticipantKind, RoomEvent, Track, type RemoteParticipant, type Room } from 'livekit-client';
import { MicOff } from 'lucide-react';
import { initials } from '../../../shared/communication/callLayout';
import { recordingView, type RecordedPerson } from './recordingView';

const CHANGES = [
  RoomEvent.Connected,
  RoomEvent.ParticipantConnected,
  RoomEvent.ParticipantDisconnected,
  RoomEvent.ParticipantNameChanged,
  RoomEvent.TrackPublished,
  RoomEvent.TrackUnpublished,
  RoomEvent.TrackSubscribed,
  RoomEvent.TrackUnsubscribed,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.ActiveSpeakersChanged,
] as const;

const on = (person: RemoteParticipant, source: Track.Source) => {
  const publication = person.getTrackPublication(source);
  return publication && !publication.isMuted ? publication : undefined;
};

/** People of the call. Recorders and other programs are no people. */
const peopleOf = (room: Room) =>
  [...room.remoteParticipants.values()].filter((p) => p.kind !== ParticipantKind.EGRESS && p.kind !== ParticipantKind.INGRESS && p.kind !== ParticipantKind.AGENT);

/** Plays one picture or sound for as long as its track is there. */
function Media({ track, sound = false }: { track?: Track; sound?: boolean }) {
  const element = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const target = element.current;
    if (!track || !target) return;
    track.attach(target);
    return () => void track.detach(target);
  }, [track]);
  return sound ? <audio ref={element} autoPlay /> : <video ref={element} autoPlay playsInline muted />;
}

/** The picture of a recorded call. Only the recorder opens this page. */
export function RecordingPage({ room }: { room: Room }) {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  const [sharedAt] = useState(() => new Map<string, number>());
  useEffect(() => {
    for (const event of CHANGES) room.on(event, changed);
    changed();
    return () => {
      for (const event of CHANGES) room.off(event, changed);
    };
  }, [room]);

  const participants = peopleOf(room);
  const byIdentity = new Map(participants.map((p) => [p.identity, p]));
  const screens = new Set<string>();
  for (const p of participants) {
    const sid = on(p, Track.Source.ScreenShare)?.trackSid;
    if (!sid) continue;
    screens.add(sid);
    if (!sharedAt.has(sid)) sharedAt.set(sid, Date.now() + sharedAt.size);
  }
  for (const sid of sharedAt.keys()) if (!screens.has(sid)) sharedAt.delete(sid);

  const people = participants.map<RecordedPerson>((p) => ({
    identity: p.identity,
    name: p.name?.trim() || 'Participant',
    video: !!on(p, Track.Source.Camera),
    microphone: !!on(p, Track.Source.Microphone),
    speaking: p.isSpeaking,
    spokeAt: p.lastSpokeAt?.getTime() ?? 0,
    sharedAt: sharedAt.get(on(p, Track.Source.ScreenShare)?.trackSid ?? '') ?? 0,
  }));
  const view = recordingView(people);
  const track = (identity: string, source: Track.Source) => on(byIdentity.get(identity)!, source)?.track;

  return (
    <main className={view.sharing ? 'recording recording-shared' : 'recording'} style={{ '--columns': view.columns, '--rows': view.rows } as CSSProperties}>
      {view.sharing && (
        <figure className="recording-screen" aria-label={`${view.sharing.name}'s screen`}>
          <Media track={track(view.sharing.identity, Track.Source.ScreenShare)} />
          <figcaption>{view.sharing.name}'s screen</figcaption>
        </figure>
      )}
      <div className="recording-people">
        {view.shown.map((person) => (
          <figure key={person.identity} aria-label={person.name} data-speaking={person.speaking || undefined}>
            {person.video ? <Media track={track(person.identity, Track.Source.Camera)} /> : <span className="recording-letters">{initials(person.name)}</span>}
            <figcaption>
              {!person.microphone && <MicOff aria-label="Microphone off" />}
              {person.name}
            </figcaption>
          </figure>
        ))}
        {view.more > 0 && (
          <figure aria-label={`${view.more} more`}>
            <span className="recording-letters">+{view.more}</span>
            <figcaption>{view.more} more</figcaption>
          </figure>
        )}
      </div>
      {participants.flatMap((p) =>
        [Track.Source.Microphone, Track.Source.ScreenShareAudio].map((source) => {
          const sound = p.getTrackPublication(source)?.track;
          return sound && <Media key={`${p.identity}:${source}`} track={sound} sound />;
        }),
      )}
    </main>
  );
}
