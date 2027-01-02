// T045: live captions and transcripts, shared by web and mobile.
//
// The server is the authority: it decides who may start captions, whose
// speech is captured (everybody in the call, or only people who agreed when the server asks), who reads the live captions
// (people connected to the call) and who reads a transcript (the host and the
// people who agreed and joined, and company admins). Speech is recognised on the company's own
// servers. Clients render the server's view, send each person's decision and
// follow the live captions with CaptionFeed. Older servers have no captions
// route (404): clients then show nothing.

export type CaptionConsent = "granted" | "declined" | "pending" | "not_required";
export type CaptionDecision = "granted" | "declined";

export interface CaptionSessionView {
  id: string;
  callId: string;
  conversationId: string;
  /** The meeting occurrence the transcript belongs to, or "". */
  occurrenceId: string;
  state: "active" | "ended" | "expired" | "deleted";
  /** Fixed reason class of an end (never free text). */
  reason: string;
  requestedBy: string;
  /** The chosen language, or "" for automatic detection. */
  language: string;
  startedAt: string;
  version: number;
  myConsent: CaptionConsent;
  consentGranted: number;
  /** Utterances that were heard but could not be captioned. */
  gaps: number;
  retentionDays: number;
  canStop: boolean;
  /** Everybody in the call is captioned: nobody is asked, and only the host turns captions off. */
  everyone?: boolean;
}

