// Connect 2.0 T046: meeting recaps, shared by web and mobile.
//
// select transcript segments -> local draft -> review -> approve -> tasks
//
// The server checks the exact transcript, the reader and every destination at
// each step. This module parses its answers, holds the reviewer's edits and
// says what still has to be decided. It never fills in an owner: the draft has
// none, and being in the meeting does not make anyone one.

export interface RecapSegment {
  segmentId: string;
  revision: number;
  textHash: string;
  startMs: number;
  endMs: number;
  speakerName: string;
  text: string;
  selectable: boolean;
}

export interface RecapTranscript {
  id: string;
  startedAt: string;
  complete: boolean;
}

export interface RecapSources {
  available: boolean;
  reason: string;
  canCreate: boolean;
  policyVersion: string;
  notice: string;
  transcripts: RecapTranscript[];
  transcriptId: string;
  complete: boolean;
  segments: RecapSegment[];
  nextOffset?: number;
}

export type RecapState = "generating" | "failed" | "draft" | "approved" | "stale" | "discarded";

export interface RecapLine {
  text: string;
  segmentIds: string[];
  uncertain?: boolean;
}

export interface RecapAction {
  title: string;
  description: string;
  segmentIds: string[];
  ownerId: string;
  dueDate: string;
}

export type RecapTask =
  | { state: "none" }
  | { state: "unavailable" }
  | { state: "available"; id: string; title: string; status: string };

export interface RecapItem extends RecapAction {
  id: string;
  task: RecapTask;
}

export interface RecapBasis {
  jobId: string;
  resultHash: string;
  sourceSetHash: string;
}

export interface Recap {
  id: string;
  state: RecapState;
  mine: boolean;
  createdBy: string;
  createdAt: string;
  reason: string;
  sources: RecapSegment[];
  draft?: { summary: RecapLine[]; actions: RecapAction[]; dropped: number; basis: RecapBasis };
  summary: RecapLine[];
  items: RecapItem[];
  eligibleUserIds: string[];
  recipientIds: string[];
  canCreateTasks: boolean;
  tasks: RecapTask[];
}

/** The reviewer's working copy of a draft. */
export interface RecapReview {
  summary: RecapLine[];
  actions: RecapAction[];
  recipientIds: string[];
}

export const MAX_RECAP_SEGMENTS = 200;
export const RECAP_POLL_MS = 3000;

const enc = encodeURIComponent;
export const recapSourcesPath = (callId: string, transcriptId = "", offset = 0) => {
  const query = [transcriptId && `transcript=${enc(transcriptId)}`, offset > 0 && `offset=${offset}`].filter(Boolean).join("&");
  return `/calls/${enc(callId)}/recap-sources${query ? "?" + query : ""}`;
};
export const recapsPath = (callId: string) => `/calls/${enc(callId)}/recaps`;
export const recapPath = (callId: string, recapId: string, action: "" | "preview" | "approve" | "discard" = "") =>
  `${recapsPath(callId)}/${enc(recapId)}${action ? "/" + action : ""}`;
export const recapTaskPath = (callId: string, recapId: string, itemId: string, preview = false) =>
  `${recapPath(callId, recapId)}/items/${enc(itemId)}/${preview ? "task-preview" : "task"}`;

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strings = (v: unknown) => list(v).filter((x): x is string => typeof x === "string" && x !== "");

function parseSegment(raw: unknown, selectable: boolean): RecapSegment | null {
  const r = record(raw);
  if (!text(r.segmentId)) return null;
  return {
    segmentId: text(r.segmentId),
    revision: num(r.revision),
    textHash: text(r.textHash),
    startMs: num(r.startMs),
    endMs: num(r.endMs),
    speakerName: text(r.speakerName) || "Unknown speaker",
    text: selectable ? text(r.text) : "",
    selectable,
  };
}
const segments = (v: unknown, all: boolean) =>
  list(v)
    .map((raw) => parseSegment(raw, all || record(raw).selectable === true))
    .filter((s): s is RecapSegment => !!s);

