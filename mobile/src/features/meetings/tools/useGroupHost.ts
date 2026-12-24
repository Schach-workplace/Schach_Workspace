// M9-T13.1: what a host does with small groups: plan, open, move, write to all, close. Taken out of
// CallBreakouts.tsx. The server checks every step with the version it gave.
import { useState } from "react";
import * as Crypto from "expo-crypto";
import {
  breakoutPaths,
  parseBreakouts,
  planRequest,
  splitIntoRooms,
  type BreakoutPerson,
  type BreakoutView,
} from "../../../../../shared/communication/breakouts";
import { client } from "../../../client";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { groupErrorText } from "./groupWords";

type Rooms = ReturnType<typeof splitIntoRooms>;
type Named = Pick<BreakoutPerson, "kind" | "id">;

export const personKey = ({ kind, id }: Named) => `${kind}:${id}`;

export type GroupHostOptions = {
  company: string;
  view: BreakoutView;
  /** show of useCallBreakouts: the host can move too. */
  onView: (view: BreakoutView) => unknown;
};

export function useGroupHost({ company, view, onView }: GroupHostOptions) {
  const [draft, setDraft] = useState<Rooms | null>(null);
  const [count, setCount] = useState(view.rooms.length || 2);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [stayed, setStayed] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [messageKey, setMessageKey] = useState(() => Crypto.randomUUID());
  const messageSent = useUnsavedForm(!!message.trim());
  const base = `/companies/${company}${breakoutPaths.base(view.meetingId, view.occurrenceId)}`;
  const open = view.state === "open";
  const rooms: Rooms =
    (!open && draft) ||
    view.rooms.map((room) => ({
      ...room,
      people: view.people.filter((one) => one.roomId === room.id && (!open || one.inRoom)).map(({ kind, id }) => ({ kind, id })),
    }));

  async function post(action: string, body: unknown) {
    const raw = await client.request<unknown>(base + (action ? `/${action}` : ""), "POST", body);
    const next = parseBreakouts(raw);
    if (next) onView(next);
    return { next: next ?? view, stayed: (raw as { stayed?: Named[] } | null)?.stayed ?? [] };
  }
  /** True: the server did it. */
  async function run(key: string, work: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(key);
    setError("");
    try {
      await work();
      return true;
    } catch (e) {
      setError(groupErrorText(e, "The change was not saved. Try again."));
      const fresh = parseBreakouts(await client.request<unknown>(base).catch(() => null));
      if (fresh) onView(fresh);
      return false;
    } finally {
      setBusy("");
    }
  }
  const refuse = async (words: string) => {
    setError(words);
    return false;
  };

  return {
    open,
    rooms,
    /** The place of a person in `rooms`, -1 for the main room. */
    placeOf: (person: Named) => rooms.findIndex((room) => room.people.some((one) => personKey(one) === personKey(person))),
    count,
    setCount,
    split: () => {
      setError("");
      setDraft(splitIntoRooms(view.people, count, view.rooms));
    },
    /** place: an index of `rooms`, -1 for the main room. */
    put(person: BreakoutPerson, place: number) {
      if (open)
        return run("move", () =>
          post("move", { kind: person.kind, id: person.id, roomId: view.rooms[place]?.id ?? "", generation: person.generation }),
        );
      setDraft(
        rooms.map((room, index) => {
          const others = room.people.filter((one) => personKey(one) !== personKey(person));
          return { ...room, people: index === place ? [...others, { kind: person.kind, id: person.id }] : others };
        }),
      );
      return Promise.resolve(true);
    },
    openRooms() {
      if (!view.callId) return refuse("Start the meeting first. Then you can open the rooms.");
      return run("open", async () => {
        setStayed([]);
        let saved = view;
        if (draft) {
          saved = (await post("", planRequest(view, draft))).next;
          setDraft(null);
        }
        const answer = await post("open", { expectedVersion: saved.version });
        setStayed(
          answer.stayed.flatMap(({ id }) => {
            const person = view.people.find((one) => one.id === id);
            return person ? [person.name] : [];
          }),
        );
      });
    },
    /** The names of people who could not be moved when the rooms opened. */
    stayed: open ? stayed : [],
    message,
    setMessage: (words: string) => {
      setMessage(words);
      setMessageKey(Crypto.randomUUID());
    },
    sendMessage() {
      if (!message.trim()) return refuse("Write a message first.");
      return run("announce", async () => {
        await post("announce", { generation: view.generation, retryKey: messageKey, text: message.trim() });
        messageSent();
        setMessage("");
        setMessageKey(Crypto.randomUUID());
      });
    },
    closeRooms: (seconds: number) =>
      run("close", () => post("close", { generation: view.generation, ...(seconds ? { afterSeconds: seconds } : {}) })),
    keepOpen: () => run("close", () => post("close", { generation: view.generation, cancel: true })),
    busy,
    error,
    clearError: () => setError(""),
  };
}
