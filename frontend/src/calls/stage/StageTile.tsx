import type { ReactNode } from 'react';
import { ParticipantTile, type TrackReferenceOrPlaceholder } from '@livekit/components-react';
import { MicOff } from 'lucide-react';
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
  pinned: boolean;
  quality?: CallConnectionQuality;
  badge?: ReactNode;
  actions?: ReactNode;
  onPin?: () => void;
}) {
  const note = tileNote(person, showVideo);
  // Good links are the normal case: a tile only speaks up when one is weak.
  const weak = person.source === 'camera' && !person.local && qualityIndicator(quality)?.weak;
  const classes = ['connect-call-tile', big && 'connect-call-tile-stage', active && 'connect-call-tile-active'];
  return (
    <figure className={classes.filter(Boolean).join(' ')} aria-label={person.label} data-source={person.source}>
      {note ? (
        <div className="lk-participant-tile connect-call-no-video">
          <span className="connect-call-initials" aria-hidden="true">
            {initials(person.name)}
          </span>
          <span>{note}</span>
        </div>
      ) : (
        <ParticipantTile trackRef={trackRef} />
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
                aria-label={pinned ? `Unpin ${person.label}` : `Pin ${person.label}`}
                onClick={onPin}
              >
                {pinned ? 'Unpin' : 'Pin'}
              </button>
            )}
          </span>
        )}
      </figcaption>
    </figure>
  );
}
