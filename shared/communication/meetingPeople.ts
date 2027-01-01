// Owner, 26 December 2026: a meeting is planned with people, and nobody chooses "one to one or group". Every meeting
// still belongs to one chat, and only people of this chat can be invited (G-MEET-D02). With one person it is the private
// chat, with more people the chat with exactly these people. Both are made when they are missing. A meeting with only
// guests from outside belongs to a chat of its organizer alone, because guests never see a chat of the company.
import type { MeetingRoom } from "./meetings";

export interface MeetingApi {
  request<T>(path: string, method?: "GET" | "POST", body?: unknown): Promise<T>;
  /** The server does not let this person look into a chat. That is an answer, not a failure. */
  isRefused(error: unknown): boolean;
}
interface RoomMember {
  userId: string;
  active?: boolean;
}

const AT_ONCE = 6; // a company can have many chats: they are read in small steps
const TITLE_BYTES = 110; // the server takes 120

/** The chat of the meetings that somebody has only with guests. Nobody else is in it. */
export const GUEST_MEETINGS_CHAT = "Meetings with guests";

const conversations = (company: string) => `/companies/${encodeURIComponent(company)}/conversations`;

export async function readMeetingChats(api: Pick<MeetingApi, "request">, company: string): Promise<MeetingRoom[]> {
  const rooms = new Map<string, MeetingRoom>();
  const cursors = new Set<string>();
  let cursor = "";
  while (true) {
    const path = conversations(company) + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : "");
    const page = await api.request<{ conversations?: MeetingRoom[]; cursor?: string; hasMore?: boolean }>(path);
    if (!Array.isArray(page.conversations)) throw new Error("The meeting chats could not be read.");
    for (const room of page.conversations) if (room && typeof room.id === "string" && room.id) rooms.set(room.id, room);
    if (!page.hasMore) return [...rooms.values()];
    if (!page.cursor || cursors.has(page.cursor)) throw new Error("The meeting chat list is incomplete.");
    cursor = page.cursor;
    cursors.add(cursor);
  }
}

/** The private chat with a person, or "". */
export const directChat = (rooms: readonly MeetingRoom[], person: string): string =>
  rooms.find(({ kind, peerId }) => kind === "dm" && peerId === person)?.id ?? "";

export const groupChats = (rooms: readonly MeetingRoom[]) => rooms.filter(({ kind }) => kind !== "dm");

/** Active members of a chat. Nobody when the server does not let this person look into it. */
async function readMembers(api: MeetingApi, company: string, room: string): Promise<string[]> {
  try {
    const { members } = await api.request<{ members?: RoomMember[] }>(
      `${conversations(company)}/${encodeURIComponent(room)}`,
    );
    if (!Array.isArray(members)) throw new Error("The people of the chat could not be read.");
    return members.filter((one) => one?.userId && one.active !== false).map(({ userId }) => userId);
  } catch (error) {
    if (api.isRefused(error)) return [];
    throw error;
  }
}

/**
 * The group chats and channels in which all of these people are.
 *
 * @param known members that were read before, by chat. New answers are added
 */
export async function chatsWithAll(
  api: MeetingApi,
  company: string,
  rooms: readonly MeetingRoom[],
  people: readonly string[],
  known: Map<string, readonly string[]>,
): Promise<string[]> {
  const open = groupChats(rooms).filter(({ id }) => !known.has(id));
  for (let at = 0; at < open.length; at += AT_ONCE)
    await Promise.all(
      open.slice(at, at + AT_ONCE).map(async ({ id }) => known.set(id, await readMembers(api, company, id))),
    );
  return groupChats(rooms)
    .filter(({ id }) => people.every((person) => known.get(id)?.includes(person)))
    .map(({ id }) => id);
}

/** "Aditi Rao, Neha Kapoor and 3 more": short enough for the title of a chat. */
export function groupTitle(names: readonly string[]): string {
  const bytes = (words: string) => new TextEncoder().encode(words).length;
  for (let count = names.length; count > 0; count--) {
    const rest = names.length - count;
    const title = names.slice(0, count).join(", ") + (rest ? ` and ${rest} more` : "");
    if (bytes(title) <= TITLE_BYTES) return title;
  }
  return "Meeting";
}

/**
 * The chat for a meeting with exactly these people and me; with nobody it is my own chat for meetings with guests. It
 * is made when there is none. The list is read again each
 * time, so a chat whose answer got lost is found, and people do not get two.
 */
export async function chatForPeople(
  api: MeetingApi,
  company: string,
  people: readonly { id: string; name: string }[],
): Promise<string> {
  const ids = people.map(({ id }) => id);
  const make = async (body: object) => (await api.request<{ id: string }>(conversations(company), "POST", body)).id;
  // The server gives the private chat that is there when these two people already have one
  if (ids.length === 1) return make({ kind: "dm", public: false, participantIds: ids });
  const now = await readMeetingChats(api, company);
  const known = new Map<string, readonly string[]>();
  // Without people the name counts too: another chat in which I am alone can have messages of people who left
  const title = ids.length ? groupTitle(people.map(({ name }) => name)) : GUEST_MEETINGS_CHAT;
  const groups = now.filter((one) => one.kind === "group" && !one.public && (ids.length || one.title === title));
  const [same] = (await chatsWithAll(api, company, groups, ids, known)).filter(
    (id) => known.get(id)?.length === ids.length + 1,
  );
  return same ?? make({ kind: "group", title, public: false, participantIds: ids });
}
