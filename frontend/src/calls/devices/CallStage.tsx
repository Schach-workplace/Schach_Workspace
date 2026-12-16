import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ParticipantTile,
  isTrackReference,
  useIsMuted,
  useMaybeRoomContext,
  useTracks,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import {
  callLayout,
  galleryColumns,
  pinLostNotice,
  tileKey,
  type LayoutMode,
  type LayoutTile,
} from '../../../../shared/communication/callLayout';
import type { DeviceRoomLike } from './deviceRoom';
import { DEVICE_ROOM_EVENTS } from './webDevices';
import './callDevices.css';

type TrackRef = ReturnType<typeof useTracks>[number];

function participantName(ref: TrackRef) {
  const participant = ref.participant as { name?: string; identity?: string; isLocal?: boolean };
  if (participant.isLocal) return 'You';
  return participant.name || participant.identity || 'Participant';
}

function tileName(ref: TrackRef) {
  const name = participantName(ref);
  if (ref.source !== Track.Source.ScreenShare) return name;
  return name === 'You' ? 'Your screen' : `${name}'s screen`;
}

function StageTile({ trackRef }: { trackRef: TrackRef }) {
  const muted = useIsMuted(trackRef);
  if (
    !trackRef.participant.isLocal &&
    trackRef.source === Track.Source.Camera &&
    (muted || !isTrackReference(trackRef))
  ) {
    return (
      <div className="lk-participant-tile connect-call-camera-off">
        <span role="status">Their camera is off</span>
      </div>
    );
  }
  return <ParticipantTile trackRef={trackRef} />;
}

/**
 * T032.03 on the web: speaker view (a big stage and a strip) and gallery
 * view, with a pin per tile. A remote screen share takes the stage; when it
 * stops (by the sharer, the browser or a lost grant) the shared layout falls
 * back on the next render and a pin on it is dropped with a notice.
 */
export function CallStage() {
  const room = useMaybeRoomContext() as unknown as DeviceRoomLike | undefined;
  const tracks = useTracks([
    { source: Track.Source.Camera, withPlaceholder: true },
    { source: Track.Source.ScreenShare, withPlaceholder: false },
  ]);
  const [mode, setMode] = useState<LayoutMode>('speaker');
  const [pinned, setPinned] = useState<string | undefined>();
  const [speakers, setSpeakers] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const previous = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!room) return;
    const changed = (list: { identity?: string }[] | undefined) =>
      setSpeakers((list ?? []).map((p) => p.identity ?? '').filter(Boolean));
    room.on(DEVICE_ROOM_EVENTS.ActiveSpeakersChanged, changed);
    return () => {
      room.off(DEVICE_ROOM_EVENTS.ActiveSpeakersChanged, changed);
    };
  }, [room]);

  const refs = useMemo(() => {
    const map = new Map<string, TrackRef>();
    for (const ref of tracks) map.set(tileKey(ref.participant.identity, ref.source), ref);
    return map;
  }, [tracks]);
  const tiles: LayoutTile[] = useMemo(
    () =>
      [...refs.entries()].map(([key, ref]) => ({
        key,
        participant: ref.participant.identity,
        local: !!ref.participant.isLocal,
        source: ref.source === Track.Source.ScreenShare ? 'screen_share' : 'camera',
        hasVideo: isTrackReference(ref) && !ref.publication?.isMuted,
      })),
    [refs],
  );
  const layout = callLayout({ tiles, mode, pinned, speakers, previousStage: previous.current });
  useEffect(() => {
    previous.current = layout.stage;
  }, [layout.stage]);
  useEffect(() => {
    if (!layout.pinLost) return;
    setPinned(undefined);
    setNotice(pinLostNotice(true));
  }, [layout.pinLost]);

  const tile = (key: string, big: boolean) => {
    const ref = refs.get(key);
    if (!ref) return null;
    const name = tileName(ref);
    const isPinned = layout.pinned === key;
    return (
      <figure key={key} className={big ? 'connect-call-tile connect-call-tile-stage' : 'connect-call-tile'} aria-label={name}>
        <StageTile trackRef={ref} />
        <figcaption>
          <span>{name}</span>
          <button
            type="button"
            className="connect-call-pin"
            aria-pressed={isPinned}
            onClick={() => {
              setNotice('');
              setPinned(isPinned ? undefined : key);
            }}
          >
            {isPinned ? `Unpin ${name}` : `Pin ${name}`}
          </button>
        </figcaption>
      </figure>
    );
  };

  return (
    <div className="connect-call-video" aria-label="Call video feeds">
      <div role="group" aria-label="Layout" className="connect-call-layout-switch">
        <button type="button" aria-pressed={mode === 'speaker'} onClick={() => setMode('speaker')}>
          Speaker view
        </button>
        <button type="button" aria-pressed={mode === 'gallery'} onClick={() => setMode('gallery')}>
          Gallery view
        </button>
      </div>
      {!!notice && (
        <p aria-live="polite" className="connect-hint">
          {notice}
        </p>
      )}
      {layout.mode === 'speaker' ? (
        <div className="connect-call-speaker">
          {layout.stage && tile(layout.stage, true)}
          {layout.strip.length > 0 && <div className="connect-call-strip">{layout.strip.map((key) => tile(key, false))}</div>}
        </div>
      ) : (
        <div
          className="connect-call-gallery"
          style={{ gridTemplateColumns: `repeat(${galleryColumns(layout.gallery.length, 16, 9)}, minmax(0, 1fr))` }}
        >
          {layout.gallery.map((key) => tile(key, false))}
          {layout.overflow > 0 && <p className="connect-hint">{layout.overflow} more in the call</p>}
        </div>
      )}
    </div>
  );
}
