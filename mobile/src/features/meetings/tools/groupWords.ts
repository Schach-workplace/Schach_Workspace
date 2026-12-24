// M9-T13.4: the words of small groups. The shared file (breakouts.ts) still says "breakout rooms", as the web does.
import { breakoutErrorText, breakoutNoticeText } from "../../../../../shared/communication/breakouts";
import { NativeApiError } from "../../../client";

const ERRORS: Record<string, string> = {
  breakouts_closed: "The small groups are closed.",
  breakout_stale: "The small groups changed in the meantime. Check them and try again.",
  version_conflict: "The small groups changed in the meantime. Check them and try again.",
  breakout_unsupported: "The app of this person cannot join a room. They stay in the main room.",
  breakout_guest_alone: "Put at least one person of the company in every room that has a guest.",
  breakout_not_assigned: "You are not in this room any more.",
  breakout_room_not_found: "This room does not exist any more.",
  breakout_announcement_limit: "You sent too many messages to the rooms.",
};

export function groupErrorText(e: unknown, fallback: string): string {
  if (e instanceof NativeApiError) return ERRORS[e.code] ?? breakoutErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}

const NOTICES: Record<string, string> = {
  breakout_opened: "The small groups are open.",
  breakout_announcement: "The host sent a message to all rooms.",
  breakout_closed: "The small groups are closed. You are back in the main room.",
};

export const groupNoticeText = (action: string) => NOTICES[action] ?? breakoutNoticeText(action);
