// M8-T07.1: from what was seen of a call to the card about its end.
import { client } from "../../../client";
import { callEnding, type CallEnding } from "../engine/callEnding";
import { readCallFacts } from "../engine/useCallFacts";
import { callClock } from "../parts/callTime";
import type { CallTrace } from "./OneCall";

/** The card waits this long for the reason of the server. */
export const REASON_WAIT_MS = 3000;

/** null: no card. The person cancelled before anybody talked, and knows that. */
export function traceEnding(trace: CallTrace, now: number): { ending: CallEnding; talked: string } | null {
  const { facts, moved, failed, gone, dropped, reconnecting } = trace;
  const answeredAt = facts?.answeredAt ?? null;
  // Nothing from outside ended it: it was hung up on this phone, for example in its own call screen
  const here = !moved && !failed && !gone && !dropped && !reconnecting && facts?.live !== false;
  const byMe = trace.byMe || here;
  if (byMe && answeredAt === null) return null;
  const ending: CallEnding = failed && !trace.byMe
    ? "could_not_connect"
    : callEnding({
        byMe,
        startedByMe: trace.startedByMe,
        phase: facts?.phase,
        endReason: facts?.endReason || undefined,
        disconnect: trace.disconnect,
        reconnect: moved ? "handed_off" : gone ? "denied" : reconnecting ? "expired" : null,
      });
  return { ending, talked: answeredAt === null || trace.heard === false ? "" : callClock(now - answeredAt) };
}

/** Asks the server once more why a call ended, when nobody has said it yet. */
export async function completeTrace(trace: CallTrace, company: string, callId: string): Promise<CallTrace> {
  if (trace.byMe || trace.moved || trace.gone || trace.failed || trace.facts?.live === false) return trace;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<CallTrace>((resolve) => {
    timer = setTimeout(() => resolve(trace), REASON_WAIT_MS);
  });
  const asked = client
    .requestCall<Parameters<typeof readCallFacts>[0]>(`/companies/${company}/calls/${callId}`)
    .then((answer): CallTrace => {
      const facts = readCallFacts(answer);
      return { ...trace, facts: { ...facts, answeredAt: facts.answeredAt ?? trace.facts?.answeredAt ?? null } };
    })
    .catch((error: unknown): CallTrace => {
      const status = (error as { status?: unknown } | null)?.status;
      return status === 403 || status === 404 ? { ...trace, gone: true } : trace;
    });
  const result = await Promise.race([asked, late]);
  clearTimeout(timer);
  return result;
}
