// Which remote videos a device receives (Connect 2.0 T041.03), and what it
// shows on a weak link (T041.02). Audio is never touched here: everyone in
// the call is always heard. Only the cameras and screens on the current page
// are subscribed, so a 25-person meeting costs a device one page of video.
//
// The link signals are T029's (callAdaptive.ts): the remote video cap and
// LiveKit's connection quality. No statistics are collected here.

import { connectionQuality, type CallConnectionQuality, type RemoteVideoCap } from "./callAdaptive";
import { tileKey, type CallLayout, type LayoutTile } from "./callLayout";

/** How long a video that left the screen stays subscribed (page flips, speaker changes). */
export const UNSUBSCRIBE_DELAY_MS = 2_000;

/** On a weak link only this many remote videos are shown. */
export const WEAK_LINK_VIDEOS = 4;

/** The most remote videos shown at T029's remote video cap. */
export function videoBudget(cap: RemoteVideoCap | undefined) {
  return cap === "off" ? 0 : cap === "low" ? WEAK_LINK_VIDEOS : Infinity;
}

export interface VisibleVideo {
  /** Tiles that show their video: one's own and the remote ones in budget. */
  show: ReadonlySet<string>;
  /** Tiles on screen whose video is paused for the weak link. */
  paused: ReadonlySet<string>;
  /** Remote tiles to keep subscribed; undefined: leave the subscriptions as they are. */
  subscribe: ReadonlySet<string> | undefined;
}

/**
 * Splits the tiles on screen by the video budget. Shared screens come first,
 * then the stage, then the page in order. At budget 0 (T029 already stopped
 * the streams) the subscriptions are frozen: a failing link gets no new
 * video, and what is subscribed returns without a renegotiation when the link
 * recovers.
 */
export function visibleVideo(
  layout: Pick<CallLayout, "visible">,
  tiles: readonly LayoutTile[],
  budget = Infinity,
): VisibleVideo {
  const byKey = new Map(tiles.map((tile) => [tile.key, tile]));
  const onScreen = layout.visible.map((key) => byKey.get(key)).filter((tile): tile is LayoutTile => !!tile?.hasVideo);
  const remote = onScreen.filter((tile) => !tile.local);
  const ranked = [
    ...remote.filter((tile) => tile.source === "screen_share"),
    ...remote.filter((tile) => tile.source !== "screen_share"),
  ].map((tile) => tile.key);
  const shown = ranked.slice(0, budget);
  return {
    show: new Set([...onScreen.filter((tile) => tile.local).map((tile) => tile.key), ...shown]),
    paused: new Set(ranked.slice(shown.length)),
    subscribe: budget === 0 ? undefined : new Set(shown),
  };
}

interface VideoPublicationLike {
  kind?: string;
  source?: string;
  trackSid?: string;
  /** Wanted or received (LiveKit RemoteTrackPublication.isDesired). */
  isDesired?: boolean;
  setSubscribed?: (subscribed: boolean) => void;
}
export interface VideoRoomLike {
  on?(event: string, listener: (...args: any[]) => void): unknown;
  off?(event: string, listener: (...args: any[]) => void): unknown;
  remoteParticipants?: Map<string, { identity?: string; trackPublications?: Map<string, VideoPublicationLike> }>;
}

/** livekit-client RoomEvent values (checked against the SDK in the web suite). */
export const VIDEO_ROOM_EVENTS = { TrackPublished: "trackPublished", Reconnected: "reconnected" } as const;

export interface VideoSubscriptions {
  /** The remote tiles whose video is wanted now. */
  want(keys: ReadonlySet<string>): void;
  /** Freezes the subscriptions until the next want(): none added, none dropped. */
  hold(): void;
  stop(): void;
}

/**
 * Keeps the room's remote video subscriptions equal to the wanted tiles: a
 * wanted video is subscribed at once, an unwanted one is dropped after
 * UNSUBSCRIBE_DELAY_MS, and one published off screen is dropped at once.
 * stop() leaves the subscriptions as they are (the next stage takes over).
 */
