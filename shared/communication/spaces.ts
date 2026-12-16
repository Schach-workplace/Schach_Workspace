// Connect 2.0 T019: spaces, categories, channel types, favorites and the
// collapsible navigation, shared by web and mobile so both clients show the
// same order. The server decides every permission; these helpers only reflect
// what the navigation snapshot (GET /connect/v2/nav) and the room list say.
//
// Order rules (identical on every client, no locale-dependent collation):
// 1. Favorites first, in the order the user added them. A favorite room is
//    shown only there.
// 2. Spaces by position, then name (case-folded), then ID. Inside a space the
//    uncategorized channels come first, then categories by position, name, ID.
// 3. "Channels": channels without a visible space (including rooms of an
//    archived space), by position, title, ID.
// 4. "Groups", then "Direct messages", in the server's list order (creation
//    time, then ID).
// Channels inside a space or category are ordered by position, title, ID.

export type PostingPolicy = "open" | "announcement";
export type ChannelType = "standard" | "private" | "announcement";
export type SpaceKind = "project" | "department" | "team";

export interface NavRoom {
  id: string;
  title: string;
  kind: "dm" | "group" | "channel";
  public: boolean;
  archived?: boolean;
  spaceId?: string | null;
  categoryId?: string | null;
  position?: number;
  postingPolicy?: PostingPolicy;
  topic?: string;
  description?: string;
  icon?: string;
}

export interface NavSpace {
  id: string;
  name: string;
  kind: SpaceKind;
  icon?: string;
  description?: string;
  position: number;
  version?: number;
  archived?: boolean;
  projectId?: string;
  departmentId?: string;
  role?: "" | "manager" | "member";
  canManage?: boolean;
  canCreateChannel?: boolean;
}

export interface NavCategory {
  id: string;
  spaceId: string;
  name: string;
  position: number;
  version?: number;
}

export interface NavSnapshot {
  spaces: NavSpace[];
  categories: NavCategory[];
  favorites: string[];
  /**
   * The favorite rooms themselves (same shape as conversation list rows), so a
   * favorite past the loaded list pages is still shown. Optional: older
   * servers do not send it.
   */
  favoriteRooms?: NavRoom[];
  collapsed: string[];
  canCreateSpace: boolean;
}

/** The server's per-room rights (GET /conversations/{id} "permissions"). */
export interface RoomPermissions {
  post: boolean;
  react?: boolean;
  removeOwn?: boolean;
  call?: boolean;
  manage: boolean;
  editDetails: boolean;
  setPostingPolicy: boolean;
  // T020 (absent on older servers): see membership.ts membershipActions.
  join?: boolean;
  leave?: boolean;
  invite?: boolean;
  ban?: boolean;
  joined?: boolean;
  setHistoryVisibility?: boolean;
}

/**
 * Whether the server's room permissions allow an action (T019 review item 6:
 * announcement readers may react and remove their own messages but not send).
 * Servers before the split send only `post`; their answer applies to all.
 * No permissions at all (older servers, DMs) leaves the decision to the server.
 */
export function roomAllows(
  permissions: Partial<RoomPermissions> | undefined,
  action: "post" | "react" | "removeOwn" | "call",
): boolean {
  if (!permissions) return true;
  const value = permissions[action] ?? permissions.post;
  return value !== false;
}

export const EMPTY_NAV: NavSnapshot = Object.freeze({
  spaces: [],
  categories: [],
  favorites: [],
  favoriteRooms: [],
  collapsed: [],
  canCreateSpace: false,
}) as NavSnapshot;

export type NavSectionKind = "favorites" | "space" | "category" | "channels" | "groups" | "direct";

export interface NavSection<R extends NavRoom = NavRoom> {
  key: string;
  kind: NavSectionKind;
  title: string;
  icon?: string;
  spaceId?: string;
  categoryId?: string;
  canManage?: boolean;
  canCreateChannel?: boolean;
  collapsed: boolean;
  rooms: R[];
  children: NavSection<R>[];
}

