// Call layouts (Connect 2.0 T032.03), shared by web and native: active
// speaker and gallery, a pin the person sets, and a shared screen that takes
// the stage while it lasts. The layout is recomputed from the current tiles
// on every change, so when a share stops (button, browser bar, system or a
// lost permission) every viewer falls back on their next render, and a pin
// on a tile that no longer exists is dropped.
//
// T041.01 adds what a 25-person meeting needs: pages in the gallery and in
// the strip, an order that stays put while people talk, people to surface
// first (raised hands), and the list of tiles on screen, which decides the
// video subscriptions (see callVideo.ts).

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
  /** In meetings, focus the remote presentation until sharing stops. */
  prioritizeShare?: boolean;
  /** The key the person pinned, if any. */
  pinned?: string;
  /** Participant identities currently speaking, loudest first (steady them with callSpeakers.ts). */
  speakers?: readonly string[];
  /** The stage of the previous layout (keeps it steady between speakers). */
  previousStage?: string;
  /** Gallery page size (see stageSizes). */
  maxGallery?: number;
  /** Strip page size in speaker mode (all tiles when unset). */
  maxStrip?: number;
  /** The page wanted, from 0 (clamped to the pages there are). */
  page?: number;
  /** The order of the previous layout: tiles then keep their places. */
  previousOrder?: readonly string[];
  /** Identities to put before the others, e.g. raised hands in their order. */
  priority?: readonly string[];
}

export interface CallLayout {
  mode: LayoutMode;
  /** Speaker mode: the big tile. */
  stage?: string;
  /** Speaker mode: the small tiles of this page, in order. */
  strip: string[];
  /** Gallery mode: the tiles of this page, in order. */
  gallery: string[];
  /** Tiles on other pages. */
  overflow: number;
  /** Every tile in order; pass it back as previousOrder. */
  order: string[];
  /** The page shown, from 0, and how many there are in this mode. */
  page: number;
  pages: number;
  /** The tiles on screen in this mode (the stage first in speaker mode). */
  visible: string[];
  /** The pin still in force (undefined when it was dropped). */
  pinned?: string;
  /** A pin was set on a tile that is gone (e.g. a stopped share). */
  pinLost: boolean;
  /** A remote screen share is on (the viewer is shown it). */
  remoteShare?: string;
  /** The presentation temporarily taking over the stage. */
  presentation?: string;
}

const DEFAULT_GALLERY = 12;

/**
 * The layout for this render. Speaker mode stage: the pin, else the newest
 * remote screen share, else the loudest remote speaker, else the previous
 * stage while it is still a remote tile, else the first remote camera, else
 * one's own tile. Gallery mode: shares, then the pin, then people to surface
 * first, then speakers, then the rest, one page at a time.
 *
 * With previousOrder the order is steady: shares, the pin and people to
 * surface first still lead, newcomers go last, and a speaker from a later page
 * takes the last place of the first page whose person is silent (the two swap,
 * so nobody else moves).
 */
