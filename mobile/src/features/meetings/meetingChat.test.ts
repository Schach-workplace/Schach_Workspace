// C-MEET-02: the right offer for the chosen people, and nobody is dropped.
import { beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { chatsWithAll, directChat, groupTitle, makeDirectChat, makeGroupChat } from "./meetingChat";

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

it("makes a chat with exactly the chosen people", async () => {
  env.request.mockResolvedValue({ id: "new" });
  expect(await makeDirectChat("c", "neha")).toBe("new");
  const people = [{ id: "aditi", name: "Aditi Rao" }, { id: "dev", name: "Dev Kulkarni" }];
  expect(await makeGroupChat("c", people, rooms, false)).toBe("new");
  expect(env.request.mock.calls).toEqual([
    ["/companies/c/conversations", "POST", { kind: "dm", public: false, participantIds: ["neha"] }],
    ["/companies/c/conversations", "POST", {
      kind: "group", title: "Aditi Rao, Dev Kulkarni", public: false, participantIds: ["aditi", "dev"],
    }],
  ]);
});

it("does not make a second chat when only the answer was lost", async () => {
  env.request.mockResolvedValue({ conversations: [...rooms, { id: "made", kind: "group", title: "Aditi Rao, Dev Kulkarni" }] });
  const people = [{ id: "aditi", name: "Aditi Rao" }, { id: "dev", name: "Dev Kulkarni" }];
  expect(await makeGroupChat("c", people, rooms, true)).toBe("made");
  expect(env.request.mock.calls).toEqual([["/companies/c/conversations"]]);
});

it("keeps the title of a new chat short", () => {
  const names = Array.from({ length: 40 }, (_, i) => `Person number ${i}`);
  const title = groupTitle(names);
  expect(new TextEncoder().encode(title).length).toBeLessThanOrEqual(120);
  expect(title).toMatch(/^Person number 0, .* and \d+ more$/);
});
