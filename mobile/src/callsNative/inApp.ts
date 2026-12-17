// T030: the in-app incoming-call modal (IncomingCall) yields to the OS call
// surface only for a call the OS surface is known to show: confirmed ringing
// (the native side accepted to show it, so notifications are allowed) or
// being answered there. A provisional ring (not yet confirmed, possibly not
// visible) or a ring the OS refused never hides the in-app modal, so a call
// is never lost in the foreground. Answering on either goes through T028's
// reservation.
import { nativeCallMirror } from "../../../shared/communication/nativeCallMirror";

export function nativelyRinging(callId: string) {
  const call = nativeCallMirror.get(callId);
  return call?.state === "ringing" || call?.state === "answering";
}