export function startVideoSubscriptions(
  room: VideoRoomLike,
  after: (fn: () => void, ms: number) => () => void = (fn, ms) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
): VideoSubscriptions {
  let wanted: ReadonlySet<string> | undefined;
  let cancel: (() => void) | undefined;
  const each = (fn: (publication: VideoPublicationLike, key: string) => void) => {
    for (const [identity, participant] of room.remoteParticipants ?? []) {
      for (const publication of participant.trackPublications?.values() ?? []) {
        if (publication.kind === "video" && publication.setSubscribed)
          fn(publication, tileKey(participant.identity ?? identity, publication.source ?? ""));
      }
    }
  };
  const set = (publication: VideoPublicationLike, on: boolean) => {
    if ((publication.isDesired ?? true) !== on) publication.setSubscribed?.(on);
  };
  const drop = () => {
    cancel = undefined;
    each((publication, key) => {
      if (wanted && !wanted.has(key)) set(publication, false);
    });
  };
  const published = (publication: VideoPublicationLike | undefined, participant: { identity?: string } | undefined) => {
    if (!wanted || publication?.kind !== "video" || !participant?.identity) return;
    set(publication, wanted.has(tileKey(participant.identity, publication.source ?? "")));
  };
  const apply = () => {
    if (!wanted) return;
    let extra = false;
    each((publication, key) => {
      if (wanted!.has(key)) set(publication, true);
      else if (publication.isDesired ?? true) extra = true;
    });
    if (extra) cancel ??= after(drop, UNSUBSCRIBE_DELAY_MS);
  };
  room.on?.(VIDEO_ROOM_EVENTS.TrackPublished, published);
  // A full reconnect creates the publications again, subscribed.
  room.on?.(VIDEO_ROOM_EVENTS.Reconnected, apply);
  return {
    want(keys) {
      wanted = keys;
      apply();
    },
    hold() {
      cancel?.();
      cancel = undefined;
      const current = new Set<string>();
      each((publication, key) => {
        if (publication.isDesired ?? true) current.add(key);
      });
      wanted = current;
    },
    stop() {
      cancel?.();
      cancel = undefined;
      room.off?.(VIDEO_ROOM_EVENTS.TrackPublished, published);
      room.off?.(VIDEO_ROOM_EVENTS.Reconnected, apply);
    },
  };
}

// --- Quality (T041.02) -------------------------------------------------------

export interface QualityIndicator {
  /** Filled bars, 0 to 3. */
  bars: 0 | 1 | 2 | 3;
  /** Short text, always shown with the bars: color is never the only sign. */
  label: string;
  weak: boolean;
}

/** The indicator for LiveKit's connection quality; undefined while unknown. */
export function qualityIndicator(quality: CallConnectionQuality | undefined): QualityIndicator | undefined {
  if (quality === "excellent") return { bars: 3, label: "Good connection", weak: false };
  if (quality === "good") return { bars: 2, label: "Fair connection", weak: false };
  if (quality === "poor") return { bars: 1, label: "Weak connection", weak: true };
  if (quality === "lost") return { bars: 0, label: "Connection lost", weak: true };
  return undefined;
}

export type DegradedMode = "none" | "reconnecting" | "audio_only" | "reduced";

/** What the stage does about this device's link, worst first. */
export function degradedMode(state: { reconnecting?: boolean; videoCap?: RemoteVideoCap }): DegradedMode {
  if (state.reconnecting) return "reconnecting";
  if (state.videoCap === "off") return "audio_only";
  if (state.videoCap === "low") return "reduced";
  return "none";
}

/** The stage's label for a degraded mode ("" for none); the call status announces the change. */
export function degradedLabel(mode: DegradedMode) {
  if (mode === "reconnecting") return "Reconnecting…";
  if (mode === "audio_only") return "Your connection is weak: audio only";
  if (mode === "reduced") return "Your connection is weak: less video";
  return "";
}

export interface QualityRoomLike {
  on?(event: string, listener: (...args: any[]) => void): unknown;
  off?(event: string, listener: (...args: any[]) => void): unknown;
  localParticipant?: { identity?: string; connectionQuality?: unknown };
  remoteParticipants?: Map<string, { identity?: string; connectionQuality?: unknown }>;
}

/** livekit-client RoomEvent values (checked against the SDK in the web suite). */
export const QUALITY_ROOM_EVENTS = {
  ConnectionQualityChanged: "connectionQualityChanged",
  ParticipantDisconnected: "participantDisconnected",
} as const;

/** LiveKit's connection quality per identity, oneself included, from the event T029 uses. */
export function watchCallQuality(
  room: QualityRoomLike,
  onChange: (quality: ReadonlyMap<string, CallConnectionQuality>) => void,
): () => void {
  let current = new Map<string, CallConnectionQuality>();
  const put = (identity: string | undefined, value: unknown) => {
    const quality = connectionQuality(value);
    if (!identity || (current.get(identity) ?? "unknown") === quality) return false;
    current = new Map(current);
    if (quality === "unknown") current.delete(identity);
    else current.set(identity, quality);
    return true;
  };
  const changed = (value: unknown, participant: { identity?: string } | undefined) => {
    if (put(participant?.identity ?? room.localParticipant?.identity, value)) onChange(current);
  };
  const gone = (participant: { identity?: string } | undefined) => {
    if (put(participant?.identity, "unknown")) onChange(current);
  };
  let known = put(room.localParticipant?.identity, room.localParticipant?.connectionQuality);
  for (const [identity, participant] of room.remoteParticipants ?? [])
    known = put(participant.identity ?? identity, participant.connectionQuality) || known;
  if (known) onChange(current);
  room.on?.(QUALITY_ROOM_EVENTS.ConnectionQualityChanged, changed);
  room.on?.(QUALITY_ROOM_EVENTS.ParticipantDisconnected, gone);
  return () => {
    room.off?.(QUALITY_ROOM_EVENTS.ConnectionQualityChanged, changed);
    room.off?.(QUALITY_ROOM_EVENTS.ParticipantDisconnected, gone);
  };
}
