import type { ReactNode } from 'react';
import { useMaybeRoomContext, useRemoteParticipants } from '@livekit/components-react';
import { AudioLines, Mic, MicOff, Phone } from 'lucide-react';
import type { Participant } from 'livekit-client';
import { initials } from '../../../../shared/communication/callLayout';
import './voiceStage.css';

type VoiceParticipant = Pick<Participant, 'identity' | 'name' | 'isSpeaking' | 'isMicrophoneEnabled'>;

function participantName(participant?: VoiceParticipant, fallback = 'Participant') {
  return participant?.name?.trim() || fallback;
}

function voiceState(participant?: VoiceParticipant) {
  if (participant?.isMicrophoneEnabled === false) return 'Muted';
  if (participant?.isSpeaking) return 'Speaking';
  return participant?.isMicrophoneEnabled === true ? 'Listening' : 'Microphone status unavailable';
}

function ParticipantAvatar({ name }: { name: string }) {
  return <span className="connect-voice-avatar" aria-hidden="true">{initials(name)}</span>;
}

function VoiceActivity({ participant, self = false }: { participant?: VoiceParticipant; self?: boolean }) {
  const state = voiceState(participant);
  return (
    <span className="connect-voice-activity" data-speaking={state === 'Speaking'}>
      {state === 'Speaking' ? <AudioLines aria-hidden="true" size={18} /> :
        state === 'Muted' ? <MicOff aria-hidden="true" size={18} /> : <Mic aria-hidden="true" size={18} />}
      {self && state === 'Listening' ? 'Microphone on' : state}
    </span>
  );
}

/** The room is the source of joined people and audio state for both voice modes. */
export function VoiceCallStage({ direct, peerName, status }: {
  direct: boolean;
  peerName?: string;
  status?: ReactNode;
}) {
  const room = useMaybeRoomContext();
  // The participant observer includes active-speaker, mute and publication events,
  // including local media changes, so the room's local participant stays current.
  const remote = useRemoteParticipants().filter((participant) => !!participant.identity);
  const local = room?.localParticipant;
  const people: VoiceParticipant[] = local?.identity ? [local, ...remote] : remote;

  if (direct) {
    const peer = remote[0];
    const name = participantName(peer, peerName?.trim() || 'Participant');
    return (
      <section className="connect-voice-stage connect-voice-direct" aria-label="Voice call participants">
        <div className="connect-voice-topline"><Phone aria-hidden="true" size={15} /> Voice call</div>
        <div className="connect-voice-main">
          <div className="connect-voice-identity">
            <ParticipantAvatar name={name} />
            <div className="connect-voice-identity-copy">
              <h2>{name}</h2>
              {status}
              {peer ? <VoiceActivity participant={peer} /> : <p className="connect-voice-pending">Waiting for participant</p>}
            </div>
          </div>
        </div>
        {local?.identity && (
          <div className="connect-voice-bottom">
            <ParticipantAvatar name={participantName(local, 'You')} />
            <div><strong>You</strong><VoiceActivity participant={local} self /></div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="connect-voice-stage connect-voice-group" aria-label="Voice call participants">
      <header className="connect-voice-group-heading">
        <div>
          <h2>In this call</h2>
          <p>{people.length === 1 ? '1 participant' : `${people.length} participants`}</p>
        </div>
        {status}
      </header>
      <ul className="connect-voice-grid" aria-label="Joined participants" tabIndex={0}>
        {people.map((participant) => {
          const self = participant.identity === local?.identity;
          const name = participantName(participant, self ? 'You' : 'Participant');
          return (
            <li key={participant.identity} className="connect-voice-person" data-speaking={voiceState(participant) === 'Speaking'}>
              <ParticipantAvatar name={name} />
              <div className="connect-voice-person-copy">
                <h3>{name}{self && name !== 'You' && <small> (You)</small>}</h3>
                <VoiceActivity participant={participant} self={self} />
              </div>
            </li>
          );
        })}
      </ul>
      {!people.length && <p className="connect-voice-pending">Waiting for participants</p>}
    </section>
  );
}
