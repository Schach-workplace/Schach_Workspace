// M7-T18.2: the messages of this person that are sent later: reading, changing, cancelling, hiding.
// The old lists use it too.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  scheduleConflictText,
  scheduledCancelPath,
  scheduledDismissPath,
  scheduledEditPath,
  scheduledListPath,
  scheduledStore,
  scheduleEditRequest,
  type ScheduledMessage,
} from "../../../../../shared/communication/scheduling";
import { client } from "../../../client";
import type { ScheduleTime } from "../logic/useSendMessage";

const companyPath = (company: string, path: string) => `/companies/${encodeURIComponent(company)}${path}`;
const REFRESH_MS = 30_000;

/** Reads the messages of every chat into the shared store. */
export async function loadSchedules(company: string, key: string): Promise<void> {
  const answer = await client.request<{ scheduledMessages: ScheduledMessage[] }>(
    companyPath(company, scheduledListPath()),
  );
  scheduledStore.set(key, answer.scheduledMessages ?? []);
}

/** The messages that are already read. It asks the server for nothing. */
export const useSchedules = (key: string) =>
  useSyncExternalStore(scheduledStore.subscribe, () => scheduledStore.get(key));

export function useScheduledMessages(company: string, userId: string, enabled: boolean) {
  const key = scheduledStore.key(company, userId);
  const rows = useSchedules(key);
  // Whether the first answer came, and what the last failed one said
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const reload = useCallback(() => loadSchedules(company, key), [company, key]);
  useEffect(() => {
    if (!enabled || !company || !userId) return;
    let live = true;
    const read = () =>
      reload().then(
        () => {
          if (!live) return;
          setReady(true);
          setError("");
        },
        (e: Error) => {
          if (live) setError(e.message);
        },
      );
    void read();
    const timer = setInterval(() => void read(), REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [enabled, company, userId, reload]);
  return { key, rows, reload, ready, error };
}

export type ScheduleResult = { ok: boolean; text: string };

/** What a person can do with one planned message. `reload` reads the list again after a lost race. */
export function scheduleActions(company: string, key: string, reload: () => Promise<void>) {
  /** Somebody was faster, or the time came first: says so and reads the list again. Null: another error. */
  async function lostRace(e: unknown): Promise<ScheduleResult | null> {
    const { status, code } = e as { status?: number; code?: string };
    if (status !== 409) return null;
    await reload().catch(() => {});
    return { ok: false, text: scheduleConflictText(code) };
  }
  return {
    async cancel(row: ScheduledMessage): Promise<ScheduleResult> {
      try {
        const answer = await client.request<{ scheduledMessage: ScheduledMessage }>(
          companyPath(company, scheduledCancelPath(row.id)),
          "POST",
          { expectedVersion: row.version },
        );
        scheduledStore.upsert(key, answer.scheduledMessage);
        return { ok: true, text: "Scheduled message cancelled." };
      } catch (e) {
        return (await lostRace(e)) ?? { ok: false, text: (e as Error).message };
      }
    },
    /** A failed message goes away. */
    async hide(row: ScheduledMessage): Promise<ScheduleResult> {
      try {
        await client.request(companyPath(company, scheduledDismissPath(row.id)), "POST", {});
        scheduledStore.remove(key, row.id);
        return { ok: true, text: "" };
      } catch (e) {
        return { ok: false, text: (e as Error).message };
      }
    },
    /** Throws what the form can show, for example no internet: the form stays open then. */
    async edit(row: ScheduledMessage, when: ScheduleTime, body?: string): Promise<ScheduleResult> {
      try {
        const answer = await client.request<{ scheduledMessage: ScheduledMessage }>(
          companyPath(company, scheduledEditPath(row.conversationId, row.id)),
          "PATCH",
          scheduleEditRequest(row, { body, ...when }),
        );
        scheduledStore.upsert(key, answer.scheduledMessage);
        return { ok: true, text: "Scheduled message updated." };
      } catch (e) {
        const lost = await lostRace(e);
        if (lost) return lost;
        throw e;
      }
    },
  };
}
