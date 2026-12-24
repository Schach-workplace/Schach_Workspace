// M9-T06.2: every meeting belongs to one chat, and only people of this chat can be invited (G-MEET-D02). One to one
// uses the private chat with the person. A group gets the chats in which all chosen people are, or a new chat.
import type { MeetingRoom } from "../../../../shared/communication/meetings";
import { client, NativeApiError } from "../../client";
import { isRefused } from "../shell/accessRule";
import type { RoomMember } from "./useRoomMembers";

const AT_ONCE = 6; // a company can have many chats: they are read in small steps
const TITLE_BYTES = 110; // the server takes 120

const conversations = (company: string) => `/companies/${encodeURIComponent(company)}/conversations`;

/** The private chat with a person, or "". */
export const directChat = (rooms: readonly MeetingRoom[], person: string): string =>
  rooms.find(({ kind, peerId }) => kind === "dm" && peerId === person)?.id ?? "";

export const groupChats = (rooms: readonly MeetingRoom[]) => rooms.filter(({ kind }) => kind !== "dm");

/** Active members of a chat. Nobody when the server does not let this person look into it. */
export async function readMembers(company: string, room: string): Promise<string[]> {
  try {
    const { members } = await client.request<{ members?: RoomMember[] }>(
      `${conversations(company)}/${encodeURIComponent(room)}`,
    );
    if (!Array.isArray(members)) throw new Error("The people of the chat could not be read.");
    return members.filter((one) => one?.userId && one.active !== false).map(({ userId }) => userId);
  } catch (error) {
    if (isRefused(error)) return [];
    throw error;
  }
}

/**
 * The chats in which all of these people are.
 *
 * @param known members that were read before, by chat. New answers are added
 */
export async function chatsWithAll(
  company: string,
  rooms: readonly MeetingRoom[],
  people: readonly string[],
  known: Map<string, readonly string[]>,
): Promise<string[]> {
  const open = groupChats(rooms).filter(({ id }) => !known.has(id));
  for (let at = 0; at < open.length; at += AT_ONCE)
    await Promise.all(open.slice(at, at + AT_ONCE).map(async ({ id }) => known.set(id, await readMembers(company, id))));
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

/** The server gives the private chat that is there when these two people already have one. */
export const makeDirectChat = async (company: string, person: string): Promise<string> =>
  (await client.request<{ id: string }>(conversations(company), "POST", {
    kind: "dm",
    public: false,
    participantIds: [person],
  })).id;

/**
 * A new group chat with exactly these people. When the answer got lost, the chat may be there: it is looked for
 * before the next try, so that people do not get two.
 *
 * @param before the chats that were there when the form opened
 * @param again an earlier try had no answer
 */
export async function makeGroupChat(
  company: string,
  people: readonly { id: string; name: string }[],
  before: readonly MeetingRoom[],
  again: boolean,
): Promise<string> {
  const title = groupTitle(people.map(({ name }) => name));
  if (again) {
    const { conversations: now = [] } = await client.request<{ conversations?: MeetingRoom[] }>(conversations(company));
    const made = now.find((one) => one.kind === "group" && one.title === title && !before.some(({ id }) => id === one.id));
    if (made) return made.id;
  }
  const { id } = await client.request<{ id: string }>(conversations(company), "POST", {
    kind: "group",
    title,
    public: false,
    participantIds: people.map((one) => one.id),
  });
  return id;
}

/** No answer: the server may have done it. */
export const answerLost = (error: unknown) => !(error instanceof NativeApiError);
