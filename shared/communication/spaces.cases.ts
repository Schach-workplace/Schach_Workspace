// Connect 2.0 T019: navigation order and channel types, run by the web and
// mobile suites against the same implementation. The golden layout below is
// the acceptance check "consistent order across clients": both suites must
// produce it byte for byte.
import type { NavRoom, NavSection, NavSnapshot } from "./spaces";

type Spaces = typeof import("./spaces");

const room = (id: string, title: string, extra: Partial<NavRoom> = {}): NavRoom => ({
  id,
  title,
  kind: "channel",
  public: true,
  ...extra,
});

export const NAV_FIXTURE_ROOMS: NavRoom[] = [
  room("r-dm-2", "Direct message", { kind: "dm", public: false }),
  room("r-general", "general", { spaceId: "s-apollo", categoryId: "c-delivery", position: 0 }),
  room("r-leads", "leads", { spaceId: "s-apollo", categoryId: "c-delivery", public: false }),
  room("r-news", "news", { spaceId: "s-apollo", categoryId: "c-planning", postingPolicy: "announcement" }),
  room("r-apollo-lobby", "Lobby", { spaceId: "s-apollo" }),
  room("r-random", "random"),
  room("r-Announcements", "Announcements", { postingPolicy: "announcement" }),
  room("r-alpha", "alpha"),
  room("r-group", "Design crew", { kind: "group", public: false }),
  room("r-dm-1", "Direct message", { kind: "dm", public: false }),
  room("r-orphan-cat", "orphan", { spaceId: "s-apollo", categoryId: "c-gone" }),
  room("r-orphan-space", "zeta", { spaceId: "s-unknown", categoryId: "c-unknown" }),
  room("r-archived-space", "old", { spaceId: "s-archived" }),
  room("r-ops-pinned", "rota", { spaceId: "s-ops", position: -5 }),
  room("r-ops-b", "Beta", { spaceId: "s-ops" }),
  room("r-ops-a", "beta", { spaceId: "s-ops" }),
];

export const NAV_FIXTURE: NavSnapshot = {
  spaces: [
    { id: "s-ops", name: "ops", kind: "team", position: 2, canManage: false, canCreateChannel: true, role: "member" },
    { id: "s-apollo", name: "Apollo", kind: "project", position: 2, icon: "🚀", canManage: true, canCreateChannel: true, role: "manager" },
    { id: "s-archived", name: "Archive", kind: "team", position: 0, archived: true, canManage: true },
    { id: "s-empty", name: "Empty", kind: "team", position: 9 },
  ],
  categories: [
    { id: "c-delivery", spaceId: "s-apollo", name: "Delivery", position: 1 },
    { id: "c-planning", spaceId: "s-apollo", name: "Planning", position: -1 },
    { id: "c-empty", spaceId: "s-apollo", name: "Backlog", position: 5 },
    { id: "c-foreign", spaceId: "s-hidden", name: "Hidden", position: 0 },
  ],
  favorites: ["r-leads", "r-missing", "r-dm-1", "r-leads"],
  collapsed: ["category:c-empty", "space:s-ops"],
  canCreateSpace: true,
};

/** Compact, stable rendering of the navigation for golden comparisons. */
export function describeNav(sections: readonly NavSection[]): string {
  const lines: string[] = [];
  const walk = (s: NavSection, depth: number) => {
    lines.push(`${"  ".repeat(depth)}[${s.key}${s.collapsed ? " collapsed" : ""}] ${s.title}`);
    for (const r of s.rooms) lines.push(`${"  ".repeat(depth + 1)}${r.id}`);
    for (const c of s.children) walk(c, depth + 1);
  };
  for (const s of sections) walk(s, 0);
  return lines.join("\n");
}

export const NAV_GOLDEN = [
  "[favorites] Favorites",
  "  r-leads",
  "  r-dm-1",
  "[space:s-apollo] Apollo",
  "  r-apollo-lobby",
  "  r-orphan-cat",
  "  [category:c-planning] Planning",
  "    r-news",
  "  [category:c-delivery] Delivery",
  "    r-general",
  "  [category:c-empty collapsed] Backlog",
  "[space:s-ops collapsed] ops",
  "  r-ops-pinned",
  "  r-ops-b",
  "  r-ops-a",
  "[space:s-empty] Empty",
  "[channels] Channels",
  "  r-alpha",
  "  r-Announcements",
  "  r-archived-space",
  "  r-random",
  "  r-orphan-space",
  "[groups] Groups",
  "  r-group",
  "[direct] Direct messages",
  "  r-dm-2",
].join("\n");