/** Fixed section keys; spaces and categories use `space:<id>` and `category:<id>`. */
export const NAV_SECTION_TITLES: Record<"favorites" | "channels" | "groups" | "direct", string> = {
  favorites: "Favorites",
  channels: "Channels",
  groups: "Groups",
  direct: "Direct messages",
};

export const spaceSectionKey = (id: string) => `space:${id}`;
export const categorySectionKey = (id: string) => `category:${id}`;

/** Locale-independent text order: case-folded code points, then exact text. */
export function compareText(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x !== y) return x < y ? -1 : 1;
  if (a !== b) return a < b ? -1 : 1;
  return 0;
}

function byPositionNameId<T>(position: (v: T) => number, name: (v: T) => string, id: (v: T) => string) {
  return (a: T, b: T) =>
    position(a) - position(b) || compareText(name(a), name(b)) || (id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0);
}

export const compareRooms = byPositionNameId<NavRoom>(
  (r) => r.position ?? 0,
  (r) => r.title,
  (r) => r.id,
);
export const compareSpaces = byPositionNameId<NavSpace>(
  (s) => s.position,
  (s) => s.name,
  (s) => s.id,
);
export const compareCategories = byPositionNameId<NavCategory>(
  (c) => c.position,
  (c) => c.name,
  (c) => c.id,
);

/** The channel type a room shows, or null for groups and DMs. */
export function channelType(room: Pick<NavRoom, "kind" | "public" | "postingPolicy">): ChannelType | null {
  if (room.kind !== "channel") return null;
  if (room.postingPolicy === "announcement") return "announcement";
  return room.public ? "standard" : "private";
}

/** Create-request fields for a channel type. */
export function channelTypeRequest(type: ChannelType): { public: boolean; postingPolicy: PostingPolicy } {
  if (type === "private") return { public: false, postingPolicy: "open" };
  if (type === "announcement") return { public: true, postingPolicy: "announcement" };
  return { public: true, postingPolicy: "open" };
}

export const CHANNEL_TYPE_LABELS: Record<ChannelType, string> = {
  standard: "Standard channel",
  private: "Private channel",
  announcement: "Announcement channel",
};

export const CHANNEL_TYPE_HINTS: Record<ChannelType, string> = {
  standard: "Anyone in the company can find and join it.",
  private: "Only invited members can see it.",
  announcement: "Everyone in the company can read it; only owners and moderators post.",
};

/** A short subtitle for a room row (archived first, then type). */
export function roomSubtitle(room: NavRoom): string {
  if (room.archived) return "Archived";
  if (room.kind === "dm") return "Direct message";
  if (room.kind === "group") return "Private group";
  const type = channelType(room)!;
  return room.topic ? room.topic : CHANNEL_TYPE_LABELS[type];
}

export interface BuildNavOptions {
  /** Ignore collapsed state (used while filtering, so matches stay visible). */
  expandAll?: boolean;
  /** Drop sections that hold no rooms (used while filtering). */
  hideEmpty?: boolean;
}

/**
 * Groups the visible rooms into the navigation sections. Rooms are never
 * dropped: a room whose space or category is unknown falls back to the
 * space's uncategorized group or to "Channels".
 */
