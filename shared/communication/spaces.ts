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
  collapsed: string[];
  canCreateSpace: boolean;
}

export const EMPTY_NAV: NavSnapshot = Object.freeze({
  spaces: [],
  categories: [],
  favorites: [],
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
    collapsed: Array.isArray(raw?.collapsed) ? raw!.collapsed : [],
    canCreateSpace: !!raw?.canCreateSpace,
  };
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

export function navCacheKey(scope: { serverOrigin?: string; companyId: string; userId: string }): string {
  return `${scope.serverOrigin ?? ""}|${scope.companyId}|${scope.userId}`;
}

export function readNavCache(key: string): NavSnapshot | undefined {
  return navCache.get(key);
}

export function writeNavCache(key: string, nav: NavSnapshot): void {
  navCache.set(key, nav);
}

export function clearNavCache(): void {
  navCache.clear();
}

export function navCacheSize(): number {
  return navCache.size;
}
