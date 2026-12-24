// M7-T18.3: the polls, questions, events and decisions of the open chat: reading, answering, changing.
// The old page (Structured) uses it too. Nothing is shown from before a change of the rights.
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { client } from "../../../client";
import { isRefused, notAvailableText } from "../../shell/accessRule";

export interface ChatRequest {
  anchorMessageId: string; // the message it belongs to
  id: string;
  title: string;
  body: string;
  revision: number;
  kind: string; // ack, poll, event, decision
  options: string[];
  state: string; // open, confirmed, rejected …
  createdBy: string;
  dueAt: string;
  reviewerId?: string;
  createdAt?: string;
}
export interface ChatAnswer {
  recordId: string;
  revision: number;
  userId: string;
  response: string; // "" while the person has not answered
}

/** What the page that shows the requests knows of the person and the chat. */
export type RequestsPlace = {
  company: string;
  conversation: string;
  userId: string | undefined;
  foreground: boolean;
  basis: string; // changes with every change of the rights
};

type Options = {
  place: RequestsPlace;
  recordId?: string; // only this one, from a link
  source?: { id: string; revision: number } | null; // of a new request
  onRefused?: () => void; // the person may not see them any more
};

export const requestsPath = (company: string, conversation: string) =>
  `/companies/${company}/conversations/${conversation}/records`;

export function useChatRequests({ place, recordId = "", source, onRefused }: Options) {
  const { foreground } = place;
  const root = requestsPath(place.company, place.conversation);
  const [records, setRecords] = useState<ChatRequest[]>([]);
  const [answers, setAnswers] = useState<ChatAnswer[]>([]);
  const [error, setError] = useState("");
  const scope = [
    root, recordId, place.basis, foreground, place.userId, client.generation, source?.id, source?.revision,
  ].join(":");
  const current = useRef(scope);
  const request = useRef(0);
  useLayoutEffect(() => {
    current.current = scope;
    request.current++;
    return () => {
      current.current = "";
    };
  }, [scope]);
  const [confirmed, setConfirmed] = useState("");

  function clear() {
    setRecords([]);
    setAnswers([]);
  }
  async function refresh() {
    if (!foreground || current.current !== scope) return;
    const attempt = ++request.current;
    const generation = client.generation;
    const valid = () =>
      current.current === scope && attempt === request.current && generation === client.generation;
    setError("");
    try {
      const answer = recordId
        ? await client
            .request<{ record: ChatRequest; responses: ChatAnswer[] }>(root + "/" + recordId)
            .then(({ record, responses }) => ({ records: [record], responses }))
        : await client.request<{ records: ChatRequest[]; responses: ChatAnswer[] }>(root);
      if (!valid()) return;
      setRecords(answer.records);
      setAnswers(answer.responses);
      setConfirmed(scope);
      setError("");
    } catch (e) {
      if (!valid()) return;
      // Whatever was read before is not shown after a failure
      setConfirmed("");
      if (!isRefused(e)) throw e;
      clear();
      onRefused?.();
      throw new Error(notAvailableText);
    }
  }
  /** Reads again. A failure shows its words and nothing old. */
  const reload = () =>
    refresh().catch((e: Error) => {
      if (current.current !== scope) return;
      clear();
      setConfirmed("");
      setError(e.message);
    });
  const load = useEffectEvent(() => void reload());
  useEffect(() => {
    void Promise.resolve().then(() => load());
  }, [scope]);

  /** True when the server took it. */
  async function change(path: string, method: string, body: unknown): Promise<boolean> {
    let sent = false;
    try {
      await client.request(path, method, body);
      sent = true;
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
    return sent;
  }

  const ready = foreground && confirmed === scope;
  return {
    root,
    /** Only what was read with the rights of now. */
    records: ready ? records : [],
    answers: ready ? answers : [],
    ready,
    error,
    setError,
    reload,
    /** Whether an answer still belongs to what is on the screen. */
    stillHere: () => {
      const generation = client.generation;
      return () => current.current === scope && generation === client.generation;
    },
    respond: (item: ChatRequest, response: string) =>
      change(`${root}/${item.id}/respond`, "POST", { expectedRevision: item.revision, response }),
    /** Makes a new version: everybody is asked again. */
    revise: (item: ChatRequest, next: { title?: string; body: string; reason: string }) =>
      change(`${root}/${item.id}`, "PATCH", {
        expectedRevision: item.revision,
        title: next.title ?? item.title,
        body: next.body,
        options: item.options,
        dueAt: item.dueAt,
        reason: next.reason,
      }),
  };
}
