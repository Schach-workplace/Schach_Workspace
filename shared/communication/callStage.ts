// The call stage's logic in one place (Connect 2.0 T041), used by the web
// stage, the native stage and the native mini-player. The components only
// draw the model and pass its subscriptions back to the session.

import type { CallConnectionQuality, RemoteVideoCap } from "./callAdaptive";
import { callLayout, stageTiles, type CallLayout, type StageRefLike, type StageView } from "./callLayout";
import { watchActiveSpeaker, type SpeakerRoomLike, type SpeakerWatchOptions } from "./callSpeakers";
import {
  degradedMode,
  startVideoSubscriptions,
  videoBudget,
  visibleVideo,
  watchCallQuality,
  type QualityRoomLike,
  type VideoRoomLike,
  type VideoSubscriptions,
} from "./callVideo";

/** What the room reports, steadied. */
export interface StageSignals {
  /** The steady active speaker (remote). */
  active?: string;
  /** Connection quality per identity, oneself included. */
  quality: ReadonlyMap<string, CallConnectionQuality>;
}

export const noStageSignals: StageSignals = Object.freeze({ quality: new Map() });

/** Follows one room for one stage; stop() removes every listener and timer. */
export function startStageSession(
  room: unknown,
  onSignals: (signals: StageSignals) => void,
  options: SpeakerWatchOptions = {},
): VideoSubscriptions {
  let signals = noStageSignals;
  const update = (change: Partial<StageSignals>) => onSignals((signals = { ...signals, ...change }));
  const stopQuality = watchCallQuality(room as QualityRoomLike, (quality) => update({ quality }));
  const stopSpeaker = watchActiveSpeaker(room as SpeakerRoomLike, (active) => update({ active }), options);
  const subscriptions = startVideoSubscriptions(room as VideoRoomLike, options.after);
  return {
    want: subscriptions.want,
    hold: subscriptions.hold,
    stop() {
      stopQuality();
      stopSpeaker();
      subscriptions.stop();
    },
  };
}

export interface StageInput<Ref extends StageRefLike> {
  /** Camera references (or placeholders) of everyone, and the shared screens. */
  refs: readonly Ref[];
  /** The SDK's screen share source value. */
  screenSource?: string;
  view: StageView;
  sizes: { gallery: number; strip: number };
  signals: StageSignals;
  /** T029's link state (CallMediaState). */
  media?: { reconnecting?: boolean; videoCap?: RemoteVideoCap };
  /** Identities to put before the others (raised hands). */
  priority?: readonly string[];
  /** Only the stage tile is drawn (the mini-player): nothing else is received. */
  stageOnly?: boolean;
  /** Keep the presentation visible in meeting layouts. */
  prioritizeShare?: boolean;
  /** The layout drawn last, to keep tiles in place. */
  previous?: Pick<CallLayout, "stage" | "order">;
}

/** Everything one render of the stage needs. */
export function stageModel<Ref extends StageRefLike>(input: StageInput<Ref>) {
  const { tiles, people, refs } = stageTiles(input.refs, input.screenSource);
  const layout = callLayout({
    tiles,
    mode: input.view.mode,
    prioritizeShare: input.prioritizeShare,
    pinned: input.view.pinned,
    page: input.view.page,
    maxGallery: input.sizes.gallery,
    maxStrip: input.sizes.strip,
    speakers: input.signals.active ? [input.signals.active] : [],
    priority: input.priority,
    previousStage: input.previous?.stage,
    previousOrder: input.previous?.order,
  });
  return {
    layout,
    people,
    refs,
    /** People in the call (shared screens are not people). */
    count: tiles.filter((tile) => tile.source === "camera").length,
    video: visibleVideo(
      input.stageOnly ? { visible: layout.stage ? [layout.stage] : [] } : layout,
      tiles,
      videoBudget(input.media?.videoCap),
    ),
    degraded: degradedMode(input.media ?? {}),
  };
}

/** Why a tile shows no video. */
export function tileNote(person: { hasVideo: boolean; local: boolean }, shown: boolean) {
  if (!person.hasVideo) return person.local ? "Your camera is off" : "Their camera is off";
  return shown ? "" : "Video paused";
}
