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
  /** Why it cannot be chosen: withheld (consent) or too_long. */
  reason: string;
}

/** The most one recap can take; the server refuses more before it starts. */
export interface RecapLimits {
  segments: number;
  characters: number;
  bytes: number;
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
  limits: RecapLimits;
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
  /** auto: the minutes that the server wrote by itself. */
  origin: "auto" | "person";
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

export const MAX_RECAP_RECIPIENTS = 500;
const DEFAULT_LIMITS: RecapLimits = { segments: 200, characters: 19000, bytes: 60000 };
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
    text: selectable || r.reason === "too_long" ? text(r.text) : "",
    selectable,
    reason: selectable ? "" : text(r.reason) || "withheld",
  };
}
const segments = (v: unknown, all: boolean) =>
  list(v)
    .map((raw) => parseSegment(raw, all || record(raw).selectable === true))
    .filter((s): s is RecapSegment => !!s);

export function parseRecapSources(value: unknown): RecapSources {
  const r = record(value);
  const limits = record(r.limits);
  return {
    available: r.available === true,
    reason: text(r.reasonCode),
    canCreate: r.canCreate === true,
    policyVersion: text(r.policyVersion),
    notice: text(r.notice),
    limits: {
      segments: num(limits.segments) || DEFAULT_LIMITS.segments,
      characters: num(limits.characters) || DEFAULT_LIMITS.characters,
      bytes: num(limits.bytes) || DEFAULT_LIMITS.bytes,
    },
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
    origin: r.origin === "auto" ? "auto" : "person",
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

/** The text behind a summary point or action item, for the reviewer to check. */
export function citedSegments(ids: readonly string[], sources: readonly RecapSegment[]): RecapSegment[] {
  return sources.filter((s) => ids.includes(s.segmentId));
}

export const segmentLine = (s: RecapSegment): string => `${recapTime(s.startMs)} ${s.speakerName}: ${s.text}`;

export interface SelectionSize {
  segments: number;
  characters: number;
  bytes: number;
}

/** Counts a selection exactly as the server does: each text plus one. */
export function selectionSize(chosen: readonly RecapSegment[]): SelectionSize {
  let characters = 0;
  let bytes = 0;
  for (const s of chosen) {
    characters++;
    bytes++;
    for (const c of s.text) {
      const point = c.codePointAt(0)!;
      characters++;
      bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    }
  }
  return { segments: chosen.length, characters, bytes };
}

export const selectionFits = (size: SelectionSize, limits: RecapLimits): boolean =>
  size.segments > 0 && size.segments <= limits.segments && size.characters <= limits.characters && size.bytes <= limits.bytes;

/** What is used of the budget, and what to do when it is too much. */
export function selectionLabel(size: SelectionSize, limits: RecapLimits): string {
  const used = `${size.segments} of ${limits.segments} segments and ${size.characters} of ${limits.characters} characters chosen.`;
  return size.segments === 0 || selectionFits(size, limits) ? used : `${used} That is too much for one recap: choose fewer segments, or make two recaps.`;
}

/** As many segments as fit, from the start. */
export function chooseThatFit(segments: readonly RecapSegment[], limits: RecapLimits): RecapSegment[] {
  const out: RecapSegment[] = [];
  const used = { segments: 0, characters: 0, bytes: 0 };
  for (const s of segments) {
    if (!s.selectable) continue;
    const size = selectionSize([s]);
    const next = { segments: used.segments + 1, characters: used.characters + size.characters, bytes: used.bytes + size.bytes };
    if (!selectionFits(next, limits)) break;
    Object.assign(used, next);
    out.push(s);
  }
  return out;
}

export const unselectableLabel = (s: RecapSegment): string =>
  s.reason === "too_long" ? `${segmentLine(s)} (too long for a recap)` : `${recapTime(s.startMs)} Not kept: this person withdrew their consent.`;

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
  if (review.recipientIds.length > MAX_RECAP_RECIPIENTS) problems.push(`Share with at most ${MAX_RECAP_RECIPIENTS} people.`);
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

export interface RecapTaskDifference {
  field: string;
  approved: string;
  existing: string;
}

export interface RecapTaskPreview {
  outcome: "created" | "existing";
  /** The task this action already is, and what it has that was not approved. */
  existingTask?: { id: string; title: string; status: string; ownerId: string; dueDate: string };
  differences: RecapTaskDifference[];
  reviewHash: string;
  audienceUserIds: string[];
  roleReaderIds: string[];
}

export function parseTaskPreview(value: unknown): RecapTaskPreview {
  const r = record(value);
  const task = record(r.existingTask);
  return {
    outcome: r.outcome === "existing" ? "existing" : "created",
    existingTask: text(task.id) ? { id: text(task.id), title: text(task.title), status: text(task.status), ownerId: text(task.ownerId), dueDate: text(task.dueDate) } : undefined,
    differences: list(r.differences)
      .map(record)
      .filter((d) => text(d.field))
      .map((d) => ({ field: text(d.field), approved: text(d.approved), existing: text(d.existing) })),
    reviewHash: text(r.reviewHash), audienceUserIds: strings(r.audienceUserIds), roleReaderIds: strings(r.roleReaderIds),
  };
}

const FIELD_LABEL: Record<string, string> = { title: "Title", ownerId: "Owner", dueDate: "Due date", reviewerId: "Reviewer", departmentId: "Department", priority: "Priority", description: "Description" };

/** One difference between what was approved and the task that exists. */
export function differenceLabel(d: RecapTaskDifference, name: (id: string) => string): string {
  const label = FIELD_LABEL[d.field] ?? d.field;
  if (d.field === "description" || d.field === "departmentId") return `${label}: different.`;
  const show = (v: string) => (v ? (d.field === "ownerId" || d.field === "reviewerId" ? name(v) : v) : "none");
  return `${label}: you approved ${show(d.approved)}, the task has ${show(d.existing)}.`;
}

const REASONS: Record<string, string> = {
  source_corrected: "The transcript was corrected after this recap was made. Make a new recap from the current transcript.",
  source_deleted: "The transcript behind this recap was deleted.",
  source_expired: "The transcript behind this recap has expired.",
  consent_withdrawn: "Part of the transcript behind this recap was not kept, because its speaker withdrew consent. Make a new recap without it.",
  access_changed: "Your access or the room changed after this draft was made. Make a new recap.",
  draft_expired: "This draft has expired. Make a new recap.",
  provider_unavailable: "The local model is not available for this recap. If it was just set up or updated, make a new recap. Otherwise ask your administrator to check it.",
  transcript_unavailable: "Meeting transcripts are not available on this server.",
  invalid_output: "The local model did not return a usable draft. Try again, or select fewer segments.",
  source_too_large: "One of the chosen segments is too long for the local model. Make a new recap without the longest ones.",
  provider_timeout: "The local model took too long. Make a new recap when the server is less busy, or ask your administrator to check it.",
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