export function buildConnectNav<R extends NavRoom>(
  rooms: readonly R[],
  nav: NavSnapshot,
  options: BuildNavOptions = {},
): NavSection<R>[] {
  const collapsed = new Set(options.expandAll ? [] : nav.collapsed);
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const favoriteIds = nav.favorites.filter((id, i) => byId.has(id) && nav.favorites.indexOf(id) === i);
  const favoriteSet = new Set(favoriteIds);
  const spaces = nav.spaces.filter((s) => !s.archived).slice().sort(compareSpaces);
  const spaceIds = new Set(spaces.map((s) => s.id));
  const categories = nav.categories.filter((c) => spaceIds.has(c.spaceId)).slice().sort(compareCategories);
  const categoryIds = new Set(categories.map((c) => c.id));

  const section = (
    key: string,
    kind: NavSectionKind,
    title: string,
    extra: Partial<NavSection<R>> = {},
  ): NavSection<R> => ({ key, kind, title, collapsed: collapsed.has(key), rooms: [], children: [], ...extra });

  const favorites = section("favorites", "favorites", NAV_SECTION_TITLES.favorites);
  favorites.rooms = favoriteIds.map((id) => byId.get(id)!);
  const spaceSections = new Map<string, NavSection<R>>();
  for (const s of spaces) {
    spaceSections.set(
      s.id,
      section(spaceSectionKey(s.id), "space", s.name, {
        spaceId: s.id,
        icon: s.icon,
        canManage: !!s.canManage,
        canCreateChannel: !!s.canCreateChannel,
      }),
    );
  }
  const categorySections = new Map<string, NavSection<R>>();
  for (const c of categories) {
    const parent = spaceSections.get(c.spaceId)!;
    const child = section(categorySectionKey(c.id), "category", c.name, {
      spaceId: c.spaceId,
      categoryId: c.id,
      canManage: parent.canManage,
      canCreateChannel: parent.canCreateChannel,
    });
    categorySections.set(c.id, child);
    parent.children.push(child);
  }
  const channels = section("channels", "channels", NAV_SECTION_TITLES.channels);
  const groups = section("groups", "groups", NAV_SECTION_TITLES.groups);
  const direct = section("direct", "direct", NAV_SECTION_TITLES.direct);

  for (const room of rooms) {
    if (favoriteSet.has(room.id)) continue;
    if (room.kind === "dm") direct.rooms.push(room);
    else if (room.kind === "group") groups.rooms.push(room);
    else if (room.spaceId && spaceIds.has(room.spaceId)) {
      const category =
        room.categoryId && categoryIds.has(room.categoryId) ? categorySections.get(room.categoryId) : undefined;
      (category && category.spaceId === room.spaceId ? category : spaceSections.get(room.spaceId)!).rooms.push(room);
    } else channels.rooms.push(room);
  }
  channels.rooms.sort(compareRooms);
  for (const s of spaceSections.values()) {
    s.rooms.sort(compareRooms);
    for (const c of s.children) c.rooms.sort(compareRooms);
  }

  const count = (s: NavSection<R>): number => s.rooms.length + s.children.reduce((n, c) => n + count(c), 0);
  const result: NavSection<R>[] = [];
  if (favorites.rooms.length) result.push(favorites);
  for (const s of spaces) {
    const node = spaceSections.get(s.id)!;
    if (options.hideEmpty) {
      node.children = node.children.filter((c) => c.rooms.length > 0);
      if (count(node) === 0) continue;
    }
    result.push(node);
  }
  for (const fixed of [channels, groups, direct]) if (fixed.rooms.length) result.push(fixed);
  return result;
}

export type NavRow<R extends NavRoom = NavRoom> =
  | { type: "section"; key: string; depth: 0 | 1; section: NavSection<R> }
  | { type: "room"; key: string; depth: 0 | 1 | 2; room: R; sectionKey: string };

/**
 * Flattens the sections into list rows (for virtualized lists). Rooms of a
 * collapsed section, and everything inside a collapsed space, are omitted.
 */
export function flattenNav<R extends NavRoom>(sections: readonly NavSection<R>[]): NavRow<R>[] {
  const rows: NavRow<R>[] = [];
  for (const s of sections) {
    rows.push({ type: "section", key: s.key, depth: 0, section: s });
    if (s.collapsed) continue;
    const roomDepth = s.kind === "space" ? 1 : 0;
    for (const room of s.rooms) rows.push({ type: "room", key: `${s.key}/${room.id}`, depth: roomDepth, room, sectionKey: s.key });
    for (const c of s.children) {
      rows.push({ type: "section", key: c.key, depth: 1, section: c });
      if (c.collapsed) continue;
      for (const room of c.rooms) rows.push({ type: "room", key: `${c.key}/${room.id}`, depth: 2, room, sectionKey: c.key });
    }
  }
  return rows;
}

/** Optimistic local change of a favorite (the server answer replaces it). */
export function withFavorite(nav: NavSnapshot, id: string, favorite: boolean): NavSnapshot {
  const rest = nav.favorites.filter((f) => f !== id);
  return { ...nav, favorites: favorite ? [...rest, id] : rest };
}

