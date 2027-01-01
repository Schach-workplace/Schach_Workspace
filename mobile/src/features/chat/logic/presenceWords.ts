import type { PresenceEntry } from "../../../../../shared/communication/presence";
import { lastSeenWords } from "./chatTime";

/** What a person does now, or when they were last here. Everybody sees it. "" while it is not known. */
export function presenceWords(presence: PresenceEntry | undefined, now: Date): string {
  if (!presence) return "";
  if (presence.status === "online") return "Online";
  if (presence.status === "in_call") return "In a call";
  if (presence.status === "dnd" && !presence.lastSeenAt) return "Do not disturb";
  return lastSeenWords(presence.lastSeenAt, now);
}
