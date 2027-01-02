import { useEffect, useState, type ReactNode, type SyntheticEvent } from 'react';
import { ParticipantTile, type TrackReferenceOrPlaceholder } from '@livekit/components-react';
import { RemoteTrackPublication, Track, TrackEvent, TrackPublication } from 'livekit-client';
import { MicOff, Pin, PinOff } from 'lucide-react';
import type { CallConnectionQuality } from '../../../../shared/communication/callAdaptive';
import { initials, type StagePerson } from '../../../../shared/communication/callLayout';
import { tileNote } from '../../../../shared/communication/callStage';
import { qualityIndicator } from '../../../../shared/communication/callVideo';

/** Connection quality as bars and words (T041.02). */
export function QualityBars({ quality, prefix = '' }: { quality?: CallConnectionQuality; prefix?: string }) {
  const indicator = qualityIndicator(quality);
  if (!indicator) return null;
  return (
    <span className={`connect-call-quality${indicator.weak ? ' connect-call-quality-weak' : ''}`} title={prefix + indicator.label}>
      <span className="connect-call-quality-bars" aria-hidden="true">
        {[1, 2, 3].map((bar) => (
          <i key={bar} data-on={bar <= indicator.bars ? '' : undefined} />
        ))}
      </span>
      <span className="sr-only">{prefix + indicator.label}</span>
      <span className="connect-call-quality-label" aria-hidden="true">
        {indicator.label}
      </span>
    </span>
  );
}

/** One person or shared screen: video or the reason there is none, name, state and pin. */
export function StageTile({
  person,
  trackRef,
  big,
  showVideo,
  active,
  connect = false,
  hidden = false,
  pinned,
  quality,
  badge,
  actions,
  onPin,
}: {
  person: StagePerson;
  trackRef: TrackReferenceOrPlaceholder;
  big: boolean;
  showVideo: boolean;
  active: boolean;
  connect?: boolean;
  hidden?: boolean;
  pinned: boolean;
  quality?: CallConnectionQuality;
  badge?: ReactNode;
  actions?: ReactNode;
  onPin?: () => void;
}) {
  const note = tileNote(person, showVideo);
  const publication = trackRef.publication;
  const track = publication?.track;
  const [readyTrack, setReadyTrack] = useState<Track>();
  const [failedTrack, setFailedTrack] = useState<Track>();
  const [failedPublication, setFailedPublication] = useState<TrackPublication>();
  useEffect(() => {
    if (!connect || !(publication instanceof RemoteTrackPublication)) return;
    const failed = () => setFailedPublication(publication);
    const recovered = () => setFailedPublication(undefined);
    publication.on(TrackEvent.SubscriptionFailed, failed);
    publication.on(TrackEvent.Subscribed, recovered);
    return () => {
      publication.off(TrackEvent.SubscriptionFailed, failed);
      publication.off(TrackEvent.Subscribed, recovered);
    };
  }, [connect, publication]);
  const videoReady = (event: SyntheticEvent) => {
    if (event.target instanceof HTMLVideoElement) {
      setReadyTrack(track);
      setFailedTrack(undefined);
    }
  };
  const videoWaiting = (event: SyntheticEvent) => {
    if (event.target instanceof HTMLVideoElement) setReadyTrack(undefined);
  };
  const videoFailed = (event: SyntheticEvent) => {
    if (event.target instanceof HTMLVideoElement) setFailedTrack(track);
  };

  // An unmuted camera publication is independent of its received video. The
  // overlay remains until video data arrives, and a stalled/failed subscription
  // has its own state, even while the audio call continues.
  const unavailable = (publication instanceof RemoteTrackPublication &&
    publication.permissionStatus === TrackPublication.PermissionStatus.NotAllowed) ||
    (!!publication && failedPublication === publication && !publication.isSubscribed) ||
    (!!track && (failedTrack === track || track.streamState === Track.StreamState.Paused));
  const receptionNote = connect && !note && (unavailable ? 'Video temporarily unavailable' :
    !publication?.isSubscribed || !track || readyTrack !== track ? 'Waiting for video' : '');
  // Good links are the normal case: a tile only speaks up when one is weak.
  const weak = person.source === 'camera' && !person.local && qualityIndicator(quality)?.weak;
  // My own tile is called "You", but the letters come from my name. It is not known before the call is connected.
  const mine = trackRef.participant.name;
  const letters = !person.local ? initials(person.name) : mine ? initials(mine) : '';
  const classes = ['connect-call-tile', big && 'connect-call-tile-stage', active && 'connect-call-tile-active'];
  return (
    <figure className={classes.filter(Boolean).join(' ')} aria-label={person.label} data-source={person.source} hidden={hidden}
      onLoadedDataCapture={connect ? videoReady : undefined} onPlayingCapture={connect ? videoReady : undefined}
      onWaitingCapture={connect ? videoWaiting : undefined} onErrorCapture={connect ? videoFailed : undefined}>
      {note ? (
        <div className="lk-participant-tile connect-call-no-video">
          {letters && <span className="connect-call-initials" aria-hidden="true">{letters}</span>}
          <span>{note}</span>
        </div>
      ) : (
        <ParticipantTile trackRef={trackRef} />
      )}
      {receptionNote && (
        <div className="connect-call-reception-note connect-call-no-video" role="status">
          {letters && <span className="connect-call-initials" aria-hidden="true">{letters}</span>}
          <span>{receptionNote}</span>
        </div>
      )}
      <figcaption>
        <span className="connect-call-tile-name">
          <span>{person.label}</span>
          {person.micOff && <MicOff size={14} role="img" aria-label="Microphone off" />}
          {weak && <QualityBars quality={quality} />}
          {badge}
        </span>
        {(actions || onPin) && (
          <span className="connect-call-tile-actions">
            {actions}
            {onPin && (
              <button
                type="button"
                className="connect-call-pin"
                data-pin={person.key}
                aria-pressed={pinned}
                title={pinned ? 'Unpin' : 'Pin'}
                aria-label={pinned ? `Unpin ${person.label}` : `Pin ${person.label}`}
                onClick={onPin}
              >
                {pinned ? <PinOff size={18} aria-hidden="true" /> : <Pin size={18} aria-hidden="true" />}
              </button>
            )}
          </span>
        )}
      </figcaption>
    </figure>
  );
}
