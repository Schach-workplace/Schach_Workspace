import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject } from "react";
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
import type { Corner } from "./miniPlayerCorner";

// Everyone has a camera tile, with or without video; a video on another page
// is published but not subscribed, so unsubscribed tracks are wanted here.
const SOURCES = [
  { source: Track.Source.Camera, withPlaceholder: true },
  { source: Track.Source.ScreenShare, withPlaceholder: false },
];
const TRACK_OPTIONS = { onlySubscribed: false };

type LayoutMemory = MutableRefObject<CallLayout | undefined>;

// The card starts top right: the message box and the tabs are at the bottom.
const freshWindow = (callId: string | undefined) => ({
  callId,
  minimized: false,
  view: initialStageView,
  corner: "top-right" as Corner,
});
type CallWindow = ReturnType<typeof freshWindow>;

/** The last layout of one call, and the one way to change it. */
function createLayoutMemory() {
  const memory: LayoutMemory = { current: undefined };
  return {
    memory,
    remember: (layout: CallLayout) => {
      memory.current = layout;
    },
  };
}

/** The stage view, the card's corner and whether the call is minimized, per call (T041.01). */
export function useCallWindow(callId: string | undefined) {
  const [state, setState] = useState(() => freshWindow(callId));
  const { minimized, view, corner } = state.callId === callId ? state : freshWindow(callId);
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
  const setCorner = useCallback(
    (change: (corner: Corner) => Corner) => update((old) => ({ ...old, corner: change(old.corner) })),
    [update],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new call starts with a new memory
  const { memory, remember } = useMemo(() => createLayoutMemory(), [callId]);
  return { minimized, view, corner, memory, remember, setMinimized, setCorner, dispatch };
}

export interface NativeStageState {
  /** Kept by the caller, so the view survives minimizing. */
  view: StageView;
  dispatch: Dispatch<StageViewAction>;
  /** The last layout, so the stage and the order of the tiles survive minimizing too. */
  memory?: LayoutMemory;
  /** T029's link state. */
  media?: StageInput<never>["media"];
  prioritizeShare?: boolean;
}

/** The native stage's state around the shared model; also the mini-player's. */
export function useNativeStage({
  view,
  dispatch,
  memory,
  media,
  priority,
  stageOnly,
  prioritizeShare,
}: NativeStageState & Pick<StageInput<never>, "priority" | "stageOnly">) {
  const room = useRoomContext();
  const refs = useTracks(SOURCES, TRACK_OPTIONS);
  const { width, height } = useWindowDimensions();
  const [signals, setSignals] = useState(noStageSignals);
  const session = useRef<VideoSubscriptions | undefined>(undefined);
  const own = useRef<CallLayout | undefined>(undefined);
  const previous = memory ?? own;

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
    prioritizeShare,
    sizes: stageSizes(width, height),
    previous: previous.current,
  });
  const { layout, video } = model;
  // useTracks() starts empty each time the call opens. Nobody is gone then: the pin and the order of the tiles wait
  const seen = refs.length > 0;
  useEffect(() => {
    if (seen) previous.current = layout;
  });
  const wanted = video.subscribe && [...video.subscribe].sort().join("\n");
  useEffect(() => {
    if (wanted === undefined) session.current?.hold();
    else session.current?.want(new Set(wanted ? wanted.split("\n") : []));
  }, [wanted, room]);
  useEffect(() => {
    if (seen && layout.pinLost) dispatch({ type: "pin_lost" });
  }, [seen, layout.pinLost, dispatch]);
  const self = room?.localParticipant?.identity;
  return { ...model, signals, width, height, ownQuality: self ? signals.quality.get(self) : undefined };
}