export interface CaptionLine {
  id: string;
  sequence: number;
  revision: number;
  speakerId: string;
  speakerName: string;
  language: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface CaptionStatus {
  session: CaptionSessionView | null;
  /** Captions work on this server and the company allows them. */
  available: boolean;
  canStart: boolean;
  /** This server captions everybody in the call without asking each person. */
  everyone?: boolean;
  /** The viewer is connected to the call and receives its captions. */
  live: boolean;
  /** The languages the server's speech engine supports. */
  languages: string[];
  captions: CaptionLine[];
}

export interface TranscriptView {
  id: string;
  /** "minutes": the server wrote the meeting down, and everybody who took part may read it. Older servers leave it out. */
  purpose?: string;
  callId: string;
  conversationId: string;
  occurrenceId: string;
  state: string;
  complete: boolean;
  revision: number;
  requestedBy: string;
  startedAt: string;
  endedAt: string;
  expiresAt: string;
  gaps: number;
  canDelete: boolean;
  /** An admin without a part in the call: each read is recorded. */
  adminAccess: boolean;
  /** Only in the company list. */
  roomTitle: string;
  meetingTitle: string;
}

export interface TranscriptLine {
  segmentId: string;
  sequence: number;
  revision: number;
  speakerId: string;
  speakerName: string;
  startMs: number;
  endMs: number;
  language: string;
  text: string;
  consentState: "granted" | "withdrawn";
  originalText: string;
  editedByName: string;
  canCorrect: boolean;
}

/** Realtime hint kind: re-read the captions state or the transcript list. */
export const CALL_CAPTIONS_EVENT_KIND = "call_captions_changed";
/** Live captions kept on screen, oldest dropped first. */
export const CAPTION_LINES_KEPT = 50;
/**
 * Re-read during the whole call, in case a realtime hint was lost: often
 * while captions are on, and also while they look off, so a screen never
 * claims that nobody is captioned when captions run.
 */
export const CAPTION_POLL_MS = 4000;
export const CAPTION_IDLE_POLL_MS = 10000;

type Fields = Record<string, unknown>;
const record = (value: unknown): Fields => (value && typeof value === "object" ? (value as Fields) : {});
const text = (value: unknown) => (typeof value === "string" ? value : "");
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function readCaptionSession(value: unknown): CaptionSessionView | null {
  const v = record(value);
  if (!text(v.id) || !text(v.state)) return null;
  return {
    id: text(v.id),
    callId: text(v.callId),
    conversationId: text(v.conversationId),
    occurrenceId: text(v.occurrenceId),
    state: text(v.state) as CaptionSessionView["state"],
    reason: text(v.reason),
    requestedBy: text(v.requestedBy),
    language: text(v.language),
    startedAt: text(v.startedAt),
    version: count(v.version),
    myConsent: (text(v.myConsent) || "not_required") as CaptionConsent,
    consentGranted: count(v.consentGranted),
    gaps: count(v.gaps),
    retentionDays: count(v.retentionDays) || 90,
    canStop: v.canStop === true,
  };
}

function readCaptionLine(value: unknown): CaptionLine | null {
  const v = record(value);
  if (!text(v.id) || !Number.isSafeInteger(v.sequence) || !text(v.text)) return null;
  return {
    id: text(v.id),
    sequence: count(v.sequence),
    revision: count(v.revision),
    speakerId: text(v.speakerId),
    speakerName: text(v.speakerName) || "Unknown speaker",
    language: text(v.language),
    startMs: count(v.startMs),
    endMs: count(v.endMs),
    text: text(v.text),
  };
}

export function readCaptionStatus(value: unknown): CaptionStatus {
  const v = record(value);
  const session = readCaptionSession(v.session);
  const everyone = v.everyone === true && { everyone: true };
  return {
    session: session && { ...session, ...everyone },
    ...everyone,
    available: v.available === true,
    canStart: v.canStart === true,
    live: v.live === true,
    languages: list(v.languages).filter((code): code is string => typeof code === "string"),
    captions: list(v.captions).map(readCaptionLine).filter((line): line is CaptionLine => !!line),
  };
}

export function readTranscriptView(value: unknown): TranscriptView | null {
  const v = record(value);
  if (!text(v.id)) return null;
  return {
    id: text(v.id),
    purpose: text(v.purpose),
    callId: text(v.callId),
    conversationId: text(v.conversationId),
    occurrenceId: text(v.occurrenceId),
    state: text(v.state),
    complete: v.complete === true,
    revision: count(v.revision),
    requestedBy: text(v.requestedBy),
    startedAt: text(v.startedAt),
    endedAt: text(v.endedAt),
    expiresAt: text(v.expiresAt),
    gaps: count(v.gaps),
    canDelete: v.canDelete === true,
    adminAccess: v.access === "admin",
    roomTitle: text(v.roomTitle),
    meetingTitle: text(v.meetingTitle),
  };
}

export function readTranscriptLine(value: unknown): TranscriptLine | null {
  const v = record(value);
  if (!text(v.segmentId)) return null;
  // Anything but an explicit consent is withheld.
  const granted = v.consentState === "granted";
  return {
    segmentId: text(v.segmentId),
    sequence: count(v.sequence),
    revision: count(v.revision),
    speakerId: text(v.speakerId),
    speakerName: text(v.speakerName) || "Unknown speaker",
    startMs: count(v.startMs),
    endMs: count(v.endMs),
    language: text(v.language),
    text: granted ? text(v.text) : "",
    consentState: granted ? "granted" : "withdrawn",
    originalText: granted ? text(v.originalText) : "",
    editedByName: text(v.editedByName),
    canCorrect: granted && v.canCorrect === true,
  };
}

export interface TranscriptPage {
  transcript: TranscriptView | null;
  segments: TranscriptLine[];
  /** The next page's `after`, or 0 on the last page. */
  next: number;
}

export function readTranscriptPage(value: unknown): TranscriptPage {
  const v = record(value);
  return {
    transcript: readTranscriptView(v.transcript),
    segments: list(v.segments).map(readTranscriptLine).filter((line): line is TranscriptLine => !!line),
    next: count(v.next),
  };
}

export const captionsActive = (view: CaptionSessionView | null | undefined): view is CaptionSessionView =>
  view?.state === "active";

/** The viewer has not decided yet (they stay in the call either way). */
export const captionsNeedConsent = (view: CaptionSessionView | null | undefined): view is CaptionSessionView =>
  captionsActive(view) && view.myConsent === "pending";

/** Captions run for everybody, and somebody else turned them on: this person is told once. */
export const captionsToTell = (view: CaptionSessionView | null | undefined, viewer: string): view is CaptionSessionView =>
  captionsActive(view) && !!view.everyone && view.requestedBy !== viewer;

/** What people are told, the same words on every client. */
export const captionTerms = (retentionDays: number, everyone = false): string[] => everyone ? [
  "What everyone in the call says is written down, also the words of people who join later.",
  "This happens on the company's own servers. No audio or text goes to an outside service.",
  `The text can be read by the host, the people in the call, and company admins. It is deleted after ${retentionDays} days.`,
] : [
  "If you agree, what you say is turned into text on the company's own servers. No audio or text goes to an outside service.",
  "If you decline, you stay in the call and your speech is not captioned or stored.",
  `The transcript can be read by the host, the people who agreed, and company admins. It is deleted after ${retentionDays} days.`,
  "You can withdraw at any time. Captioning of your speech stops at once. What you said before stays in the transcript, and you can no longer read it.",
];

/** One line for the call screen while captions are on. */
export function captionBanner(view: CaptionSessionView | null | undefined): string {
  if (!captionsActive(view)) return "";
  if (view.everyone) return "Captions are on. What everyone says is written down.";
  switch (view.myConsent) {
    case "granted":
      return "Live captions are on. Your speech is captioned and kept in the transcript.";
    case "declined":
      return "Live captions are on. Your speech is not captioned.";
    default:
      return "Live captions are on. Your speech is not captioned until you agree.";
  }
}

const errorText: Record<string, string> = {
  captions_unavailable: "Live captions are not available.",
  captions_active: "Live captions are already on.",
  captions_not_active: "Live captions are no longer on.",
  captions_host_absent: "Join the call before you turn on captions.",
  captions_guest_present: "Captions cannot run while a guest is in the call or has just left it.",
  captions_for_everyone: "Captions are for everyone in the call. Only the host can turn them off.",
  consent_withdrawn: "This person withdrew their consent, so the text is hidden.",
  version_conflict: "Someone changed this line first. Check the new text and try again.",
  forbidden: "You cannot do this.",
  not_found: "This is no longer available.",
  call_ended: "The call has ended.",
};

export function captionErrorText(error: unknown): string {
  const e = record(error);
  const code = text(e.code) || text(record(e.body).code);
  if (errorText[code]) return errorText[code];
  return text(e.message) || "The captions action failed.";
}

/** A language name in the reader's own language ("hi" -> "Hindi"). */
export function captionLanguageName(code: string, locale?: string): string {
  if (!code) return "Detect automatically";
  try {
    const name = new Intl.DisplayNames(locale ? [locale] : undefined, { type: "language" }).of(code);
    if (name) return name;
  } catch {
    /* No language names on this device: show the code. */
  }
  return code;
}

/** Position in the call: 1:05, 1:02:03. */
export function captionTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

const part = (value: string) => encodeURIComponent(value);
export const captionPaths = {
  call: (cid: string, call: string) => `/companies/${part(cid)}/calls/${part(call)}/captions`,
  transcripts: (cid: string, room: string) => `/companies/${part(cid)}/conversations/${part(room)}/transcripts`,
  companyTranscripts: (cid: string) => `/companies/${part(cid)}/transcripts`,
  transcript: (cid: string, id: string) => `/companies/${part(cid)}/transcripts/${part(id)}`,
  correction: (cid: string, id: string, segment: string) =>
    `/companies/${part(cid)}/transcripts/${part(id)}/segments/${part(segment)}/corrections`,
  settings: (cid: string) => `/companies/${part(cid)}/caption-settings`,
};

/** The client's authenticated JSON request; paths have no /api prefix. */
export type CaptionRequest = (path: string, method?: string, body?: unknown) => Promise<unknown>;

export interface CaptionSettings {
  enabled: boolean;
  /** This deployment can caption the company's calls at all. */
  configured: boolean;
  /** Every meeting of the company is written down. Left out by a server that knows no minutes. */
  minutesEnabled?: boolean;
}

/** The caption and transcript routes of one company. */
export function captionApi(company: string, request: CaptionRequest) {
  const session = async (path: string, body: unknown) =>
    readCaptionSession(record(await request(path, "POST", body)).session);
  const settings = (value: unknown): CaptionSettings => {
    const { enabled, configured, minutesEnabled } = record(value);
    return {
      enabled: enabled === true,
      configured: configured === true,
      ...(typeof minutesEnabled === "boolean" ? { minutesEnabled } : {}),
    };
  };
  const transcripts = async (path: string) =>
    list(record(await request(path)).transcripts)
      .map(readTranscriptView)
      .filter((view): view is TranscriptView => !!view);
  return {
    status: async (call: string, after = 0) =>
      readCaptionStatus(await request(captionPaths.call(company, call) + (after ? `?after=${after}` : ""))),
    start: (call: string, retryKey: string, language: string) =>
      session(captionPaths.call(company, call), { retryKey, language }),
    stop: (call: string, sessionId: string) => session(`${captionPaths.call(company, call)}/stop`, { sessionId }),
    decide: (call: string, sessionId: string, decision: CaptionDecision) =>
      session(`${captionPaths.call(company, call)}/consent`, { sessionId, decision }),
    transcripts: (room: string) => transcripts(captionPaths.transcripts(company, room)),
    /** Every transcript of the company; only for its admins (403). */
    companyTranscripts: () => transcripts(captionPaths.companyTranscripts(company)),
    transcript: async (id: string, after = 0) =>
      readTranscriptPage(await request(captionPaths.transcript(company, id) + (after ? `?after=${after}` : ""))),
    correct: async (id: string, line: Pick<TranscriptLine, "segmentId" | "revision">, value: string) => {
      await request(captionPaths.correction(company, id, line.segmentId), "POST", { revision: line.revision, text: value });
    },
    remove: async (id: string) => {
      await request(captionPaths.transcript(company, id), "DELETE");
    },
    settings: async () => settings(await request(captionPaths.settings(company))),
    saveSettings: async (enabled: boolean) =>
      settings(await request(captionPaths.settings(company), "PUT", { enabled })),
    /** Minutes of every meeting. The switch of the captions stays as it is. */
    saveMinutes: async (minutesEnabled: boolean) =>
      settings(await request(captionPaths.settings(company), "PUT", { minutesEnabled })),
  };
}
export type CaptionApi = ReturnType<typeof captionApi>;

const offStatus: CaptionStatus = { session: null, available: false, canStart: false, live: false, languages: [], captions: [] };

interface FeedTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Follows the captions of one call: reads the state when it opens, on
 * refresh() (call events) and on hint() (a caption was stored), and polls
 * as long as the call screen is open. Reads never overlap: a hint during a read runs one
 * more. Lines are merged by id and bounded; when captions end, the viewer
 * leaves or someone withdraws, the words disappear from the screen.
 */
export class CaptionFeed {
  status: CaptionStatus = offStatus;
  private last = 0;
  private full = true;
  private reading = false;
  private again = false;
  private closed = false;
  private timer?: unknown;
  private readonly listeners = new Set<(status: CaptionStatus) => void>();

