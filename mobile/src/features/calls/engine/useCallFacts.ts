// M8-T03.1: what the server knows about a call: does it still ring, since when do people talk, who is in
// it and why it ended.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { callPhase, isTerminalCallPhase, type CallPhase } from "../../../../../shared/communication/callLifecycle";
import { isCallEventKind } from "../../../../../shared/communication/events";
import { client } from "../../../client";
import { acquireRealtime } from "../../../realtime";

/** How often a ringing call is read again. Live signals are the fast way. */
export const RINGING_REFRESH_MS = 5000;

interface CallAnswer {
  call: {
    kind?: string;
    state: string;
    phase?: string;
    endReason?: string;
    createdAt?: string;
    createdBy?: string;
    answeredAt?: string | null;
  };
  participants?: { userId: string; state: string }[] | null;
  /** Only while an ordinary call is live, and only from newer servers. */
  invited?: { userId: string; state: string }[] | null;
  /** The rest comes from newer servers only. */
  can?: { video?: boolean; present?: boolean; askUnmute?: boolean } | null;
  publish?: { sources?: string[] | null } | null;
  presenterId?: string;
  unmuteRequest?: { userId: string; at: string } | null;
}

export interface CallFacts {
  phase: CallPhase;
  /** The call goes on (it may still ring). */
  live: boolean;
  /** The word in the place of the time: ringing, then connecting. "" when the time runs or the call is over. */
  word: "ringing" | "connecting" | "";
  /** When people began to talk: the answer, never the start of the ringing. null: not known, show no time. */
  answeredAt: number | null;
  createdAt: number | null;
  createdBy: string;
  /** It is a video call now. A voice call can become one. */
  video?: boolean;
  /** What this person may send now. undefined: the server did not say. */
  sources?: string[];
  endReason: string;
  participants: { userId: string; state: string }[];
  /** The people who were called and have no row yet. undefined: the server did not say. */
  invited?: { userId: string; state: string }[];
  /** What this person may ask the server for. undefined: the server has no such functions, hide the buttons. */
  can?: { video: boolean; present: boolean; askUnmute: boolean };
  /** Who presents. "": nobody. undefined: the server did not say. */
  presenterId?: string;
  /** Somebody asks this person to turn on the microphone. */
  unmuteRequest?: { userId: string; at: string };
}

const time = (value: string | null | undefined) => {
  const at = value ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? at : null;
};

export function readCallFacts({ call, participants, invited, can, publish, presenterId, unmuteRequest }: CallAnswer): CallFacts {
  const phase = callPhase(call);
  const live = !isTerminalCallPhase(phase);
  const answeredAt = time(call.answeredAt);
  const talking = (phase === "active" || phase === "reconnecting") && answeredAt !== null;
  return {
    phase,
    live,
    word: phase === "ringing" ? "ringing" : live && !talking ? "connecting" : "",
    answeredAt,
    createdAt: time(call.createdAt),
    createdBy: call.createdBy ?? "",
    video: call.kind === "video",
    sources: publish?.sources ?? undefined,
    endReason: call.endReason ?? "",
    participants: participants ?? [],
    invited: invited ?? undefined,
    can: can ? { video: !!can.video, present: !!can.present, askUnmute: !!can.askUnmute } : undefined,
    presenterId,
    unmuteRequest: unmuteRequest ?? undefined,
  };
}

interface Read {
  key: string;
  facts: CallFacts | null;
  gone: boolean;
}

/**
 * `facts` is null until the first answer. `gone`: this person may not see the
 * call any more. The last facts stay when a read fails.
 */
export function useCallFacts({ company, callId, conversationId = "", active = true }: {
  company: string;
  callId: string;
  /** Live signals of other chats are not read. "" reads on every call signal. */
  conversationId?: string;
  active?: boolean;
}) {
  const key = `${company}|${callId}`;
  const [read, setRead] = useState<Read>({ key: "", facts: null, gone: false });
  const { facts, gone } = read.key === key ? read : { facts: null, gone: false };
  const sequence = useRef(0);
  const enabled = active && !!company && !!callId && !gone && facts?.live !== false;

  async function load(): Promise<Pick<Read, "facts" | "gone"> | null> {
    const mine = ++sequence.current;
    const { token } = client;
    const current = () => mine === sequence.current && token === client.token;
    try {
      // A call request: a 403 or 404 is about this call, not about the company.
      const answer = await client.requestCall<CallAnswer>(`/companies/${company}/calls/${callId}`);
      return current() ? { facts: readCallFacts(answer), gone: false } : null;
    } catch (e) {
      const status = (e as { status?: unknown } | null)?.status;
      return current() && (status === 403 || status === 404) ? { facts: null, gone: true } : null;
    }
  }
  const refresh = useEffectEvent(() => {
    void load().then((next) => {
      if (next) setRead((old) => ({ key, gone: next.gone, facts: next.facts ?? (old.key === key ? old.facts : null) }));
    });
  });

  useEffect(() => {
    if (!enabled) return;
    refresh();
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onHint((hint) => {
      const ours = !conversationId || !hint.conversationId || hint.conversationId === conversationId;
      if (hint.kind === "refetch_required" || (ours && isCallEventKind(hint.eventKind))) refresh();
    });
    return () => {
      sequence.current += 1;
      stop?.();
      lease?.release();
    };
  }, [enabled, company, callId, conversationId]);

  const waiting = enabled && (!facts || facts.phase === "ringing");
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => refresh(), RINGING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [waiting, company, callId]);

  return { facts, gone };
}
