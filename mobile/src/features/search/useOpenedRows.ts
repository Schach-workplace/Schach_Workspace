// M3-T04.2: the names for "Opened recently". The phone keeps only kind and ID, so every name is read
// fresh. A record without a fresh name does not show.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { conversationDisplayName } from "../../../../shared/communication/identity";
import { meetingPaths, occurrenceStatus, parseMeeting, wallTimeIn } from "../../../../shared/communication/meetings";
import { deviceTimeZone } from "../../../../shared/communication/scheduling";
import { client } from "../../client";
import { isRefused } from "../shell/accessRule";
import type { Conversation } from "../shell/workspaceTypes";
import { openedRecently, type OpenedKind, type OpenedRecord } from "./openedRecently";
import type { SearchData } from "./useSearchData";

export interface OpenedRow extends OpenedRecord {
  title: string;
  /** "Task, SCH-1001" */
  second: string;
  /** The day of a meeting that a tap opens. */
  occurrence?: string;
}
type Fresh = Pick<OpenedRow, "title" | "second" | "occurrence">;

export function chatWords(kind: string, people?: number): string {
  if (kind === "dm") return "Chat";
  const word = kind === "channel" ? "Channel" : "Group chat";
  return people ? `${word}, ${people} ${people === 1 ? "person" : "people"}` : word;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** "today 4:30 pm", "Sat 26 Dec 11:00 am", in the time of the phone. */
export function meetingWhen(startAt: string, zone: string, now: number): string {
  const start = Date.parse(startAt);
  if (!Number.isFinite(start)) return "";
  const [day, clock] = wallTimeIn(start, zone).split("T");
  // Days are compared as dates, so that a change of the clock moves nothing
  const days = Math.round((Date.parse(day) - Date.parse(wallTimeIn(now, zone).slice(0, 10))) / DAY_MS);
  const near: Record<string, string> = { "-1": "yesterday", "0": "today", "1": "tomorrow" };
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short" });
  const [hour, minute] = clock.split(":").map(Number);
  const time = `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
  return `${near[days] ?? date.format(start).replace(",", "")} ${time}`;
}

async function readChat(company: string, id: string, people: SearchData["people"]): Promise<Fresh | null> {
  const { conversation, members } = await client.request<{ conversation: Conversation; members?: unknown[] }>(
    `/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(id)}`,
  );
  return {
    title: conversationDisplayName(conversation, people),
    second: chatWords(conversation.kind, members?.length),
  };
}

async function readMeeting(company: string, id: string): Promise<Fresh | null> {
  const zone = deviceTimeZone();
  const meeting = parseMeeting(
    await client.request<unknown>(`${meetingPaths.one(company, id)}?${new URLSearchParams({ timeZone: zone })}`),
  );
  if (!meeting) return null;
  const now = Date.now();
  const days = [...meeting.occurrences].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  // A meeting that repeats opens on its next day, one that is over on its last
  const day =
    days.find((one) => occurrenceStatus({ ...one, meetingState: meeting.state }, now) === "scheduled") ?? days.at(-1);
  if (!day) return null;
  return {
    title: meeting.title,
    second: ["Meeting", meetingWhen(day.startAt, zone, now)].filter(Boolean).join(", "),
    occurrence: day.id,
  };
}

const nameOf = ({ kind, id }: OpenedRecord) => kind + ":" + id;

/** The rows of "Opened recently", the newest first. */
export function useOpenedRows(company: string, policyEpoch: number, data: SearchData): readonly OpenedRow[] {
  const { scope, live, tasks, projects, people, chats } = data;
  const view = useSyncExternalStore(openedRecently.subscribe, openedRecently.read);
  useEffect(() => {
    void openedRecently.attach(scope);
  }, [scope]);
  const records = scope && view.scope === scope ? view.records : [];

  const chatOf = (id: string) => chats.find((chat) => chat.id === id);
  // The name of a chat between two people is in the list of chats; the others also show how many people
  const wanted = JSON.stringify(
    records
      .filter(({ kind, id }) => live && (kind === "meeting" || (kind === "chat" && chatOf(id)?.kind !== "dm")))
      .map(({ kind, id }) => [kind, id]),
  );
  const key = JSON.stringify([scope, policyEpoch]);
  const [fresh, setFresh] = useState<{ key: string; rows: Readonly<Record<string, Fresh>> }>({ key: "", rows: {} });

  // Every reading of the company brings a new list. That is no reason to read the names again
  const names = useRef(people);
  useLayoutEffect(() => {
    names.current = people;
  });
  useFocusEffect(
    useCallback(() => {
      let current = true;
      for (const [kind, id] of JSON.parse(wanted) as [OpenedKind, string][]) {
        void (kind === "chat" ? readChat(company, id, names.current) : readMeeting(company, id)).then(
          (row) => {
            if (current && row)
              setFresh((old) => ({ key, rows: { ...(old.key === key ? old.rows : {}), [nameOf({ kind, id })]: row } }));
          },
          (error: unknown) => {
            if (current && isRefused(error)) void openedRecently.drop(scope, { kind, id });
          },
        );
      }
      return () => {
        current = false;
        // Meanwhile the access can end, so the names are read again at the next visit
        setFresh({ key: "", rows: {} });
      };
    }, [wanted, key, company, scope]),
  );

  const known = fresh.key === key ? fresh.rows : {};
  return records.flatMap((record): OpenedRow[] => {
    const { kind, id } = record;
    switch (kind) {
      case "task": {
        const task = tasks.find((one) => one.id === id);
        return task ? [{ ...record, title: task.title, second: ["Task", task.code].filter(Boolean).join(", ") }] : [];
      }
      case "project": {
        const project = projects.find((one) => one.id === id);
        return project ? [{ ...record, title: project.name, second: "Project" }] : [];
      }
      case "person": {
        const person = people.find((one) => one.id === id && one.active !== false);
        return person
          ? [{ ...record, title: person.name, second: ["Person", person.title].filter(Boolean).join(", ") }]
          : [];
      }
      case "chat": {
        const chat = chatOf(id);
        const row = known[nameOf(record)] ?? (chat && { title: chat.name, second: chatWords(chat.kind) });
        return row ? [{ ...record, ...row }] : [];
      }
      case "meeting": {
        const row = live ? known[nameOf(record)] : undefined;
        return row ? [{ ...record, ...row }] : [];
      }
    }
  });
}
