// C-MEET-02: the right offer for the chosen people, and nobody is dropped.
import { beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { groupTitle } from "../../../../shared/communication/meetingPeople";
import { chatForPeople, chatsWithAll, directChat } from "./meetingChat";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../client", () => ({
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
  client: { request: env.request },
}));

const rooms = [
  { id: "aditi-dm", kind: "dm", title: "Direct message", peerId: "aditi" },
  { id: "tower", kind: "group", title: "Phoenix Tower" },
  { id: "design", kind: "channel", title: "Design" },
  { id: "closed", kind: "group", title: "Closed" },
];
const members: Record<string, object[]> = {
  pair: [{ userId: "me" }, { userId: "aditi" }, { userId: "neha" }],
  tower: [{ userId: "me" }, { userId: "aditi" }, { userId: "neha" }],
  design: [{ userId: "me" }, { userId: "aditi" }, { userId: "neha", active: false }],
};

beforeEach(() => {
  env.request.mockReset();
  env.request.mockImplementation(async (path: string) => {
    const room = path.split("/").at(-1)!;
    if (room === "closed") throw new NativeApiError(403, "forbidden", "No");
    return { members: members[room] };
  });
});

it("finds the private chat with one person", () => {
  expect(directChat(rooms, "aditi")).toBe("aditi-dm");
  expect(directChat(rooms, "neha")).toBe("");
});

it("offers only the group chats in which all chosen people are", async () => {
  const known = new Map<string, readonly string[]>();
  expect(await chatsWithAll("c", rooms, ["aditi"], known)).toEqual(["tower", "design"]);
  // Somebody who left does not count
  expect(await chatsWithAll("c", rooms, ["aditi", "neha"], known)).toEqual(["tower"]);
  expect(await chatsWithAll("c", rooms, ["aditi", "dev"], known)).toEqual([]);
  // Every chat was read once
  expect(env.request).toHaveBeenCalledTimes(3);
});

it("says that it does not know when a chat could not be read", async () => {
  env.request.mockRejectedValueOnce(new Error("Offline"));
  await expect(chatsWithAll("c", rooms, ["aditi"], new Map())).rejects.toThrow("Offline");
});

const CHATS = "/companies/c/conversations";
const aditi = { id: "aditi", name: "Aditi Rao" };
const neha = { id: "neha", name: "Neha Kapoor" };
const dev = { id: "dev", name: "Dev Kulkarni" };
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

it("reuses a matching group beyond the first conversation page", async () => {
  env.request.mockImplementation(async (path: string) => {
    if (path === CHATS) return { conversations: [rooms[0]], hasMore: true, cursor: "next" };
    if (path === CHATS + "?cursor=next") return { conversations: [rooms[1]], hasMore: false };
    return { members: members.tower };
  });
  await expect(chatForPeople("c", [aditi, neha])).resolves.toBe("tower");
  expect(posts()).toHaveLength(0);
});
/** The server has these chats and makes "new". */
const server = (list: object[]) =>
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (method === "POST") return { id: "new" };
    return path === CHATS ? { conversations: list } : { members: members[path.split("/").at(-1)!] };
  });

it("takes the private chat with one person", async () => {
  server(rooms);
  expect(await chatForPeople("c", [neha])).toBe("new");
  expect(env.request.mock.calls).toEqual([[CHATS, "POST", { kind: "dm", public: false, participantIds: ["neha"] }]]);
});

it("takes the group chat with exactly these people, never one with others in it or an open one", async () => {
  server(rooms.slice(0, 3));
  expect(await chatForPeople("c", [aditi, neha])).toBe("tower");
  expect(posts()).toEqual([]);
  expect(await chatForPeople("c", [aditi, dev])).toBe("new");
  expect(posts()).toEqual([[CHATS, "POST", {
    kind: "group", title: "Aditi Rao, Dev Kulkarni", public: false, participantIds: ["aditi", "dev"],
  }]]);
  server([{ id: "pair", kind: "group", title: "Open", public: true }]);
  expect(await chatForPeople("c", [aditi, neha])).toBe("new");
});

it("has one chat of my own for meetings with only guests, and never another chat in which I am alone", async () => {
  members.alone = [{ userId: "me" }];
  members.old = [{ userId: "me" }, { userId: "aditi" }];
  server([
    { id: "alone", kind: "group", title: "Phoenix Tower" },
    { id: "old", kind: "group", title: "Meetings with guests" },
  ]);
  expect(await chatForPeople("c", [])).toBe("new");
  expect(posts()).toEqual([[CHATS, "POST", { kind: "group", title: "Meetings with guests", public: false, participantIds: [] }]]);
  server([{ id: "alone", kind: "group", title: "Meetings with guests" }]);
  expect(await chatForPeople("c", [])).toBe("alone");
});

it("does not make a second chat when only the answer was lost", async () => {
  server([{ id: "design", kind: "channel", title: "Design" }]);
  env.request.mockResolvedValueOnce({ conversations: [] }).mockRejectedValueOnce(new Error("Connection lost"));
  await expect(chatForPeople("c", [aditi, neha])).rejects.toThrow("Connection lost");
  server([{ id: "pair", kind: "group", title: "Aditi Rao, Neha Kapoor" }]);
  expect(await chatForPeople("c", [aditi, neha])).toBe("pair");
  expect(posts()).toHaveLength(1);
});

it("keeps the title of a new chat short", () => {
  const names = Array.from({ length: 40 }, (_, i) => `Person number ${i}`);
  const title = groupTitle(names);
  expect(new TextEncoder().encode(title).length).toBeLessThanOrEqual(120);
  expect(title).toMatch(/^Person number 0, .* and \d+ more$/);
});
