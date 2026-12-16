import { useCallback, useEffect, useRef, useState, type Dispatch } from "react";
import { useWindowDimensions } from "react-native";
import { useRoomContext, useTracks } from "@livekit/react-native";
import { Track } from "livekit-client";
import {
  initialStageView,
  stageSizes,
  stageViewReducer,
  type CallLayout,
  type StageView,
  type StageViewAction,
} from "../../../../shared/communication/callLayout";
import { noStageSignals, stageModel, startStageSession, type StageInput } from "../../../../shared/communication/callStage";
import type { VideoSubscriptions } from "../../../../shared/communication/callVideo";

// Everyone has a camera tile, with or without video; a video on another page
// is published but not subscribed, so unsubscribed tracks are wanted here.
const SOURCES = [
  { source: Track.Source.Camera, withPlaceholder: true },
  { source: Track.Source.ScreenShare, withPlaceholder: false },
];
const TRACK_OPTIONS = { onlySubscribed: false };

const freshWindow = (callId: string | undefined) => ({ callId, minimized: false, view: initialStageView });
type CallWindow = ReturnType<typeof freshWindow>;

/** The stage view and whether the call is minimized, per call (T041.01). */
export function useCallWindow(callId: string | undefined) {
  const [state, setState] = useState(() => freshWindow(callId));
  const { minimized, view } = state.callId === callId ? state : freshWindow(callId);
  const update = useCallback(
    (change: (old: CallWindow) => CallWindow) =>
      setState((old) => change(old.callId === callId ? old : freshWindow(callId))),
    [callId],
  );
  const setMinimized = useCallback((value: boolean) => update((old) => ({ ...old, minimized: value })), [update]);
  const dispatch = useCallback(
    (action: StageViewAction) => update((old) => ({ ...old, view: stageViewReducer(old.view, action) })),
    [update],
  );
  return { minimized, view, setMinimized, dispatch };
}

export interface NativeStageState {
  /** Kept by the caller, so the view survives minimizing. */
  view: StageView;
  dispatch: Dispatch<StageViewAction>;
  /** T029's link state. */
  media?: StageInput<never>["media"];
}

/** The native stage's state around the shared model; also the mini-player's. */
export function useNativeStage({
  view,
  dispatch,
  media,
  priority,
  stageOnly,
}: NativeStageState & Pick<StageInput<never>, "priority" | "stageOnly">) {
  const room = useRoomContext();
  const refs = useTracks(SOURCES, TRACK_OPTIONS);
  const { width, height } = useWindowDimensions();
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
    screenSource: Track.Source.ScreenShare,
    view,
    signals,
    media,
    priority,
    stageOnly,
    sizes: stageSizes(width, height),
    previous: previous.current,
  });
  const { layout, video } = model;
  useEffect(() => {
    previous.current = layout;
  });
  const wanted = [...video.subscribe].sort().join("\n");
  useEffect(() => {
    session.current?.want(new Set(wanted ? wanted.split("\n") : []));
  }, [wanted, room]);
  useEffect(() => {
    if (layout.pinLost) dispatch({ type: "pin_lost" });
  }, [layout.pinLost, dispatch]);
  const own = room?.localParticipant?.identity;
  return { ...model, signals, width, height, ownQuality: own ? signals.quality.get(own) : undefined };
}