export function callLayout(input: LayoutInput): CallLayout {
  const tiles = input.tiles;
  const byKey = new Map(tiles.map((tile) => [tile.key, tile]));
  const pinned = input.pinned && byKey.has(input.pinned) ? input.pinned : undefined;
  const pinLost = !!input.pinned && !pinned;
  const remote = tiles.filter((tile) => !tile.local);
  const remoteShares = remote.filter((tile) => tile.source === "screen_share" && tile.hasVideo);
  const remoteShare = remoteShares[remoteShares.length - 1]?.key;
  const presentation = input.prioritizeShare && remoteShare
    ? remoteShares.find((tile) => tile.key === pinned)?.key ?? remoteShare
    : undefined;
  const speakers = (input.speakers ?? []).filter((identity) => remote.some((tile) => tile.participant === identity));
  const speakerTile = speakers
    .map((identity) => remote.find((tile) => tile.participant === identity && tile.source === "camera"))
    .find((tile): tile is LayoutTile => !!tile);
  const previous = input.previousStage ? byKey.get(input.previousStage) : undefined;
  const firstRemoteCamera = remote.find((tile) => tile.source === "camera" && tile.hasVideo) ?? remote.find((tile) => tile.source === "camera");
  const localShare = tiles.find((tile) => tile.local && tile.source === "screen_share");
  const localCamera = tiles.find((tile) => tile.local && tile.source === "camera");
  const stage =
    presentation ??
    pinned ??
    remoteShare ??
    speakerTile?.key ??
    (previous && !previous.local ? previous.key : undefined) ??
    firstRemoteCamera?.key ??
    localShare?.key ??
    localCamera?.key ??
    tiles[0]?.key;

  const speakerMode = !!presentation || input.mode === "speaker";
  const max = Math.max(1, speakerMode ? (input.maxStrip ?? Infinity) : (input.maxGallery ?? DEFAULT_GALLERY));
  const ordered = new Set<string>();
  const push = (key: string | undefined) => {
    if (key && byKey.has(key)) ordered.add(key);
  };
  const steady = !!input.previousOrder?.length;
  if (steady || !speakerMode) {
    for (const share of [...remoteShares].reverse()) push(share.key);
    push(pinned);
    for (const identity of input.priority ?? []) push(tileKey(identity, "camera"));
  }
  const leading = new Set(ordered);
  if (steady) for (const key of input.previousOrder!) push(key);
  else if (!speakerMode) for (const identity of speakers) push(tileKey(identity, "camera"));
  if (steady || !speakerMode) for (const tile of remote) push(tile.key);
  for (const tile of tiles) push(tile.key);
  const order = [...ordered];
  const paged = () => (speakerMode ? order.filter((key) => key !== stage) : order);
  const pages = Math.max(1, Math.ceil(paged().length / max));
  const page = presentation ? 0 : Math.min(pages - 1, Math.max(0, Math.floor(input.page ?? 0)));
  // Nothing moves under a person who is looking at a later page.
  if (page === 0 && pages > 1) {
    for (const identity of speakers) {
      const now = paged();
      const from = now.indexOf(tileKey(identity, "camera"));
      if (from < max) continue;
      const silent = now
        .slice(0, max)
        .reverse()
        .find((key) => !leading.has(key) && !speakers.includes(byKey.get(key)!.participant));
      if (!silent) break;
      const a = order.indexOf(now[from]);
      const b = order.indexOf(silent);
      order[b] = now[from];
      order[a] = silent;
    }
  }
  const all = paged();
  const shown = pages > 1 ? all.slice(page * max, (page + 1) * max) : [...all];
  return {
    mode: speakerMode ? "speaker" : "gallery",
    stage,
    strip: speakerMode ? shown : order.filter((key) => key !== stage),
    gallery: speakerMode ? order.slice(0, input.maxGallery ?? DEFAULT_GALLERY) : shown,
    overflow: all.length - shown.length,
    order,
    page,
    pages,
    visible: speakerMode && stage ? [stage, ...shown] : [...shown],
    pinned,
    pinLost,
    remoteShare,
    presentation,
  };
}

/**
 * How many tiles a window of this size shows at once: a gallery page and, in
 * speaker mode, the strip beside the stage. Small windows show fewer and
 * larger tiles, so faces and names stay readable.
 */
export function stageSizes(width: number, height: number): { gallery: number; strip: number } {
  if (width < 480) return { gallery: 4, strip: 3 };
  if (height < 480) return { gallery: 6, strip: 2 };
  if (width < 900) return { gallery: 6, strip: 4 };
  return { gallery: 12, strip: 6 };
}

/** What a person chose for the stage; kept while the stage is minimized. */
export interface StageView {
  mode: LayoutMode;
  pinned?: string;
  page: number;
  /** Why the view changed by itself ("" when it did not). */
  notice: string;
}

export const initialStageView: StageView = Object.freeze({ mode: "speaker", page: 0, notice: "" });