export function registerSpacesCases(it: any, expect: any, spaces: Spaces) {
  it("orders favorites, spaces, categories and fixed groups identically on every client", () => {
    const sections = spaces.buildConnectNav(NAV_FIXTURE_ROOMS, NAV_FIXTURE);
    expect(describeNav(sections)).toBe(NAV_GOLDEN);
  });

  it("is independent of the input order of rooms, spaces and categories (except groups and DMs)", () => {
    const shuffled: NavSnapshot = {
      ...NAV_FIXTURE,
      spaces: [...NAV_FIXTURE.spaces].reverse(),
      categories: [...NAV_FIXTURE.categories].reverse(),
    };
    const channelsFirst = [...NAV_FIXTURE_ROOMS].sort((a, b) => (a.kind === "channel" ? 0 : 1) - (b.kind === "channel" ? 0 : 1) || (a.id < b.id ? 1 : -1));
    // Groups and DMs keep the server's list order; keep it for the comparison.
    const others = NAV_FIXTURE_ROOMS.filter((r) => r.kind !== "channel");
    const rooms = [...channelsFirst.filter((r) => r.kind === "channel"), ...others];
    expect(describeNav(spaces.buildConnectNav(rooms, shuffled))).toBe(NAV_GOLDEN);
  });

  it("compares text without locale collation", () => {
    const names = ["beta", "Beta", "alpha", "Ångström", "zeta", "Alpha"];
    expect([...names].sort(spaces.compareText)).toEqual(["Alpha", "alpha", "Beta", "beta", "zeta", "Ångström"]);
  });

  it("never drops a room: unknown spaces and categories fall back", () => {
    const sections = spaces.buildConnectNav(NAV_FIXTURE_ROOMS, NAV_FIXTURE);
    const ids = spaces
      .flattenNav(spaces.buildConnectNav(NAV_FIXTURE_ROOMS, NAV_FIXTURE, { expandAll: true }))
      .filter((r) => r.type === "room")
      .map((r) => (r as { room: NavRoom }).room.id)
      .sort();
    expect(ids).toEqual(NAV_FIXTURE_ROOMS.map((r) => r.id).sort());
    expect(sections.some((s) => s.key === "space:s-archived")).toBe(false);
    expect(sections.some((s) => s.children.some((c) => c.key === "category:c-foreign"))).toBe(false);
  });

  it("keeps existing rooms working with no spaces at all", () => {
    const legacy = NAV_FIXTURE_ROOMS.map(({ spaceId: _s, categoryId: _c, position: _p, ...r }) => r as NavRoom);
    const sections = spaces.buildConnectNav(legacy, spaces.EMPTY_NAV);
    expect(sections.map((s) => s.key)).toEqual(["channels", "groups", "direct"]);
    expect(sections[0].rooms.map((r) => r.title)).toEqual([
      "alpha",
      "Announcements",
      "Beta",
      "beta",
      "general",
      "leads",
      "Lobby",
      "news",
      "old",
      "orphan",
      "random",
      "rota",
      "zeta",
    ]);
  });

  it("flattens to rows, hiding the rooms of collapsed sections", () => {
    const rows = spaces.flattenNav(spaces.buildConnectNav(NAV_FIXTURE_ROOMS, NAV_FIXTURE));
    const keys = rows.map((r) => r.key);
    expect(keys).toContain("space:s-ops");
    expect(keys).not.toContain("space:s-ops/r-ops-a");
    expect(keys).toContain("category:c-empty");
    expect(keys.indexOf("space:s-apollo/r-apollo-lobby")).toBeLessThan(keys.indexOf("category:c-planning"));
    const news = rows.find((r) => r.key === "category:c-planning/r-news")!;
    expect(news.depth).toBe(2);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("expands everything and hides empty sections while filtering", () => {
    const matches = NAV_FIXTURE_ROOMS.filter((r) => r.title.toLowerCase().includes("beta"));
    const sections = spaces.buildConnectNav(matches, NAV_FIXTURE, { expandAll: true, hideEmpty: true });
    expect(describeNav(sections)).toBe(["[space:s-ops] ops", "  r-ops-b", "  r-ops-a"].join("\n"));
  });

  it("maps channel types to request fields and back", () => {
    for (const type of ["standard", "private", "announcement"] as const) {
      const request = spaces.channelTypeRequest(type);
      expect(spaces.channelType({ kind: "channel", ...request })).toBe(type);
    }
    expect(spaces.channelType({ kind: "group", public: false })).toBe(null);
    expect(spaces.channelType({ kind: "channel", public: true })).toBe("standard");
    expect(spaces.roomSubtitle(room("x", "x", { postingPolicy: "announcement" }))).toBe("Announcement channel");
    expect(spaces.roomSubtitle(room("x", "x", { topic: "Daily sync" }))).toBe("Daily sync");
    expect(spaces.roomSubtitle(room("x", "x", { archived: true, topic: "t" }))).toBe("Archived");
  });

  it("applies optimistic favorite and collapse changes like the server", () => {
    let nav = spaces.withFavorite(NAV_FIXTURE, "r-alpha", true);
    expect(nav.favorites[nav.favorites.length - 1]).toBe("r-alpha");
    nav = spaces.withFavorite(nav, "r-leads", false);
    expect(nav.favorites).not.toContain("r-leads");
    nav = spaces.withFavorite(nav, "r-leads", true);
    expect(nav.favorites[nav.favorites.length - 1]).toBe("r-leads");
    nav = spaces.withCollapsed(nav, "favorites", true);
    expect(nav.collapsed).toEqual(["category:c-empty", "favorites", "space:s-ops"]);
    nav = spaces.withCollapsed(nav, "space:s-ops", false);
    expect(nav.collapsed).toEqual(["category:c-empty", "favorites"]);
    expect(NAV_FIXTURE.favorites).toEqual(["r-leads", "r-missing", "r-dm-1", "r-leads"]);
  });

  it("normalizes partial server payloads from older servers", () => {
    expect(spaces.normalizeNav(undefined)).toEqual(spaces.EMPTY_NAV);
    expect(spaces.normalizeNav({ favorites: ["a"] }).favorites).toEqual(["a"]);
    expect(spaces.normalizeNav({ spaces: null as never }).spaces).toEqual([]);
  });

  it("keeps one navigation snapshot per server, company and user, cleared by scope reset", () => {
    const a = spaces.navCacheKey({ serverOrigin: "https://one.test", companyId: "a", userId: "u" });
    const b = spaces.navCacheKey({ serverOrigin: "https://one.test", companyId: "b", userId: "u" });
    spaces.writeNavCache(a, { ...spaces.EMPTY_NAV, favorites: ["x"] });
    expect(spaces.readNavCache(b)).toBe(undefined);
    expect(spaces.readNavCache(a)!.favorites).toEqual(["x"]);
    spaces.clearNavCache();
    expect(spaces.readNavCache(a)).toBe(undefined);
  });

  it("drops a snapshot that was requested before a scope reset", () => {
    const key = spaces.navCacheKey({ serverOrigin: "https://one.test", companyId: "a", userId: "u" });
    const started = spaces.navScopeGeneration();
    spaces.clearNavCache(); // logout while the request is in flight
    expect(spaces.writeNavCache(key, { ...spaces.EMPTY_NAV, favorites: ["late"] }, started)).toBe(false);
    expect(spaces.readNavCache(key)).toBe(undefined);
    expect(spaces.writeNavCache(key, spaces.EMPTY_NAV, spaces.navScopeGeneration())).toBe(true);
    spaces.clearNavCache();
  });

  it("shows favorites that are not on a loaded list page, never twice", () => {
    const loaded = NAV_FIXTURE_ROOMS.slice(0, 3);
    const far = room("r-far", "far away", { kind: "group", public: false });
    const nav: NavSnapshot = { ...NAV_FIXTURE, favorites: ["r-far", "r-general"], favoriteRooms: [far, loaded[1]] };
    const rooms = spaces.withFavoriteRooms(loaded, nav);
    expect(rooms.map((r) => r.id)).toEqual([...loaded.map((r) => r.id), "r-far"]);
    expect(spaces.buildConnectNav(rooms, nav)[0].rooms.map((r) => r.id)).toEqual(["r-far", "r-general"]);
    // An unfavorited room in the snapshot (stale copy) is not added.
    expect(spaces.withFavoriteRooms(loaded, { ...nav, favorites: [] }).length).toBe(3);
  });

  it("names unknown spaces and categories so the snapshot is reloaded once", () => {
    expect(spaces.unknownNavRefs(NAV_FIXTURE_ROOMS, NAV_FIXTURE)).toBe(
      "category:c-gone,category:c-unknown,space:s-unknown",
    );
    const known = NAV_FIXTURE_ROOMS.filter((r) => !r.id.startsWith("r-orphan"));
    expect(spaces.unknownNavRefs(known, NAV_FIXTURE)).toBe("");
  });

  it("throttles focus reloads", () => {
    let now = 0;
    const allow = spaces.navReloadThrottle(1000, () => now);
    expect(allow()).toBe(true);
    now = 999;
    expect(allow()).toBe(false);
    now = 1000;
    expect(allow()).toBe(true);
  });

  it("shapes space administration requests the same way on every client", () => {
    const draft = { kind: "project" as const, name: "  Apollo ", icon: "🚀", memberIds: ["u2"], projectId: "", departmentId: "d1" };
    expect(spaces.spaceDraftReady(draft)).toBe(false);
    expect(spaces.createSpaceBody({ ...draft, projectId: "p1" })).toEqual({
      name: "Apollo",
      kind: "project",
      icon: "🚀",
      memberIds: ["u2"],
      projectId: "p1",
    });
    expect(spaces.spaceDraftReady({ ...draft, kind: "team" })).toBe(true);
    expect(spaces.spaceMembersPath("s 1")).toBe("/connect/v2/spaces/s%201/members");
    expect(spaces.categoryDeletePath("s1", { id: "c1", spaceId: "s1", name: "x", position: 1, version: 3 })).toBe(
      "/connect/v2/spaces/s1/categories/c1?expectedVersion=3",
    );
    const categories = [
      { id: "c1", spaceId: "s1", name: "a", position: 1, version: 2 },
      { id: "c2", spaceId: "s1", name: "b", position: 1, version: 5 },
    ];
    expect(spaces.categorySwap("s1", categories, 0, 1)).toEqual([
      { path: "/connect/v2/spaces/s1/categories/c1", body: { expectedVersion: 2, position: 2 } },
      { path: "/connect/v2/spaces/s1/categories/c2", body: { expectedVersion: 5, position: 1 } },
    ]);
    expect(spaces.categorySwap("s1", categories, 1, 1)).toEqual([]);
  });

  it("offers channel moves only where the snapshot says they may succeed", () => {
    // In a managed space: every manageable or creatable space, and its categories.
    const inApollo = spaces.placementOptions(NAV_FIXTURE, { kind: "channel", spaceId: "s-apollo" }, { manage: false });
    expect(inApollo.placeable).toBe(true);
    expect(inApollo.spaces.map((s) => s.id)).toEqual(["s-apollo"]);
    expect(inApollo.categories.map((c) => c.id)).toEqual(["c-planning", "c-delivery", "c-empty"]);
    // In a space the actor does not manage: nothing to offer.
    expect(spaces.placementOptions(NAV_FIXTURE, { kind: "channel", spaceId: "s-ops" }, { manage: true }).placeable).toBe(false);
    // A company channel the actor manages: into spaces it manages or creates in.
    const company = spaces.placementOptions(NAV_FIXTURE, { kind: "channel" }, { manage: true });
    expect(company.placeable).toBe(true);
    expect(company.spaces.map((s) => s.id)).toEqual(["s-apollo", "s-ops"]);
    expect(company.categories).toEqual([]);
    expect(spaces.placementOptions(NAV_FIXTURE, { kind: "group" }, { manage: true }).placeable).toBe(false);
  });

  it("splits sending from participation in announcement channels (review item 6)", () => {
    const reader = { post: false, react: true, removeOwn: true, call: false, manage: false, editDetails: false, setPostingPolicy: false };
    expect(["post", "react", "removeOwn", "call"].map((a) => spaces.roomAllows(reader, a as "post"))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    // A server before the split sends only "post": its answer covers every action.
    expect(spaces.roomAllows({ post: false }, "react")).toBe(false);
    expect(spaces.roomAllows({ post: true }, "call")).toBe(true);
    // No permissions: the server decides.
    expect(spaces.roomAllows(undefined, "removeOwn")).toBe(true);
  });
}
