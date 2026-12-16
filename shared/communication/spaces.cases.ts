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
}