export function parseRecapSources(value: unknown): RecapSources {
  const r = record(value);
  return {
    available: r.available === true,
    reason: text(r.reasonCode),
    canCreate: r.canCreate === true,
    policyVersion: text(r.policyVersion),
    notice: text(r.notice),
    transcripts: list(r.transcripts)
      .map(record)
      .filter((t) => text(t.id))
      .map((t) => ({ id: text(t.id), startedAt: text(t.startedAt), complete: t.complete === true })),
    transcriptId: text(r.transcriptId),
    complete: r.complete === true,
    segments: segments(r.segments, false),
    nextOffset: typeof r.nextOffset === "number" ? r.nextOffset : undefined,
  };
}

const STATES: readonly string[] = ["generating", "failed", "draft", "approved", "stale", "discarded"];

function parseLine(raw: unknown): RecapLine {
  const r = record(raw);
  return { text: text(r.text), segmentIds: strings(r.segmentIds), uncertain: r.confidence === "uncertain" };
}

function parseAction(raw: unknown): RecapAction {
  const r = record(raw);
  return { title: text(r.title), description: text(r.description), segmentIds: strings(r.segmentIds), ownerId: text(r.ownerId), dueDate: text(r.dueDate) };
}

function parseTask(raw: unknown): RecapTask {
  const r = record(raw);
  if (r.state === "available" && text(r.id)) return { state: "available", id: text(r.id), title: text(r.title), status: text(r.status) };
  return { state: r.state === "none" ? "none" : "unavailable" };
}

/**
 * Normalizes a recap. A stale or discarded one keeps no derived text, even if
 * a server sent some. A state this client does not know is shown as stale,
 * so nothing can be approved or published from it.
 */
export function parseRecap(value: unknown): Recap | null {
  const r = record(record(value).recap ?? value);
  if (!text(r.id)) return null;
  const state = (STATES.includes(text(r.state)) ? text(r.state) : "stale") as RecapState;
  const gone = state === "stale" || state === "discarded";
  const d = record(r.draft);
  const basis = record(d.basis);
  return {
    id: text(r.id),
    state,
    mine: r.mine === true,
    createdBy: text(r.createdBy),
    createdAt: text(r.createdAt),
    reason: text(r.staleReason) || text(r.reasonCode),
    sources: gone ? [] : segments(r.sources, true),
    draft:
      state === "draft" && text(basis.jobId)
        ? {
            summary: list(d.summary).map(parseLine),
            // A suggested owner is never accepted, whatever the server sent.
            actions: list(d.actionItems).map((raw) => ({ ...parseAction(raw), ownerId: "", dueDate: "" })),
            dropped: num(d.dropped),
            basis: { jobId: text(basis.jobId), resultHash: text(basis.resultHash), sourceSetHash: text(basis.sourceSetHash) },
          }
        : undefined,
    summary: state === "approved" ? list(r.summary).map(parseLine) : [],
    items: state === "approved" ? list(r.items).filter((i) => text(record(i).id)).map((i) => ({ ...parseAction(i), id: text(record(i).id), task: parseTask(record(i).task) })) : [],
    eligibleUserIds: strings(r.eligibleUserIds),
    recipientIds: strings(r.recipientIds),
    canCreateTasks: r.canCreateTasks === true,
    tasks: gone ? list(r.tasks).map(parseTask) : [],
  };
}

export const parseRecapList = (value: unknown): Recap[] =>
  list(record(value).recaps)
    .map(parseRecap)
    .filter((r): r is Recap => !!r);

/** 65000 -> "1:05"; hours only when needed. */
export function recapTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return (hours ? `${hours}:${pad(minutes)}` : String(minutes)) + ":" + pad(total % 60);
}

/** The meeting times a line or action item is based on. */
export function citationLabel(ids: readonly string[], sources: readonly RecapSegment[]): string {
  const times = sources.filter((s) => ids.includes(s.segmentId)).map((s) => `${recapTime(s.startMs)}–${recapTime(s.endMs)}`);
  return times.length ? "Meeting time " + times.join(", ") : "No source";
}

