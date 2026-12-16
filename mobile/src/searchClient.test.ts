import { describe, expect, it, vi } from "vitest";
import { missingRoute, searchDirectoryPage, searchMessagesPage, type SearchTransport } from "./searchClient";
// The shape of client.ts NativeApiError (importing client.ts needs Expo).
class NativeApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public rows: unknown[] = [],
    public reason = "",
  ) {
    super(message);
  }
}

const people = [
  { id: "u-ana", name: "Ana Lima" },
  { id: "u-bob", name: "Bob" },
];

function transport(answers: Record<string, unknown>) {
  const calls: string[] = [];
  const answer = async (path: string) => {
    calls.push(path);
    for (const [prefix, value] of Object.entries(answers)) {
      if (path.includes(prefix)) {
        if (value instanceof Error) throw value;
        return value;
      }
    }
    throw new NativeApiError(500, "", "unexpected " + path);
  };
  const t: SearchTransport = { search: vi.fn(answer) as never, request: vi.fn(answer) as never };
  return { t, calls };
}

const params = (path: string) => Object.fromEntries(new URLSearchParams(path.split("?")[1]));

describe("native search (T023)", () => {
  it("sends v2 searches with resolved person and room filters", async () => {
    const { t, calls } = transport({
      "/search/rooms": { rooms: [{ id: "r1", title: "Launch", kind: "channel", public: true, archived: false, joined: true }] },
      "/search/messages": { results: [], rooms: [], terms: ["plan"], nextCursor: "c2s.x.y" },
    });
    const page = await searchMessagesPage(t, "co 1", 'plan from:@ana in:#launch has:file', people);
    expect(page.nextCursor).toBe("c2s.x.y");
    const sent = calls.find((c) => c.includes("/search/messages"))!;
    expect(sent.startsWith("/companies/co%201/connect/v2/search/messages?")).toBe(true);
    expect(params(sent)).toEqual({ q: "plan", sender: "u-ana", room: "r1", hasFile: "true" });
  });

  it("limits to the open conversation unless the text names a room", async () => {
    const { t, calls } = transport({
      "/search/rooms": { rooms: [{ id: "r1", title: "Launch", kind: "channel", public: true, archived: false, joined: true }] },
      "/search/messages": { results: [], rooms: [] },
    });
    await searchMessagesPage(t, "co", "plan", people, "", { roomId: "here" });
    expect(params(calls.pop()!)).toEqual({ q: "plan", room: "here" });
    await searchMessagesPage(t, "co", "plan in:#launch", people, "", { roomId: "here" });
    expect(params(calls.pop()!)).toEqual({ q: "plan", room: "r1" });
    const legacy = transport({ "/search/messages": new NativeApiError(404, "", "404 page not found") });
    await expect(searchMessagesPage(legacy.t, "co", "plan", people, "", { roomId: "here" })).rejects.toThrow(/word search only/);
  });

  it("reports a directory page that started over", async () => {
    const t: SearchTransport = {
      search: (async (path: string) => {
        if (params(path).cursor) throw new NativeApiError(409, "refetch_required", "stale", [], "access_changed");
        return { rooms: [{ id: "r9", title: "fresh" }] };
      }) as never,
      request: (async () => ({})) as never,
    };
    const page = await searchDirectoryPage(t, "co", "rooms", "fresh", "c2s.old.mac");
    expect(page.restarted).toBe(true);
    expect(page.items.map((r) => r.id)).toEqual(["r9"]);
  });

  it("refuses unknown names and invalid filters before any request", async () => {
    const { t, calls } = transport({});
    await expect(searchMessagesPage(t, "co", "x from:@zed", people)).rejects.toThrow(/No single person/);
    await expect(searchMessagesPage(t, "co", "on:2026-13-01", people)).rejects.toThrow(/date like/);
    expect(calls).toEqual([]);
  });

  it("starts over when a later page's cursor is refused", async () => {
    let n = 0;
    const t: SearchTransport = {
      search: (async (path: string) => {
        n++;
        if (params(path).cursor) throw new NativeApiError(409, "refetch_required", "stale", [], "cursor_expired");
        return { results: [{ id: "m" + n }], rooms: [], terms: [] };
      }) as never,
      request: (async () => ({})) as never,
    };
    const page = await searchMessagesPage(t, "co", "comet", people, "c2s.old.mac");
    expect(page.restarted).toBe(true);
    expect(page.results.map((r) => r.id)).toEqual(["m2"]);
  });

  it("falls back to the legacy search on an older server, words only", async () => {
    const routeless = new NativeApiError(404, "", "404 page not found");
    expect(missingRoute(routeless)).toBe(true);
    expect(missingRoute(new NativeApiError(404, "not_found", "gone"))).toBe(false);
    const { t, calls } = transport({
      "/search/messages": routeless,
      "/communication/search": { messages: [{ id: "m1", conversationId: "c", body: "old comet" }] },
    });
    const page = await searchMessagesPage(t, "co", "comet", people);
    expect(page.legacy).toBe(true);
    expect(page.nextCursor).toBeUndefined();
    expect(page.results[0]).toMatchObject({ id: "m1", body: "old comet", hasFile: false });
    expect(calls.pop()).toBe("/companies/co/communication/search?q=comet");
    await expect(searchMessagesPage(t, "co", "comet has:file", people)).rejects.toThrow(/word search only/);
  });

  it("does not fall back when the company or a room is not accessible", async () => {
    const { t } = transport({ "/search/messages": new NativeApiError(404, "not_found", "Not found") });
    await expect(searchMessagesPage(t, "co", "comet", people)).rejects.toThrow("Not found");
  });

  it("pages room discovery and people search", async () => {
    const { t, calls } = transport({
      "/search/rooms": { rooms: [{ id: "r1", title: "news", kind: "channel", public: true, archived: false, joined: false }], nextCursor: "c2s.r.m" },
      "/search/people": { people: [{ id: "u1", name: "Ana" }] },
    });
    const rooms = await searchDirectoryPage(t, "co", "rooms", "news");
    expect(rooms.items[0].joined).toBe(false);
    expect(rooms.nextCursor).toBe("c2s.r.m");
    const more = await searchDirectoryPage(t, "co", "people", "an", "c2s.p.m");
    expect(more.items[0].name).toBe("Ana");
    expect(params(calls.pop()!)).toEqual({ q: "an", cursor: "c2s.p.m" });
  });
});
