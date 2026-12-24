// M8-T01.3: what this phone tells the server about its place in a call, and the words for a call that went away.
import { CALL_GONE_CODES, callReporterForConnection } from "../../../../../shared/communication/callLifecycle";
import { CALL_DISCONNECT_REASON } from "../../../../../shared/communication/callReconnect";
import { client } from "../../../client";
import type { CallConnection } from "../../shell/workspaceTypes";

/** The server says that this device has no place in the call any more. */
export const isCallGone = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && CALL_GONE_CODES.includes(code);
};

/** The participant reporter for this device's answer reservation (T028). */
export function callReporterFor(company: string, connection: CallConnection | null) {
  if (!company) return undefined;
  return callReporterForConnection(
    connection,
    (callId, body) => client.request(`/companies/${company}/calls/${callId}/participant`, "POST", body),
    isCallGone,
  );
}

/** Why the call went away by itself (LiveKit DisconnectReason). */
export function disconnectText(name: string, reason: unknown) {
  // The call is over for everyone.
  if (reason === CALL_DISCONNECT_REASON.ROOM_DELETED || reason === CALL_DISCONNECT_REASON.ROOM_CLOSED)
    return `The call in ${name} has ended.`;
  if (reason === CALL_DISCONNECT_REASON.PARTICIPANT_REMOVED) return `You were removed from the call in ${name}.`;
  return `You were disconnected from the call in ${name}. You can join again in its chat.`;
}
