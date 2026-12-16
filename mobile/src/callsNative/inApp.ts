// T030: the in-app incoming-call modal (IncomingCall) yields to the OS call
// surface for a call it is ringing or answering, so a call is never offered
// twice on one phone. Answering on either goes through T028's reservation.
import { nativeCallMirror } from "../../../shared/communication/nativeCallMirror";

export function nativelyRinging(callId: string) {
  const call = nativeCallMirror.get(callId);
  return !!call && call.state !== "active";
}
