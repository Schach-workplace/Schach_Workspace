import { useEffect, useReducer, useRef, useState } from 'react';
import { useMaybeRoomContext, useTracks } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { initialStageView, stageSizes, stageViewReducer, type CallLayout, type LayoutMode } from '../../../../shared/communication/callLayout';
import { noStageSignals, stageModel, startStageSession, type StageInput } from '../../../../shared/communication/callStage';
import type { VideoSubscriptions } from '../../../../shared/communication/callVideo';

// Everyone has a camera tile, with or without video; a video on another page
// is published but not subscribed, so unsubscribed tracks are wanted here.
const SOURCES = [
  { source: Track.Source.Camera, withPlaceholder: true },
  { source: Track.Source.ScreenShare, withPlaceholder: false },
];
const TRACK_OPTIONS = { onlySubscribed: false };

function useWindowSize() {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const changed = () => setSize(read());
    window.addEventListener('resize', changed);
    return () => window.removeEventListener('resize', changed);
  }, []);
  return size;
}

/** The web stage's state around the shared model (T041). */
export function useCallStage({ media, priority, prioritizeShare, initialMode = 'speaker' }: Pick<StageInput<never>, 'media' | 'priority' | 'prioritizeShare'> & { initialMode?: LayoutMode }) {
  const room = useMaybeRoomContext();
  const refs = useTracks(SOURCES, TRACK_OPTIONS);
  const size = useWindowSize();
  const [view, dispatch] = useReducer(stageViewReducer, { ...initialStageView, mode: initialMode });
  const [signals, setSignals] = useState(noStageSignals);
  const session = useRef<VideoSubscriptions | undefined>(undefined);
  const previous = useRef<CallLayout | undefined>(undefined);

  useEffect(() => {
    if (!room) return;
    const started = startStageSession(room, setSignals);
    session.current = started;
    return () => {
      started.stop();
      session.current = undefined;
    };
  }, [room]);

  const model = stageModel({
    refs,
    view,
    signals,
    media,
    priority,
    prioritizeShare,
    sizes: stageSizes(size.width, size.height),
    previous: previous.current,
  });
  const { layout, video } = model;
  useEffect(() => {
    previous.current = layout;
  });
  const wanted = video.subscribe && [...video.subscribe].sort().join('\n');
  useEffect(() => {
    if (wanted === undefined) session.current?.hold();
    else session.current?.want(new Set(wanted ? wanted.split('\n') : []));
  }, [wanted, room]);
  useEffect(() => {
    if (layout.pinLost) dispatch({ type: 'pin_lost' });
  }, [layout.pinLost]);
  const own = room?.localParticipant?.identity;
  return { ...model, view, dispatch, signals, size, ownQuality: own ? signals.quality.get(own) : undefined };
}
