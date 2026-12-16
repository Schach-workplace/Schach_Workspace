// Connect 2.0 T021.01: explicit capability negotiation for message formats.
// The server's JSON decoder refuses unknown fields, so a client sends
// `format` only after the server advertised it; until then (or against an
// older server) it sends plain text exactly as before. The answers are kept
// per server, company and user, and cleared with the rest of the Connect
// scope (registered in scopeStores.ts).
import { MESSAGE_FORMATS, RICH_TEXT_FORMAT } from "./richText";

export interface MessageCapabilities {
  messageFormats: string[];
  /**
   * T024: where drafts and queued sends may live. "device" allows the sealed
   * device vault; "memory" (and an older server that sends nothing) keeps them
   * in process memory only.
   */
  offlineStorage?: "device" | "memory";
  /** T027: the server dispatches scheduled messages (absent on older servers). */
  scheduledSend?: boolean;
  /** T027: the server accepts forwards (absent on older servers). */
  forwarding?: boolean;
  /**
   * T056: the server's Connect 2.0 release cohort decision for this tenant
   * (absent on older servers). Information only: the server enforces the
   * gate, so a client never hides or shows a surface on this alone.
   */
  release?: { cohort: string; enabled: boolean; enforced: boolean };
}

/** Reads the release decision; anything malformed is treated as not sent. */
function parseRelease(raw: unknown): MessageCapabilities["release"] {
  const release = (raw as { release?: unknown } | null)?.release as
    | { cohort?: unknown; enabled?: unknown; enforced?: unknown }
    | null
    | undefined;
  if (!release || typeof release.cohort !== "string" || typeof release.enabled !== "boolean") return undefined;
  return { cohort: release.cohort, enabled: release.enabled, enforced: release.enforced === true };
}

export function capabilitiesPath(company: string): string {
  return `/companies/${encodeURIComponent(company)}/connect/v2/capabilities`;
}

/** Reads a capabilities answer; anything unreadable advertises nothing. */
export function parseMessageCapabilities(raw: unknown): MessageCapabilities {
  const formats = (raw as { messageFormats?: unknown } | null)?.messageFormats;
  const storage = (raw as { offlineStorage?: unknown } | null)?.offlineStorage;
  const release = parseRelease(raw);
  return {
    messageFormats: Array.isArray(formats)
      ? formats.filter((f): f is string => typeof f === "string" && MESSAGE_FORMATS.includes(f) && f !== "")
      : [],
    ...(storage === "device" || storage === "memory" ? { offlineStorage: storage } : {}),
    ...((raw as { scheduledSend?: unknown } | null)?.scheduledSend === true ? { scheduledSend: true } : {}),
    ...((raw as { forwarding?: unknown } | null)?.forwarding === true ? { forwarding: true } : {}),
    ...(release ? { release } : {}),
  };
}

/** The format a composer sends, or undefined to send legacy plain text. */
export function composerFormat(capabilities: MessageCapabilities | null | undefined): string | undefined {
  return capabilities?.messageFormats.includes(RICH_TEXT_FORMAT) ? RICH_TEXT_FORMAT : undefined;
}

const known = new Map<string, MessageCapabilities>();

export function capabilityKey(scope: { serverOrigin: string; companyId: string; userId: string }): string {
  return JSON.stringify([scope.serverOrigin, scope.companyId, scope.userId]);
}

export function rememberMessageCapabilities(key: string, capabilities: MessageCapabilities) {
  known.set(key, capabilities);
}

export function recallMessageCapabilities(key: string): MessageCapabilities | null {
  return known.get(key) ?? null;
}

export function clearMessageCapabilities() {
  known.clear();
}
