// The words for guests and their links on the new pages (G-GUEST-D02). The words in shared/communication stay as they
// are, because the web app uses them.
import { guestTakenOut, type GuestLink, type GuestLinkState, type MeetingGuest } from "../../../../shared/communication/meetingGuests";

export const linkStateWords: Record<GuestLinkState, string> = {
  active: "Works",
  revoked: "Stopped",
  expired: "Ended",
  used_up: "Used up",
};

export function guestStateWords({ state, endReason }: Pick<MeetingGuest, "state" | "endReason">): string {
  if (state === "waiting") return "Waiting to join";
  if (state === "admitted") return "In the meeting";
  if (state === "left") return "Left";
  if (state === "ended") return "Access ended";
  if (endReason === "denied") return "Not let in";
  if (endReason === "link_revoked") return "Link stopped";
  return guestTakenOut({ endReason }) ? "Removed" : "Access ended";
}

export const usedWords = ({ useCount, maxUses }: Pick<GuestLink, "useCount" | "maxUses">) => `${useCount} of ${maxUses} used`;

/**
 * Who loses the meeting when a link stops. The server does not say who came with which link, so names stand here only
 * when all guests must have come with this one.
 */
export function stopWords(link: GuestLink, links: readonly GuestLink[], guests: readonly MeetingGuest[]): string {
  if (!link.useCount) return "Nobody used this link yet. Nobody new can use it after this.";
  const others = links.some((one) => one.id !== link.id && one.state !== "revoked" && one.useCount > 0);
  if (others)
    return `${link.useCount === 1 ? "1 person" : `${link.useCount} people`} used this link. Those who are in the meeting or wait to join will be put out.`;
  const names = (state: MeetingGuest["state"]) =>
    guests.filter((guest) => guest.state === state).map(({ displayName }) => displayName);
  const inside = names("admitted");
  const waiting = names("waiting");
  const lines = [
    inside.length
      ? `${inside.join(", ")} ${inside.length === 1 ? "is" : "are"} in the meeting with this link and will be put out.`
      : "",
    waiting.length ? `${waiting.join(", ")} ${waiting.length === 1 ? "waits" : "wait"} to join and cannot come in any more.` : "",
  ].filter(Boolean);
  return lines.join(" ") || "Nobody is in the meeting with this link. Nobody new can use it after this.";
}