export type StageViewAction =
  | { type: "mode"; mode: LayoutMode }
  /** Pins the tile, or unpins it when it is pinned. */
  | { type: "pin"; key: string }
  /** The pinned tile is gone (CallLayout.pinLost). */
  | { type: "pin_lost" }
  | { type: "page"; page: number };

export function stageViewReducer(view: StageView, action: StageViewAction): StageView {
  switch (action.type) {
    case "mode":
      return view.mode === action.mode ? view : { ...view, mode: action.mode, page: 0, notice: "" };
    case "pin":
      // The pinned tile leads the first page.
      return { ...view, pinned: view.pinned === action.key ? undefined : action.key, page: 0, notice: "" };
    case "pin_lost":
      return view.pinned ? { ...view, pinned: undefined, notice: pinLostNotice(true) } : view;
    case "page":
      return action.page === view.page ? view : { ...view, page: Math.max(0, action.page), notice: "" };
  }
}

/** "Page 2 of 3" for the page controls and screen readers. */
export function pageLabel(layout: Pick<CallLayout, "page" | "pages">) {
  return `Page ${layout.page + 1} of ${layout.pages}`;
}

/** A LiveKit track reference (or placeholder), as far as a tile needs it. */
export interface StageRefLike {
  participant: { identity?: string; name?: string };
  source: unknown;
  publication?: { isMuted?: boolean; trackSid?: string };
}

/**
 * The person (or their shared screen) behind one tile. Host controls, hands
 * and roles attach to a tile by `identity`, the provider identity the server
 * lists for the person (T039 ModerationParticipant.identities).
 */
export interface StagePerson {
  key: string;
  identity: string;
  /** "You" for oneself. */
  name: string;
  /** The tile's label: the name, or "Ann's screen". */
  label: string;
  local: boolean;
  source: LayoutSource;
  hasVideo: boolean;
  /** The microphone is known to be off (cameras only). */
  micOff: boolean;
}

/**
 * One tile per track reference, in the given order. A published camera counts
 * as video although it is not subscribed (another page); a muted or missing
 * one does not.
 */
export function stageTiles<Ref extends StageRefLike>(refs: readonly Ref[], screenSource = "screen_share") {
  const people = new Map<string, StagePerson>();
  const byKey = new Map<string, Ref>();
  const tiles: LayoutTile[] = [];
  for (const ref of refs) {
    const screen = ref.source === screenSource;
    const identity = ref.participant.identity ?? ref.publication?.trackSid ?? "";
    const source: LayoutSource = screen ? "screen_share" : "camera";
    const key = tileKey(identity, source);
    if (byKey.has(key)) continue;
    const participant = ref.participant as { isLocal?: boolean; isMicrophoneEnabled?: boolean };
    const local = !!participant.isLocal;
    const hasVideo = !!ref.publication && !ref.publication.isMuted;
    const name = local ? "You" : ref.participant.name || ref.participant.identity || "Participant";
    const label = !screen ? name : local ? "Your screen" : `${name}'s screen`;
    byKey.set(key, ref);
    people.set(key, { key, identity, name, label, local, source, hasVideo, micOff: !screen && participant.isMicrophoneEnabled === false });
    tiles.push({ key, participant: identity, local, source, hasVideo });
  }
  return { tiles, people, refs: byKey };
}

/** Up to two letters for a tile without video. */
export function initials(name: string) {
  const all = name.trim().split(/\s+/).filter(Boolean);
  // "Farah Khan (guest)" is FK: a word in brackets gives no letter, unless there is nothing else
  const spoken = all.filter((word) => /^[\p{L}\p{N}]/u.test(word));
  const words = spoken.length ? spoken : all;
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((word) => [...word][0].toLocaleUpperCase()).join("") || "?";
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

/** A short text for a pin that was dropped because the share stopped. */
export function pinLostNotice(pinLost: boolean) {
  return pinLost ? "The pinned video ended. Showing the active speaker." : "";
}
