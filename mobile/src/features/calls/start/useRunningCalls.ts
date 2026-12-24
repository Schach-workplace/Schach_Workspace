// M8-T12.4: the ordinary calls that run in one chat, read again every 10 seconds while the chat is in front.
// A huddle or voice room is never in it: it has its own card.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { isSessionCall } from "../../../../../shared/communication/huddles";
import { client } from "../../../client";

export const RUNNING_CALLS_REFRESH_MS = 10_000;

export interface RunningCall {
  id: string;
  kind: string;
  state: string;
  mode?: string;
}

export function useRunningCalls({ company, conversationId, active, refresh }: {
  company: string;
  conversationId: string;
  active: boolean;
  /** Reads again when this changes: the own call began or ended. */
  refresh?: unknown;
}): RunningCall[] {
  const key = `${client.generation}|${company}|${conversationId}`;
  const [read, setRead] = useState<{ key: string; calls: RunningCall[] }>({ key: "", calls: [] });
  const sequence = useRef(0);
  const load = useEffectEvent(async () => {
    const mine = ++sequence.current;
    const { generation } = client;
    try {
      const { calls } = await client.request<{ calls?: RunningCall[] }>(`/companies/${company}/conversations/${conversationId}/calls`);
      if (mine === sequence.current && generation === client.generation) setRead({ key, calls: calls ?? [] });
    } catch {
      // The line of before stays; the next read comes soon
    }
  });
  useEffect(() => {
    if (!active || !company || !conversationId) return;
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) void load();
    });
    const timer = setInterval(() => void load(), RUNNING_CALLS_REFRESH_MS);
    return () => {
      waits = false;
      sequence.current += 1;
      clearInterval(timer);
    };
  }, [active, company, conversationId, refresh]);
  return read.key === key ? read.calls.filter((call) => call.state === "active" && !isSessionCall(call)) : [];
}