/** Optimistic local change of a collapsed section. */
export function withCollapsed(nav: NavSnapshot, key: string, collapsed: boolean): NavSnapshot {
  const rest = nav.collapsed.filter((k) => k !== key);
  return { ...nav, collapsed: collapsed ? [...rest, key].sort() : rest };
}

/** Normalizes a server navigation payload (missing fields become empty). */
export function normalizeNav(raw: Partial<NavSnapshot> | null | undefined): NavSnapshot {
  return {
    spaces: Array.isArray(raw?.spaces) ? raw!.spaces : [],
    categories: Array.isArray(raw?.categories) ? raw!.categories : [],
    favorites: Array.isArray(raw?.favorites) ? raw!.favorites : [],
    favoriteRooms: Array.isArray(raw?.favoriteRooms) ? raw!.favoriteRooms : [],
    collapsed: Array.isArray(raw?.collapsed) ? raw!.collapsed : [],
    canCreateSpace: !!raw?.canCreateSpace,
  };
}

/**
 * The loaded rooms plus the favorite rooms the navigation snapshot carries
 * that are not loaded yet (a favorite on a later list page). A loaded row
 * always wins over the snapshot's copy.
 */
export function withFavoriteRooms<R extends NavRoom>(rooms: readonly R[], nav: NavSnapshot): R[] {
  const extra = nav.favoriteRooms ?? [];
  if (!extra.length) return rooms as R[];
  const known = new Set(rooms.map((r) => r.id));
  const favorites = new Set(nav.favorites);
  return [...rooms, ...(extra.filter((r) => favorites.has(r.id) && !known.has(r.id)) as R[])];
}

/**
 * A key naming the spaces and categories that rooms point to but the
 * snapshot does not list ("" when none): a room moved or a space created on
 * another device. Clients reload the snapshot once per new key.
 */
export function unknownNavRefs(rooms: readonly NavRoom[], nav: NavSnapshot): string {
  const spaces = new Set(nav.spaces.map((s) => s.id));
  const categories = new Set(nav.categories.map((c) => c.id));
  const missing = new Set<string>();
  for (const r of rooms) {
    if (r.kind !== "channel") continue;
    if (r.spaceId && !spaces.has(r.spaceId)) missing.add(`space:${r.spaceId}`);
    if (r.categoryId && !categories.has(r.categoryId)) missing.add(`category:${r.categoryId}`);
  }
  return [...missing].sort().join(",");
}

/** Minimum time between focus or visibility reloads of the snapshot. */
export const NAV_FOCUS_RELOAD_MS = 15_000;

/**
 * A throttle for focus-driven reloads: returns true (and records the time)
 * when at least `interval` passed since the last accepted call.
 */
export function navReloadThrottle(interval = NAV_FOCUS_RELOAD_MS, now: () => number = Date.now) {
  let last = -Infinity;
  return () => {
    const t = now();
    if (t - last < interval) return false;
    last = t;
    return true;
  };
}

// ---------------------------------------------------------------------------
// Space administration requests (shared by the web dialogs and the mobile
// sheets). The server decides every right; these only shape the requests.

export const SPACE_KIND_LABELS: Record<SpaceKind, string> = {
  team: "Team",
  project: "Project",
  department: "Department",
};

export const spacePath = (id: string) => `${SPACES_PATH}/${encodeURIComponent(id)}`;
export const spaceMembersPath = (id: string) => `${spacePath(id)}/members`;
export const spaceCategoriesPath = (id: string) => `${spacePath(id)}/categories`;
export const spaceCategoryPath = (space: string, category: string) =>
  `${spaceCategoriesPath(space)}/${encodeURIComponent(category)}`;
export const categoryDeletePath = (space: string, category: NavCategory) =>
  `${spaceCategoryPath(space, category.id)}?expectedVersion=${category.version ?? 1}`;

export interface SpaceDraft {
  kind: SpaceKind;
  name: string;
  icon: string;
  memberIds: string[];
  projectId: string;
  departmentId: string;
}

