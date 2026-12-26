// M8-T12.3: one plain sentence for every reason why a call does not start or cannot be joined. The words of the
// server and its codes never reach the screen. No LiveKit here: the page of a chat loads this file.
import type { AppMessage } from "../../shell/messages";

export const CALL_OFFLINE = "You are offline. Turn on data or Wi-Fi.";
const LATER = "Try again in a moment.";
const UPDATE = "Update Workplace to make calls.";
const JOIN_AGAIN = "The connection to the call was lost. Join again.";
const NOT_WITHOUT_CONSENT = "You did not join. This call is recorded and needs your consent.";

const BY_CODE: Record<string, string> = {
  network: CALL_OFFLINE,
  timeout: `The answer took too long. ${LATER}`,
  calls_unconfigured: "Calls are not set up in your company. Ask your admin.",
  call_busy: `Many people join this call now. ${LATER}`,
  stage_busy: `Many people join this stage now. ${LATER}`,
  user_busy: "This person is in another call. Call again later.",
  room_call_busy: "Another call runs in this chat. Join that call.",
  answered_elsewhere: "You are in this call on another device.",
  joined_in_another_tab: "You are in this call on another device.",
  handoff_unavailable: "You are not in this call on another device any more. Join it here.",
  handed_off: "This call moved to another of your devices.",
  call_ended: "This call has ended.",
  call_expired: "This call stopped ringing.",
  call_not_answered: "Nobody has answered this call yet.",
  not_in_call: "You are not in this call any more.",
  person_not_in_call: "This person is not in the call any more.",
  stale_reservation: JOIN_AGAIN,
  call_token_outdated: JOIN_AGAIN,
  call_seat_lapsed: JOIN_AGAIN,
  reconnect_expired: JOIN_AGAIN,
  renewal_limit: "The connection was lost too often. Wait a few minutes, then join again.",
  handoff_limit: "This call changed the device too often. Wait a few minutes, then try again.",
  voice_room_closed: "This voice room is closed.",
  voice_room_archived: "This voice room is archived. Restore it first.",
  voice_room_exists: "This chat has a voice room already.",
  stage_not_started: "The stage has not started. A moderator starts it.",
  stage_full: "This stage is full. You can join when someone leaves.",
  stage_client_unsupported: "Update Workplace to join this stage.",
  recording_consent_required: NOT_WITHOUT_CONSENT,
  recording_consent_dismissed: NOT_WITHOUT_CONSENT,
  recording_declined: NOT_WITHOUT_CONSENT,
  recording_no_guests: "Guests cannot join while this call is recorded.",
  account_changed: "Your account changed, so the call did not start.",
  cancelled: "The call was cancelled.",
  forbidden: "You cannot call in this chat.",
  not_found: "This call is not there any more.",
  rate_limited: "You called very often. Wait a minute, then try again.",
};

// What the phone itself says has no code
const BY_WORDS: readonly [RegExp, string][] = [
  [/offline|network request failed/i, CALL_OFFLINE],
  [/no microphone/i, "This phone finds no microphone. Connect one, then try again."],
  [/microphone.*(in use|could not start)/i, "Another app uses the microphone. Close it, then try again."],
  [/microphone/i, "Workplace may not use the microphone. Allow it in the phone settings."],
  [/camera/i, "Workplace may not use the camera. Allow it in the phone settings."],
  [/build|runtime/i, UPDATE],
  [/account changed|session changed/i, BY_CODE.account_changed],
  [/conversation changed/i, "You opened another chat, so the call did not start."],
];

// A second try gives the same answer
const FINAL = new Set([
  "calls_unconfigured", "forbidden", "call_ended", "call_expired", "not_found", "voice_room_closed", "voice_room_archived",
  "voice_room_exists", "stage_not_started", "stage_client_unsupported", "recording_no_guests", "account_changed", "cancelled",
]);

const BY_STATUS: Record<number, string> = { 0: "network", 403: "forbidden", 404: "not_found", 410: "call_ended", 429: "rate_limited" };

const read = (error: unknown) => {
  const { code, status, message } = (error ?? {}) as { code?: unknown; status?: unknown; message?: unknown };
  return {
    code: typeof code === "string" ? code : "",
    status: typeof status === "number" ? status : undefined,
    words: typeof message === "string" ? message : typeof error === "string" ? error : "",
  };
};

/** The known reason, or "" when the answer has none. */
function reason(error: unknown): string {
  const { code, status } = read(error);
  if (code === "call_full" || code in BY_CODE) return code;
  return status === undefined ? "" : (BY_STATUS[status] ?? "");
}

export function callErrorText(error: unknown): string {
  const { words, status } = read(error);
  const known = reason(error);
  if (known === "call_full") {
    // The only thing worth taking from the words of the server is the number
    const people = /\((\d+) people\)/.exec(words)?.[1];
    return `This call is full${people ? ` with ${people} people` : ""}. You can join when someone leaves.`;
  }
  if (known) return BY_CODE[known];
  const local = status === undefined ? BY_WORDS.find(([pattern]) => pattern.test(words)) : undefined;
  return local?.[1] ?? `Something went wrong. ${LATER}`;
}

/** The red card. It stays until the person taps Not now or Try again. */
export function callFailedMessage(title: string, error: unknown, again?: () => void): AppMessage {
  return {
    kind: "failed",
    about: "call",
    title,
    detail: callErrorText(error),
    ...(again && !FINAL.has(reason(error)) ? { action: { label: "Try again", onPress: again } } : {}),
  };
}