  constructor(
    private readonly read: (after: number) => Promise<CaptionStatus>,
    private readonly timers: FeedTimers = {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
  ) {}

  subscribe(listener: (status: CaptionStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The state may have changed (consent, start, end): read everything. */
  refresh(): Promise<void> {
    this.full = true;
    return this.load();
  }

  /** A caption up to this sequence was stored. */
  hint(sequence: number): void {
    if (sequence > this.last) void this.load();
  }

  close(): void {
    this.closed = true;
    this.listeners.clear();
    if (this.timer !== undefined) this.timers.clearTimeout(this.timer);
    this.status = offStatus;
  }

  private async load(): Promise<void> {
    if (this.closed) return;
    if (this.reading) {
      this.again = true;
      return;
    }
    this.reading = true;
    if (this.timer !== undefined) this.timers.clearTimeout(this.timer);
    this.timer = undefined;
    let absent = false;
    do {
      this.again = false;
      const full = this.full;
      this.full = false;
      try {
        const next = await this.read(full ? 0 : this.last);
        if (this.closed) return;
        this.apply(next, full);
        absent = false;
      } catch (error) {
        // Keep the state. A failed full read is still owed. An older server
        // has no captions (404): asked again only when the call changes.
        this.full = this.full || full;
        absent = record(error).status === 404;
      }
    } while (this.again && !this.closed);
    this.reading = false;
    if (!this.closed && !absent)
      this.timer = this.timers.setTimeout(
        () => void this.load(),
        captionsActive(this.status.session) ? CAPTION_POLL_MS : CAPTION_IDLE_POLL_MS,
      );
  }

  private apply(next: CaptionStatus, full: boolean) {
    const same = !!next.session && next.session.id === this.status.session?.id;
    if (!same) this.last = 0;
    // A full read replaces every line, so a withdrawal or a correction is
    // never outlived by words kept here.
    const merged = new Map<string, CaptionLine>();
    if (next.live && same && !full) for (const line of this.status.captions) merged.set(line.id, line);
    for (const line of next.captions) merged.set(line.id, line);
    const captions = [...merged.values()].sort((a, b) => a.sequence - b.sequence).slice(-CAPTION_LINES_KEPT);
    for (const line of captions) this.last = Math.max(this.last, line.sequence);
    this.status = { ...next, captions };
    for (const listener of [...this.listeners]) listener(this.status);
  }
}

// ---------------------------------------------------------------------------
// How captions look and are announced (per person on this device)

export const CAPTION_SIZES = ["small", "medium", "large", "extra_large"] as const;
export type CaptionSize = (typeof CAPTION_SIZES)[number];
export const CAPTION_CONTRASTS = ["standard", "high", "high_inverted"] as const;
export type CaptionContrast = (typeof CAPTION_CONTRASTS)[number];

export interface CaptionDisplay {
  size: CaptionSize;
  contrast: CaptionContrast;
  /** Screen readers read new captions aloud. Off by default: they would talk over the call. */
  announce: boolean;
  shown: boolean;
}

export const DEFAULT_CAPTION_DISPLAY: CaptionDisplay = { size: "medium", contrast: "standard", announce: false, shown: true };
/** Text size in CSS pixels or points. */
export const CAPTION_TEXT_SIZE: Record<CaptionSize, number> = { small: 16, medium: 20, large: 28, extra_large: 36 };
/** Text and background; every pair is at least 7:1 (WCAG AAA). */
export const CAPTION_COLORS: Record<CaptionContrast, { text: string; speaker: string; background: string }> = {
  standard: { text: "#F9FAFB", speaker: "#D0D5DD", background: "#1D2939" },
  high: { text: "#FFFF00", speaker: "#FFFFFF", background: "#000000" },
  high_inverted: { text: "#000000", speaker: "#000000", background: "#FFFFFF" },
};
export const CAPTION_SIZE_LABELS: Record<CaptionSize, string> = { small: "Small", medium: "Medium", large: "Large", extra_large: "Extra large" };
export const CAPTION_CONTRAST_LABELS: Record<CaptionContrast, string> = {
  standard: "Standard",
  high: "Yellow on black",
  high_inverted: "Black on white",
};

export function cleanCaptionDisplay(value: unknown): CaptionDisplay {
  const v = record(value);
  return {
    size: CAPTION_SIZES.includes(v.size as CaptionSize) ? (v.size as CaptionSize) : DEFAULT_CAPTION_DISPLAY.size,
    contrast: CAPTION_CONTRASTS.includes(v.contrast as CaptionContrast) ? (v.contrast as CaptionContrast) : DEFAULT_CAPTION_DISPLAY.contrast,
    announce: v.announce === true,
    shown: v.shown !== false,
  };
}

export interface CaptionDisplayStorage {
  read(): string | null | undefined | Promise<string | null | undefined>;
  write(value: string): void | Promise<void>;
  clear(): void | Promise<void>;
}

/** The caption display choice of this device; sign-out forgets it. */
export function createCaptionDisplay() {
  let storage: CaptionDisplayStorage | undefined;
  let current = DEFAULT_CAPTION_DISPLAY;
  let touched = false;
  const listeners = new Set<() => void>();
  const changed = (next: CaptionDisplay) => {
    current = next;
    for (const listener of [...listeners]) listener();
  };
  const quietly = (action: () => unknown) => void Promise.resolve().then(action).catch(() => undefined);
  return {
    async configure(next: CaptionDisplayStorage) {
      if (storage) return;
      storage = next;
      try {
        const raw = await next.read();
        // A choice made while loading wins.
        if (raw && !touched) changed(cleanCaptionDisplay(JSON.parse(raw)));
      } catch {
        /* Unreadable storage: the defaults. */
      }
    },
    get: () => current,
    set(patch: Partial<CaptionDisplay>) {
      touched = true;
      const next = cleanCaptionDisplay({ ...current, ...patch });
      changed(next);
      quietly(() => storage?.write(JSON.stringify(next)));
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    reset() {
      touched = false;
      changed(DEFAULT_CAPTION_DISPLAY);
      quietly(() => storage?.clear());
    },
  };
}

/** The process-wide choice (registered with the scope reset as "caption_display"). */
export const captionDisplay = createCaptionDisplay();