/** Whether a new-space draft can be sent (the server validates again). */
export function spaceDraftReady(d: SpaceDraft): boolean {
  return (
    d.name.trim() !== "" &&
    (d.kind !== "project" || d.projectId !== "") &&
    (d.kind !== "department" || d.departmentId !== "")
  );
}

/** POST /connect/v2/spaces body for a draft. */
export function createSpaceBody(d: SpaceDraft): Record<string, unknown> {
  return {
    name: d.name.trim(),
    kind: d.kind,
    icon: d.icon,
    memberIds: d.memberIds,
    ...(d.kind === "project" ? { projectId: d.projectId } : {}),
    ...(d.kind === "department" ? { departmentId: d.departmentId } : {}),
  };
}

/** PATCH bodies (category path and body) that swap a category with its neighbour. */
export function categorySwap(
  space: string,
  categories: readonly NavCategory[],
  index: number,
  delta: -1 | 1,
): { path: string; body: Record<string, unknown> }[] {
  const current = categories[index];
  const next = categories[index + delta];
  if (!current || !next) return [];
  // Equal positions are separated so the order really changes.
  const moved = current.position === next.position ? next.position + delta : next.position;
  return [
    { path: spaceCategoryPath(space, current.id), body: { expectedVersion: current.version ?? 1, position: moved } },
    { path: spaceCategoryPath(space, next.id), body: { expectedVersion: next.version ?? 1, position: current.position } },
  ];
}

/**
 * Where a channel may be moved, as far as the snapshot tells: the client only
 * offers what the server will likely accept, and the server decides.
 * Moving needs management of the current space, or of the room; a target
 * space needs management, or room management plus channel creation there.
 */
export function placementOptions(
  nav: NavSnapshot,
  room: Pick<NavRoom, "kind" | "spaceId">,
  permissions: Pick<RoomPermissions, "manage"> | undefined,
): { placeable: boolean; spaces: NavSpace[]; categories: NavCategory[]; space?: NavSpace } {
  const space = nav.spaces.find((s) => s.id === room.spaceId);
  const manage = !!permissions?.manage;
  const placeable = room.kind === "channel" && (!space || !!space.canManage) && (manage || !!space?.canManage);
  const spaces = nav.spaces
    .filter((s) => !s.archived && (s.canManage || (manage && s.canCreateChannel)))
    .sort(compareSpaces);
  const categories =
    placeable && space?.canManage
      ? nav.categories.filter((c) => c.spaceId === space.id).sort(compareCategories)
      : [];
  return { placeable, spaces, categories, space };
}

/** Request paths (relative to /api/companies/{cid}). */
export const NAV_PATH = "/connect/v2/nav";
export const NAV_SECTIONS_PATH = "/connect/v2/nav/sections";
export const SPACES_PATH = "/connect/v2/spaces";
export const roomPreferencesPath = (id: string) => `/conversations/${encodeURIComponent(id)}/preferences`;

// ---------------------------------------------------------------------------
// Scoped cache of the last navigation snapshot per server, company and user,
// so a remount shows the same order immediately. Registered with the T018
// scope reset (scopeStores.ts) as "connect_nav".

const navCache = new Map<string, NavSnapshot>();
// Bumped by every scope reset: a request started before the reset carries
// the old generation and can no longer refill the cache.
let navGeneration = 0;

export function navCacheKey(scope: { serverOrigin?: string; companyId: string; userId: string }): string {
  return `${scope.serverOrigin ?? ""}|${scope.companyId}|${scope.userId}`;
}

/** The current scope generation; capture it before a request. */
export function navScopeGeneration(): number {
  return navGeneration;
}

export function readNavCache(key: string): NavSnapshot | undefined {
  return navCache.get(key);
}

/**
 * Stores a snapshot. With `generation` (captured when the request started),
 * a write after a scope reset is dropped and false is returned.
 */
export function writeNavCache(key: string, nav: NavSnapshot, generation?: number): boolean {
  if (generation !== undefined && generation !== navGeneration) return false;
  navCache.set(key, nav);
  return true;
}

export function clearNavCache(): void {
  navGeneration++;
  navCache.clear();
}

export function navCacheSize(): number {
  return navCache.size;
}