export function createRecapBody(sources: Pick<RecapSources, "transcriptId" | "policyVersion">, chosen: readonly RecapSegment[], retryKey: string) {
  return {
    retryKey,
    transcriptId: sources.transcriptId,
    segments: chosen.map(({ segmentId, revision, textHash }) => ({ segmentId, revision, textHash })),
    optIn: { accepted: true, policyVersion: sources.policyVersion },
  };
}

/** A fresh review: the draft as it is, no owners and nobody to share with. */
export function startReview(recap: Recap): RecapReview {
  return {
    summary: (recap.draft?.summary ?? []).map((l) => ({ ...l })),
    actions: (recap.draft?.actions ?? []).map((a) => ({ ...a, ownerId: "", dueDate: "" })),
    recipientIds: [],
  };
}

/** What still stops the review, in reading order; empty when it can go on. */
export function reviewProblems(review: RecapReview): string[] {
  const problems: string[] = [];
  if (!review.summary.some((l) => l.text.trim())) problems.push("Keep at least one summary point.");
  review.actions.forEach((a, i) => {
    if (!a.title.trim()) problems.push(`Action item ${i + 1} needs a title.`);
    if (!a.ownerId) problems.push(`Action item ${i + 1} needs an owner.`);
  });
  return problems;
}

export function reviewBody(recap: Recap, review: RecapReview, reviewHash = "") {
  return {
    intelligenceBasis: { ...recap.draft!.basis, ...(reviewHash ? { reviewHash } : {}) },
    summary: review.summary.filter((l) => l.text.trim()).map((l) => ({ text: l.text.trim(), segmentIds: l.segmentIds })),
    items: review.actions.map((a) => ({
      title: a.title.trim(),
      description: a.description.trim(),
      segmentIds: a.segmentIds,
      ownerId: a.ownerId,
      ...(a.dueDate ? { dueDate: a.dueDate } : {}),
    })),
    recipientIds: [...review.recipientIds].sort(),
    ...(reviewHash ? { approved: true } : {}),
  };
}

export function parseReviewPreview(value: unknown): { reviewHash: string; blockedUserIds: string[] } {
  const r = record(value);
  return { reviewHash: text(r.reviewHash), blockedUserIds: strings(r.blockedUserIds) };
}

export interface RecapTaskPreview {
  outcome: "created" | "existing";
  reviewHash: string;
  audienceUserIds: string[];
  roleReaderIds: string[];
}

export function parseTaskPreview(value: unknown): RecapTaskPreview {
  const r = record(value);
  return { outcome: r.outcome === "existing" ? "existing" : "created", reviewHash: text(r.reviewHash), audienceUserIds: strings(r.audienceUserIds), roleReaderIds: strings(r.roleReaderIds) };
}

const REASONS: Record<string, string> = {
  source_corrected: "The transcript was corrected after this recap was made. Make a new recap from the current transcript.",
  source_deleted: "The transcript behind this recap was deleted.",
  source_expired: "The transcript behind this recap has expired.",
  consent_withdrawn: "Someone withdrew consent for part of the transcript behind this recap. Make a new recap without it.",
  access_changed: "Your access or the room changed after this draft was made. Make a new recap.",
  draft_expired: "This draft has expired. Make a new recap.",
  provider_unavailable: "Recaps need the local model, which is not set up on this server.",
  transcript_unavailable: "Meeting transcripts are not available on this server.",
  invalid_output: "The local model did not return a usable draft. Try again, or select fewer segments.",
  source_too_large: "The selection is too long for the local model. Select fewer segments.",
  provider_timeout: "The local model took too long. Try again, or select fewer segments.",
};
export const recapReason = (code: string, fallback = "This recap is not available."): string => REASONS[code] ?? fallback;

export const RECAP_STATE_LABEL: Record<RecapState, string> = {
  generating: "Being drafted",
  failed: "Draft failed",
  draft: "Draft, waiting for review",
  approved: "Approved",
  stale: "Out of date",
  discarded: "Discarded",
};
