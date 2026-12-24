// M8-T14.1: the recordings of a chat, of one meeting date or of the whole company: reading, more pages, deleting.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { CallRecordingView } from "../../../../../shared/communication/callRecording";
import { deleteRecording, listRecordingPage } from "../../../callRecordingClient";
import { client } from "../../../client";
import { accessEnded, problemOf, useCallHints, type Problem } from "./access";

export interface RecordingsOf {
  company: string;
  /** null: every recording of the company, for its admins. */
  conversationId: string | null;
  occurrenceId?: string;
}

interface Read {
  rows: CallRecordingView[];
  nextCursor: string;
  loading: boolean;
  /** The last read did not work. The rows from before stay. */
  problem: Problem | null;
  retryCursor: string;
  /** This person may not see them, or the access has ended. */
  unavailable: boolean;
}
const START: Read = { rows: [], nextCursor: "", loading: true, problem: null, retryCursor: "", unavailable: false };

/** One mount for one list: give the component a key when the chat, the company or the person changes. */
export function useRecordings({ company, conversationId, occurrenceId }: RecordingsOf) {
  const [read, setRead] = useState(START);
  const sequence = useRef(0);

  async function load(cursor = ""): Promise<void> {
    if (!company || conversationId === "") return;
    const mine = ++sequence.current;
    const { generation } = client;
    const current = () => mine === sequence.current && generation === client.generation;
    try {
      const page = await listRecordingPage(company, conversationId, cursor, occurrenceId);
      if (!current()) return;
      setRead(({ rows }) => ({
        ...START,
        loading: false,
        rows: cursor
          ? [...rows, ...page.recordings.filter(({ id }) => !rows.some((row) => row.id === id))]
          : page.recordings,
        nextCursor: page.nextCursor,
      }));
    } catch (error) {
      if (!current()) return;
      if (accessEnded(error)) setRead({ ...START, loading: false, unavailable: true });
      else setRead((old) => ({ ...old, loading: false, problem: problemOf(error), retryCursor: cursor }));
    }
  }
  const refresh = useEffectEvent(() => void load());
  useEffect(() => {
    refresh();
    return () => {
      sequence.current += 1;
    };
  }, []);
  useCallHints(company, conversationId, () => void load());

  const again = (cursor: string) => {
    if (read.loading) return;
    setRead((old) => ({ ...old, loading: true, problem: null }));
    void load(cursor);
  };
  return {
    ...read,
    more: read.nextCursor ? () => again(read.nextCursor) : undefined,
    retry: () => again(read.retryCursor),
    /** "gone": somebody else deleted it before. Anything else: why it did not work. The list is read again. */
    async remove(id: string): Promise<"done" | "gone" | Problem> {
      let result: "done" | "gone" | Problem = "done";
      try {
        await deleteRecording(company, id);
      } catch (error) {
        result = accessEnded(error) ? "gone" : problemOf(error);
      }
      await load();
      return result;
    },
  };
}
