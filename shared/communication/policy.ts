// Connect 2.0 T051: admin policy, retention and audit exports, shared by the
// web and mobile clients. The server decides every right and every count;
// these helpers read its answers, build requests and choose the words.

export type RetentionSource = "room" | "company" | "deployment";

export interface RetentionRule {
  days: number;
  source: RetentionSource;
}

/** What applies to a room (or to the company) now. */
export interface EffectiveRetention {
  messages: RetentionRule;
  files: RetentionRule;
  recordings: RetentionRule;
}

export type RetentionClass = keyof EffectiveRetention;

export interface RetentionValues {
  messageRetentionDays: number | null;
  fileRetentionDays: number | null;
  recordingRetentionDays: number | null;
}

export const RETENTION_FIELDS: readonly {
  field: keyof RetentionValues;
  kind: RetentionClass;
  label: string;
}[] = [
  { field: "messageRetentionDays", kind: "messages", label: "Messages" },
  { field: "fileRetentionDays", kind: "files", label: "Files" },
  { field: "recordingRetentionDays", kind: "recordings", label: "Recordings" },
];

/** GET /conversations/{id}/retention */
export interface RoomRetention {
  conversationId: string;
  retention: EffectiveRetention;
  companyDefault: EffectiveRetention;
  overrides: RetentionValues;
  version: number;
  onHold: boolean;
  canEdit: boolean;
  limits: Record<RetentionClass, number>;
}

export type EditorRole = "admin" | "ceo" | "founder";
export type PolicyArea = "retention" | "guests" | "holds" | "exports";

export interface RetentionImpact {
  kind: string;
  label: string;
  count: number;
  oldest?: string;
}

/** The answer of every preview. */
export interface RetentionEffect {
  impact: RetentionImpact[];
  total: number;
  requiresConfirmation: boolean;
  confirmation: string;
  version?: number;
}

export interface RetentionHold {
  id: string;
  scope: "company" | "room";
  kind: string;
  label: string;
  reason: string;
  placedBy: string;
  placedAt: string;
  conversationId?: string;
  title?: string;
  itemId?: string;
  /** A hold on a private room the reader is not in. */
  hidden?: boolean;
}

/** GET /connect/v2/policy (company leadership). */
export interface ConnectPolicy {
  version: number;
  role: string;
  retention: EffectiveRetention;
  overrides: RetentionValues;
  defaults: Record<RetentionClass, number>;
  limits: Record<RetentionClass, number>;
  guests: { allowed: boolean; linkMaxMinutes: number | null; linkMaxUses: number | null };
  editors: Record<PolicyArea, EditorRole>;
  can: Record<PolicyArea, boolean>;
  kinds: { kind: string; label: string; class: RetentionClass }[];
  rooms: { conversationId: string; title: string; retention: EffectiveRetention }[];
  hiddenRooms: number;
  moreRooms: boolean;
  holds: RetentionHold[];
  removedLast30Days: RetentionImpact[];
  lastSweepAt: string | null;
}

export type AuditExportState = "pending" | "approved" | "rejected" | "cancelled" | "expired";

export interface AuditExport {
  id: string;
  state: AuditExportState;
  purpose: string;
  from: string;
  to: string;
  actionPrefix: string;
  requestedBy: string;
  requestedAt: string;
  decideBy: string;
  decidedBy: string;
  decidedAt: string | null;
  expiresAt: string | null;
  downloads: number;
  maxDownloads: number;
  canDecide: boolean;
  canCancel: boolean;
  canDownload: boolean;
}

export const policyPath = "/connect/v2/policy";
export const auditExportsPath = policyPath + "/audit-exports";
export const roomRetentionPath = (conversationId: string) =>
  `/conversations/${encodeURIComponent(conversationId)}/retention`;

export function daysText(days: number): string {
  return days === 1 ? "1 day" : `${days.toLocaleString("en")} days`;
}

/** "30 days, set for this channel". */
export function ruleText(rule: RetentionRule): string {
  const from = {
    room: "set for this conversation",
    company: "company policy",
    deployment: "workspace default",
  }[rule.source];
  return from ? `${daysText(rule.days)}, ${from}` : daysText(rule.days);
}

/** What a member reads in a room's details. */
export function retentionNotice(view: RoomRetention): string {
  const { messages, files, recordings } = view.retention;
  // A file never outlives the message it was shared in.
  const fileDays = Math.min(files.days, messages.days);
  const text =
    `Messages here are deleted after ${daysText(messages.days)}, ` +
    `files after ${daysText(fileDays)} and recordings after ${daysText(recordings.days)}.`;
  return view.onHold
    ? text + " Automatic deletion is paused for some content by an administrator."
    : text;
}

/**
 * Reads a days field: empty means "use the default" (null). Anything that is
 * not a whole number in range is an error, never a silent default.
 */
export function parseDays(text: string, limit: number): { value: number | null; error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { value: null, error: "" };
  const value = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || value < 1 || value > limit)
    return { value: null, error: `Enter a whole number of days from 1 to ${limit}, or leave it empty.` };
  return { value, error: "" };
}

/** Only the fields that differ, so a change never touches another setting. */
export function changedRetention(
  before: RetentionValues,
  after: RetentionValues,
): Partial<RetentionValues> {
  const out: Partial<RetentionValues> = {};
  for (const { field } of RETENTION_FIELDS)
    if (before[field] !== after[field]) out[field] = after[field];
  return out;
}

/** The words of the confirmation before content is deleted. */
export function effectText(effect: RetentionEffect): string {
  const lines = effect.impact.filter((line) => line.count > 0);
  if (!lines.length)
    return "Nothing is old enough to be deleted now. From now on, content is deleted as it reaches the new age.";
  const parts = lines.map(
    (line) =>
      `${line.count.toLocaleString("en")} ${line.label.toLowerCase()}` +
      (line.oldest ? ` (oldest ${line.oldest})` : ""),
  );
  return `This permanently deletes ${parts.join(", ")}. It starts within minutes and cannot be undone. Tasks, expenses and requests already created from this content stay.`;
}

const editorOrder: EditorRole[] = ["admin", "ceo", "founder"];

/**
 * The roles this person may choose for a policy: never above their own, and
 * none when the policy is already above them (the server refuses both).
 */
export function editorChoices(role: string, current: EditorRole): EditorRole[] {
  const mine = editorOrder.indexOf(role as EditorRole);
  if (mine < 0 || editorOrder.indexOf(current) > mine) return [];
  return editorOrder.slice(0, mine + 1);
}

export const editorLabel: Readonly<Record<EditorRole, string>> = {
  admin: "Any administrator",
  ceo: "CEO or founder",
  founder: "Founder only",
};

export const exportStateText: Readonly<Record<AuditExportState, string>> = {
  pending: "Waiting for another administrator",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  expired: "Expired",
};

const errors: Readonly<Record<string, string>> = {
  version_conflict: "Someone else changed this policy. The latest version is shown; review it and try again.",
  retention_confirmation_required:
    "What this deletes must be reviewed first. Review the effect again and confirm.",
  self_approval_denied: "Another administrator must decide your export request.",
  hold_exists: "This content is already on hold.",
  hold_released: "This hold was already released.",
  export_expired: "This export has expired. Make a new request.",
  export_decided: "This request was already decided or cancelled.",
};

/** Words for the policy error codes; undefined keeps the server's message. */
export function policyErrorText(code: string | undefined): string | undefined {
  return code ? errors[code] : undefined;
}
