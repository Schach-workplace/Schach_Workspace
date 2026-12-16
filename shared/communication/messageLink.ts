// Connect 2.0 T021.03: links to a message. A link carries only IDs, never
// content; opening it goes through the normal scoped reads, so a person who
// cannot see the room (another tenant included) gets the same not_found as
// for an ID that never existed. The web client already opens
// `#connect?conversation=…&message=…`; the company is added so a link opened
// in another workspace is ignored instead of resolved there.

export interface MessageLinkTarget {
  companyId: string;
  conversationId: string;
  messageId: string;
}

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const ORIGIN = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?$/i;

function origin(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  return ORIGIN.test(trimmed) ? trimmed.toLowerCase() : "";
}

/** The link to a message, or "" when the origin or an ID is not valid. */
export function messageLink(server: string, target: MessageLinkTarget): string {
  const base = origin(server);
  if (!base || ![target.companyId, target.conversationId, target.messageId].every((id) => ID.test(id))) return "";
  return `${base}/#connect?company=${target.companyId}&conversation=${target.conversationId}&message=${target.messageId}`;
}

/**
 * The target of a message link for this server, or null. Only the exact
 * shape built above (company optional, for older mention links) is accepted.
 */
export function parseMessageLink(link: string, server: string): Partial<MessageLinkTarget> & { conversationId: string; messageId: string } | null {
  const base = origin(server);
  const prefix = `${base}/#connect?`;
  if (!base || link.slice(0, prefix.length).toLowerCase() !== prefix) return null;
  const values: Record<string, string> = {};
  for (const pair of link.slice(prefix.length).split("&")) {
    const [key, value, extra] = pair.split("=");
    if (extra !== undefined || !["company", "conversation", "message"].includes(key) || key in values) return null;
    if (!ID.test(value ?? "")) return null;
    values[key] = value;
  }
  if (!values.conversation || !values.message) return null;
  return {
    ...(values.company ? { companyId: values.company } : {}),
    conversationId: values.conversation,
    messageId: values.message,
  };
}
