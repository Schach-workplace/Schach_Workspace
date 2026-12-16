// Call layouts (Connect 2.0 T032.03), shared by web and native: active
// speaker and gallery, a pin the person sets, and a shared screen that takes
// the stage while it lasts. The layout is recomputed from the current tiles
// on every change, so when a share stops (button, browser bar, system or a
// lost permission) every viewer falls back on their next render, and a pin
// on a tile that no longer exists is dropped.

export type LayoutSource = "camera" | "screen_share";
export type LayoutMode = "speaker" | "gallery";

export interface LayoutTile {
  /** Stable key: participant identity and source (see tileKey). */
  key: string;
  participant: string;
  local: boolean;
  source: LayoutSource;
  /** A video track is published, subscribed and not muted. */
  hasVideo: boolean;
}

export function tileKey(participant: string, source: string) {
  return `${participant}:${source === "screen_share" ? "screen_share" : "camera"}`;
}

export interface LayoutInput {
  tiles: readonly LayoutTile[];
  mode: LayoutMode;
  /** The key the person pinned, if any. */
  pinned?: string;
  /** Participant identities currently speaking, loudest first. */
  speakers?: readonly string[];
  /** The stage of the previous layout (keeps it steady between speakers). */
  previousStage?: string;
  /** Gallery page size (web 12, phones 4 upright and 6 sideways). */
  maxGallery?: number;
}

export interface CallLayout {
  mode: LayoutMode;
  /** Speaker mode: the big tile. */
  stage?: string;
  /** Speaker mode: the small tiles, in order. */
  strip: string[];
  /** Gallery mode: the tiles shown, in order. */
  gallery: string[];
  /** Gallery tiles not shown. */
  overflow: number;
  /** The pin still in force (undefined when it was dropped). */
  pinned?: string;
  /** A pin was set on a tile that is gone (e.g. a stopped share). */
  pinLost: boolean;
  /** A remote screen share is on (the viewer is shown it). */
  remoteShare?: string;
}

const DEFAULT_GALLERY = 12;

/**
 * The layout for this render. Speaker mode stage: the pin, else the newest
 * remote screen share, else the loudest remote speaker, else the previous
 * stage while it is still a remote tile, else the first remote camera, else
 * one's own tile. Gallery mode: shares, then the pin, then speakers, then the
 * rest, capped at the page size.
 */
export function callLayout(input: LayoutInput): CallLayout {
  const tiles = input.tiles;
  const byKey = new Map(tiles.map((tile) => [tile.key, tile]));
  const pinned = input.pinned && byKey.has(input.pinned) ? input.pinned : undefined;
  const pinLost = !!input.pinned && !pinned;
  const remote = tiles.filter((tile) => !tile.local);
  const remoteShares = remote.filter((tile) => tile.source === "screen_share" && tile.hasVideo);
  const remoteShare = remoteShares[remoteShares.length - 1]?.key;
  const speakers = (input.speakers ?? []).filter((identity) => remote.some((tile) => tile.participant === identity));
  const speakerTile = speakers
    .map((identity) => remote.find((tile) => tile.participant === identity && tile.source === "camera"))
    .find((tile): tile is LayoutTile => !!tile);
  const previous = input.previousStage ? byKey.get(input.previousStage) : undefined;
  const firstRemoteCamera = remote.find((tile) => tile.source === "camera" && tile.hasVideo) ?? remote.find((tile) => tile.source === "camera");
  const localShare = tiles.find((tile) => tile.local && tile.source === "screen_share");
  const localCamera = tiles.find((tile) => tile.local && tile.source === "camera");
  const stage =
    pinned ??
    remoteShare ??
    speakerTile?.key ??
    (previous && !previous.local ? previous.key : undefined) ??
    firstRemoteCamera?.key ??
    localShare?.key ??
    localCamera?.key ??
    tiles[0]?.key;
  const strip = tiles.filter((tile) => tile.key !== stage).map((tile) => tile.key);

  const order: string[] = [];
  const push = (key: string | undefined) => {
    if (key && byKey.has(key) && !order.includes(key)) order.push(key);
  };
  for (const share of [...remoteShares].reverse()) push(share.key);
  push(pinned);
  for (const identity of speakers) push(tileKey(identity, "camera"));
  for (const tile of remote) push(tile.key);
  for (const tile of tiles) push(tile.key);
  const max = Math.max(1, input.maxGallery ?? DEFAULT_GALLERY);
  return {
    mode: input.mode,
    stage,
    strip,
    gallery: order.slice(0, max),
    overflow: Math.max(0, order.length - max),
    pinned,
    pinLost,
    remoteShare,
  };
}

/** Columns for a gallery of `count` tiles in a box (portrait or landscape). */
export function galleryColumns(count: number, width: number, height: number) {
  if (count <= 1) return 1;
  const landscape = width > height;
  if (count === 2) return landscape ? 2 : 1;
  if (count <= 4) return 2;
  if (count <= 6) return landscape ? 3 : 2;
  if (count <= 9) return 3;
  return landscape ? 4 : 3;
}

/** Gallery page size for a phone in this orientation. */
export function phoneGallerySize(width: number, height: number) {
  return width > height ? 6 : 4;
}

/** A short text for a pin that was dropped because the share stopped. */
export function pinLostNotice(pinLost: boolean) {
  return pinLost ? "The pinned video ended. Showing the active speaker." : "";
}
