// T036: meeting scheduler, shared by web and mobile.
//
// The server is the authority for every occurrence (it expands recurrence
// and resolves each wall time to UTC). Clients use resolveWallTime only to
// preview what the server will store, and it follows the exact same rule as
// backend/platform/meeting_time.go, pinned by meetingTime.vectors.json:
//   - a wall time that exists once: that instant ("exact");
//   - inside a DST gap: read with the offset before the gap, i.e. moved
//     forward by the gap ("gap_shifted");
//   - inside a DST fold: the first, earlier instant ("fold_first").
// This is RFC 5545 section 3.3.5, which importing calendars also follow.

export type WallResolution = "exact" | "gap_shifted" | "fold_first";
export type MeetingKind = "instant" | "one_time" | "recurring";
export type MeetingState = "scheduled" | "cancelled";
export type MeetingResponse = "needs_action" | "accepted" | "declined" | "tentative";
export type MeetingFrequency = "daily" | "weekly" | "monthly";
export type CallKind = "audio" | "video";

export const MEETING_WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type MeetingWeekday = (typeof MEETING_WEEKDAYS)[number];
/** Reminder choices in minutes; -1 is "no reminder". */
export const MEETING_REMINDER_CHOICES = [-1, 0, 5, 10, 15, 30, 60, 1440] as const;
export const MEETING_JOIN_LEAD_MS = 15 * 60 * 1000;
export const MAX_MEETING_OCCURRENCES = 200;
export const MAX_MEETING_RANGE_DAYS = 62;

export interface MeetingRecurrence {
  frequency: MeetingFrequency;
  interval: number;
  byDay?: MeetingWeekday[];
  count?: number;
  until?: string;
}

export interface MeetingOccurrence {
  id: string;
  meetingId: string;
  conversationId: string;
  recurrenceLocal: string;
  localStart: string;
  timeZone: string;
  startAt: string;
  endAt: string;
  /** Time the host ended this occurrence for everyone, when available in Calendar. */
  endedAt?: string;
  resolution: WallResolution;
  state: "scheduled" | "cancelled";
  overridden: boolean;
  version: number;
  sequence: number;
  response?: MeetingResponse;
  callId?: string;
  viewerLocalStart?: string;
  viewerLocalEnd?: string;
  title?: string;
  organizerId?: string;
  kind?: MeetingKind;
  recurring?: boolean;
  meetingVersion?: number;
  meetingState?: MeetingState;
  canManage?: boolean;
  /** The organizer may move, cancel or answer this one occurrence, also in a series a split ended. */
  canManageOccurrence?: boolean;
}

export interface MeetingInvitee {
  userId: string;
  role: "organizer" | "attendee";
  response: MeetingResponse;
}

export interface Meeting {
  id: string;
  conversationId: string;
  organizerId: string;
  title: string;
  description: string;
  kind: MeetingKind;
  timeZone: string;
  localStart: string;
  durationMinutes: number;
  rrule: string;
  recurrence: MeetingRecurrence | null;
  reminderMinutes: number;
  state: MeetingState;
  version: number;
  sequence: number;
  invitees: MeetingInvitee[];
  occurrences: MeetingOccurrence[];
  myResponse?: MeetingResponse;
  invited: boolean;
  canManage: boolean;
  canJoin: boolean;
  callId?: string;
  /** A "this and following" edit split the series: the one it continues. */
  previousSeriesId?: string;
  /** This series ended at an edit and continues as this series. */
  nextSeriesId?: string;
}

export interface MeetingCalendar {
  occurrences: MeetingOccurrence[];
  timeZone: string;
  complete: boolean;
}

// --- Time -----------------------------------------------------------------

const WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const DAY_MS = 86_400_000;

/** Parses YYYY-MM-DDTHH:MM into a naive UTC timestamp (null if invalid). */
export function parseWallTime(local: string): number | null {
  const m = WALL.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const at = Date.UTC(y, mo - 1, d, h, mi);
  const back = new Date(at);
  if (
    y < 1900 ||
    y > 2200 ||
    back.getUTCFullYear() !== y ||
    back.getUTCMonth() !== mo - 1 ||
    back.getUTCDate() !== d ||
    h > 23 ||
    mi > 59
  )
    return null;
  return at;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function zoneParts(ms: number, zone: string) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, f);
  }
  const out: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== "literal") out[p.type] = Number(p.value);
  if (out.hour === 24) out.hour = 0;
  return out;
}

/** Whether zone is an IANA zone this runtime knows. */
export function isValidTimeZone(zone: string): boolean {
  if (!zone || zone.length > 64 || zone === "Local") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** UTC offset of zone at the instant ms, in seconds. */
export function zoneOffsetSeconds(ms: number, zone: string): number {
  const p = zoneParts(ms, zone);
  const local = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((local - Math.floor(ms / 1000) * 1000) / 1000);
}

/** Same algorithm as resolveWallTime in backend/platform/meeting_time.go. */
export function resolveWallTime(
  local: string,
  zone: string,
): { utc: string; ms: number; resolution: WallResolution } | null {
  const naive = parseWallTime(local);
  if (naive === null || !isValidTimeZone(zone)) return null;
  const before = zoneOffsetSeconds(naive - DAY_MS, zone);
  const after = zoneOffsetSeconds(naive + DAY_MS, zone);
  const offsets = before === after ? [before] : [before, after];
  const valid = offsets
    .map((offset) => ({ offset, at: naive - offset * 1000 }))
    .filter(({ offset, at }) => zoneOffsetSeconds(at, zone) === offset)
    .map(({ at }) => at)
    .sort((a, b) => a - b);
  const pick = (ms: number, resolution: WallResolution) => ({
    utc: new Date(ms).toISOString().replace(".000Z", "Z"),
    ms,
    resolution,
  });
  if (valid.length === 0) return pick(naive - before * 1000, "gap_shifted");
  return pick(valid[0], valid.length === 1 ? "exact" : "fold_first");
}

/** The wall time (YYYY-MM-DDTHH:MM) of the instant ms in zone. */
export function wallTimeIn(ms: number, zone: string): string {
  const p = zoneParts(ms, zone);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Explains a gap or fold resolution in plain words (empty when exact). */
export function resolutionNote(local: string, zone: string, resolution: WallResolution): string {
  const at = resolveWallTime(local, zone);
  if (!at || resolution === "exact") return "";
  const shown = wallTimeIn(at.ms, zone).slice(11);
  if (resolution === "gap_shifted")
    return `${local.slice(11)} does not exist on ${local.slice(0, 10)} in ${zone} (clocks go forward), so it starts at ${shown}.`;
  return `${local.slice(11)} happens twice on ${local.slice(0, 10)} in ${zone} (clocks go back); the first one is used.`;
}

/** A readable occurrence time in the viewer's zone, e.g. "Wed 3 Mar, 09:00–09:30". */
export function occurrenceLabel(o: Pick<MeetingOccurrence, "startAt" | "endAt">, zone: string): string {
  const start = Date.parse(o.startAt);
  const end = Date.parse(o.endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || !isValidTimeZone(zone)) return "";
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short" }).format(start);
  return `${day}, ${wallTimeIn(start, zone).slice(11)}–${wallTimeIn(end, zone).slice(11)}`;
}

/** The viewer's civil date of an occurrence (YYYY-MM-DD). */
export function occurrenceDate(o: Pick<MeetingOccurrence, "startAt">, zone: string): string {
  const start = Date.parse(o.startAt);
  return Number.isFinite(start) && isValidTimeZone(zone) ? wallTimeIn(start, zone).slice(0, 10) : "";
}

/**
 * Every viewer date an occurrence covers (a meeting over midnight shows on
 * both days); a meeting ending exactly at 00:00 does not show on that day.
 */
export function occurrenceDays(o: Pick<MeetingOccurrence, "startAt" | "endAt" | "viewerLocalStart" | "viewerLocalEnd">, zone: string): string[] {
  const start = o.viewerLocalStart || (Number.isFinite(Date.parse(o.startAt)) && isValidTimeZone(zone) ? wallTimeIn(Date.parse(o.startAt), zone) : "");
  const end = o.viewerLocalEnd || (Number.isFinite(Date.parse(o.endAt)) && isValidTimeZone(zone) ? wallTimeIn(Date.parse(o.endAt), zone) : "");
  const first = start.slice(0, 10);
  if (!first) return [];
  let last = end.slice(0, 10) || first;
  if (last > first && end.slice(11) === "00:00") last = shiftCivilDate(last, -1);
  const days = [first];
  for (let day = first; day < last && days.length < 32; ) {
    day = shiftCivilDate(day, 1);
    days.push(day);
  }
  return days;
}

function shiftCivilDate(date: string, by: number): string {
  const at = Date.parse(`${date}T00:00:00Z`);
  return new Date(at + by * DAY_MS).toISOString().slice(0, 10);
}

/** Join is offered from 15 minutes before the start until the end. */
export function canJoinNow(o: Pick<MeetingOccurrence, "startAt" | "endAt" | "state">, now = Date.now()): boolean {
  const start = Date.parse(o.startAt);
  const end = Date.parse(o.endAt);
  return o.state === "scheduled" && Number.isFinite(start) && now >= start - MEETING_JOIN_LEAD_MS && now < end;
}

// --- Requests --------------------------------------------------------------

const enc = encodeURIComponent;
export const meetingPaths = {
  list: (company: string, from: string, to: string, zone: string) =>
    `/companies/${enc(company)}/meetings?${new URLSearchParams({ from, to, timeZone: zone })}`,
  create: (company: string) => `/companies/${enc(company)}/meetings`,
  one: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}`,
  occurrence: (company: string, meeting: string, occurrence: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/occurrences/${enc(occurrence)}`,
  cancel: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/cancel`,
  rsvp: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/rsvp`,
  start: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/start`,
  ics: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/ics`,
  invite: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/invite`,
};

export interface MeetingForm {
  conversationId: string;
  title: string;
  description: string;
  kind: MeetingKind;
  timeZone: string;
  /** YYYY-MM-DD and HH:MM (not used by an instant meeting). */
  date: string;
  time: string;
  durationMinutes: number;
  reminderMinutes: number;
  inviteeIds: string[];
  frequency: MeetingFrequency;
  interval: number;
  byDay: MeetingWeekday[];
  end: "count" | "until";
  count: number;
  until: string;
  callKind: CallKind;
}

export function emptyMeetingForm(zone: string, date: string): MeetingForm {
  return {
    conversationId: "",
    title: "",
    description: "",
    kind: "one_time",
    timeZone: zone,
    date,
    time: "09:00",
    durationMinutes: 30,
    reminderMinutes: 10,
    inviteeIds: [],
    frequency: "weekly",
    interval: 1,
    byDay: [],
    end: "count",
    count: 10,
    until: "",
    callKind: "video",
  };
}

/** Client-side checks that mirror the server's; the server stays authoritative. */
export function meetingFormProblem(form: MeetingForm): string {
  if (!form.conversationId) return "Choose the conversation the meeting belongs to.";
  if (!form.title.trim() || form.title.length > 200 || /[\r\n]/.test(form.title))
    return "Give the meeting a title of at most 200 characters on one line.";
  if (form.description.length > 2000) return "Keep the description to at most 2000 characters.";
  if (!isValidTimeZone(form.timeZone)) return "Choose a valid time zone.";
  if (form.durationMinutes < 5 || form.durationMinutes > 1440) return "Choose a duration from 5 minutes to 24 hours.";
  if (form.inviteeIds.length > 100) return "A meeting can have at most 100 invitees.";
  if (form.kind === "instant") return "";
  if (!resolveWallTime(`${form.date}T${form.time}`, form.timeZone)) return "Choose a valid date and time.";
  if (form.kind === "recurring") {
    if (form.interval < 1 || form.interval > 30) return "Choose a repeat interval from 1 to 30.";
    if (form.end === "count" && (form.count < 1 || form.count > MAX_MEETING_OCCURRENCES))
      return `A series can have at most ${MAX_MEETING_OCCURRENCES} meetings.`;
    if (form.end === "until" && !(form.until >= form.date)) return "Choose a last date on or after the first meeting.";
    if (form.frequency === "weekly" && form.byDay.length > 0) {
      const day = MEETING_WEEKDAYS[(new Date(`${form.date}T12:00:00Z`).getUTCDay() + 6) % 7];
      if (!form.byDay.includes(day)) return "The first date must fall on one of the chosen weekdays.";
    }
  }
  return "";
}

/** The create request body for form (the retry key is added by the caller). */
export function meetingRequest(form: MeetingForm): Record<string, unknown> {
  const body: Record<string, unknown> = {
    conversationId: form.conversationId,
    title: form.title.trim(),
    description: form.description,
    kind: form.kind,
    timeZone: form.timeZone,
    durationMinutes: form.durationMinutes,
    inviteeIds: [...form.inviteeIds],
  };
  if (form.kind === "instant") {
    body.callKind = form.callKind;
    return body;
  }
  body.localStart = `${form.date}T${form.time}`;
  body.reminderMinutes = form.reminderMinutes;
  if (form.kind === "recurring") {
    const recurrence: MeetingRecurrence = { frequency: form.frequency, interval: form.interval };
    if (form.frequency === "weekly" && form.byDay.length > 0)
      recurrence.byDay = MEETING_WEEKDAYS.filter((d) => form.byDay.includes(d));
    if (form.end === "count") recurrence.count = form.count;
    else recurrence.until = form.until;
    body.recurrence = recurrence;
  }
  return body;
}

// --- Editing ---------------------------------------------------------------

/** An occurrence that started (or has a call) is history and never changes. */
export function occurrenceIsHistory(o: Pick<MeetingOccurrence, "startAt" | "callId">, now: number): boolean {
  return Date.parse(o.startAt) <= now || !!o.callId;
}

/** The next occurrence that has not started (null when none). */
export function nextOccurrence(m: Pick<Meeting, "occurrences">, now: number): MeetingOccurrence | null {
  return m.occurrences.find((o) => o.state === "scheduled" && !occurrenceIsHistory(o, now)) ?? null;
}

/**
 * A time or repeat change of a series that already has history applies to
 * this and following meetings (the server splits the series); "" otherwise.
 */
export function editScopeNote(m: Pick<Meeting, "kind" | "occurrences">, now: number): string {
  if (m.kind !== "recurring" || !m.occurrences.some((o) => occurrenceIsHistory(o, now))) return "";
  const next = nextOccurrence(m, now);
  const from = next ? ` from ${(next.recurrenceLocal || next.localStart).slice(0, 10)}` : "";
  return `Changes to the time or repeat apply to this and following meetings${from}. Earlier meetings stay as they were.`;
}

/** The edit form of meeting m; a running series starts at its next meeting. */
export function meetingEditForm(m: Meeting, now: number): MeetingForm {
  const running = editScopeNote(m, now) !== "";
  const next = running ? nextOccurrence(m, now) : null;
  const start = next ? next.recurrenceLocal || next.localStart : m.localStart;
  const r = m.recurrence;
  return {
    conversationId: m.conversationId,
    title: m.title,
    description: m.description,
    kind: m.kind,
    timeZone: m.timeZone,
    date: start.slice(0, 10),
    time: start.slice(11, 16),
    durationMinutes: m.durationMinutes,
    reminderMinutes: m.reminderMinutes,
    inviteeIds: m.invitees.filter((i) => i.role === "attendee").map((i) => i.userId),
    frequency: r?.frequency ?? "weekly",
    interval: r?.interval ?? 1,
    byDay: [...(r?.byDay ?? [])],
    end: r?.until ? "until" : "count",
    count: r?.count ?? 10,
    until: r?.until ?? "",
    callKind: "video",
  };
}

/**
 * The PATCH body for an edit: expectedVersion plus only what changed from
 * initial (the form as it was opened). An unchanged start of a running series
 * is not sent, so the server continues it from its next meeting.
 */
export function meetingEditRequest(m: Pick<Meeting, "version">, initial: MeetingForm, form: MeetingForm): Record<string, unknown> {
  const body: Record<string, unknown> = { expectedVersion: m.version };
  if (form.title.trim() !== initial.title) body.title = form.title.trim();
  if (form.description !== initial.description) body.description = form.description;
  if (form.timeZone !== initial.timeZone) body.timeZone = form.timeZone;
  if (form.kind !== "instant" && (form.date !== initial.date || form.time !== initial.time)) body.localStart = `${form.date}T${form.time}`;
  if (form.durationMinutes !== initial.durationMinutes) body.durationMinutes = form.durationMinutes;
  if (form.reminderMinutes !== initial.reminderMinutes) body.reminderMinutes = form.reminderMinutes;
  if (form.kind === "recurring") {
    const rule = (f: MeetingForm) => JSON.stringify(meetingRequest(f).recurrence ?? null);
    if (rule(form) !== rule(initial)) body.recurrence = meetingRequest(form).recurrence;
  }
  return body;
}

/** The PATCH body that moves one occurrence (wall time in its own zone). */
export function occurrenceMoveRequest(o: Pick<MeetingOccurrence, "version" | "startAt" | "endAt">, date: string, time: string, durationMinutes?: number) {
  const body: Record<string, unknown> = { expectedVersion: o.version, localStart: `${date}T${time}` };
  const current = Math.round((Date.parse(o.endAt) - Date.parse(o.startAt)) / 60000);
  if (durationMinutes && durationMinutes !== current) body.durationMinutes = durationMinutes;
  return body;
}

/** A refusal that a refresh resolves (the meeting changed meanwhile). */
export function meetingNeedsRefresh(code: string | undefined): boolean {
  return code === "version_conflict" || code === "meeting_superseded";
}

// --- Parsing ---------------------------------------------------------------

const str = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0);
const RESPONSES: readonly string[] = ["needs_action", "accepted", "declined", "tentative"];
const RESOLUTIONS: readonly string[] = ["exact", "gap_shifted", "fold_first"];
const KINDS: readonly string[] = ["instant", "one_time", "recurring"];

export function parseOccurrence(raw: unknown): MeetingOccurrence | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (!str(v.id, 80) || !str(v.meetingId, 80) || !str(v.conversationId, 80)) return null;
  if (!str(v.startAt, 40) || !str(v.endAt, 40) || !Number.isFinite(Date.parse(v.startAt)) || !Number.isFinite(Date.parse(v.endAt)))
    return null;
  if (v.state !== "scheduled" && v.state !== "cancelled") return null;
  const o: MeetingOccurrence = {
    id: v.id,
    meetingId: v.meetingId,
    conversationId: v.conversationId,
    recurrenceLocal: str(v.recurrenceLocal, 16) ? v.recurrenceLocal : "",
    localStart: str(v.localStart, 16) ? v.localStart : "",
    timeZone: str(v.timeZone, 64) ? v.timeZone : "UTC",
    startAt: v.startAt,
    endAt: v.endAt,
    resolution: RESOLUTIONS.includes(v.resolution as string) ? (v.resolution as WallResolution) : "exact",
    state: v.state,
    overridden: v.overridden === true,
    version: int(v.version),
    sequence: int(v.sequence),
  };
  if (RESPONSES.includes(v.response as string)) o.response = v.response as MeetingResponse;
  if (str(v.endedAt, 40) && Number.isFinite(Date.parse(v.endedAt))) o.endedAt = v.endedAt;
  if (str(v.callId, 80)) o.callId = v.callId;
  if (str(v.viewerLocalStart, 16)) o.viewerLocalStart = v.viewerLocalStart;
  if (str(v.viewerLocalEnd, 16)) o.viewerLocalEnd = v.viewerLocalEnd;
  if (str(v.title)) o.title = v.title;
  if (str(v.organizerId, 80)) o.organizerId = v.organizerId;
  if (KINDS.includes(v.kind as string)) o.kind = v.kind as MeetingKind;
  if (v.recurring === true) o.recurring = true;
  if (typeof v.meetingVersion === "number") o.meetingVersion = int(v.meetingVersion);
  if (v.meetingState === "scheduled" || v.meetingState === "cancelled") o.meetingState = v.meetingState;
  if (v.canManage === true) o.canManage = true;
  // A server without the field: canManage implies managing one occurrence.
  if (typeof v.canManageOccurrence === "boolean" ? v.canManageOccurrence : v.canManage === true) o.canManageOccurrence = true;
  return o;
}

export function parseCalendar(raw: unknown): MeetingCalendar {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const occurrences = (Array.isArray(v.occurrences) ? v.occurrences : [])
    .map(parseOccurrence)
    .filter((o): o is MeetingOccurrence => o !== null);
  return { occurrences, timeZone: str(v.timeZone, 64) ? v.timeZone : "UTC", complete: v.complete === true };
}

export function parseMeeting(raw: unknown): Meeting | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (!str(v.id, 80) || !str(v.conversationId, 80) || !str(v.title) || !KINDS.includes(v.kind as string)) return null;
  if (v.state !== "scheduled" && v.state !== "cancelled") return null;
  const invitees = (Array.isArray(v.invitees) ? v.invitees : []).flatMap((raw): MeetingInvitee[] => {
    const i = (raw ?? {}) as Record<string, unknown>;
    if (!str(i.userId, 80) || (i.role !== "organizer" && i.role !== "attendee") || !RESPONSES.includes(i.response as string)) return [];
    return [{ userId: i.userId, role: i.role, response: i.response as MeetingResponse }];
  });
  const rec = v.recurrence as Record<string, unknown> | null;
  const recurrence: MeetingRecurrence | null =
    rec && typeof rec === "object" && ["daily", "weekly", "monthly"].includes(rec.frequency as string)
      ? {
          frequency: rec.frequency as MeetingFrequency,
          interval: int(rec.interval) || 1,
          ...(Array.isArray(rec.byDay) ? { byDay: rec.byDay.filter((d): d is MeetingWeekday => (MEETING_WEEKDAYS as readonly unknown[]).includes(d)) } : {}),
          ...(int(rec.count) > 0 ? { count: int(rec.count) } : {}),
          ...(str(rec.until, 10) ? { until: rec.until } : {}),
        }
      : null;
  const m: Meeting = {
    id: v.id,
    conversationId: v.conversationId,
    organizerId: str(v.organizerId, 80) ? v.organizerId : "",
    title: v.title,
    description: typeof v.description === "string" ? v.description.slice(0, 2000) : "",
    kind: v.kind as MeetingKind,
    timeZone: str(v.timeZone, 64) ? v.timeZone : "UTC",
    localStart: str(v.localStart, 16) ? v.localStart : "",
    durationMinutes: int(v.durationMinutes),
    rrule: typeof v.rrule === "string" ? v.rrule : "",
    recurrence,
    reminderMinutes: typeof v.reminderMinutes === "number" ? int(v.reminderMinutes) : -1,
    state: v.state,
    version: int(v.version),
    sequence: int(v.sequence),
    invitees,
    occurrences: (Array.isArray(v.occurrences) ? v.occurrences : [])
      .map(parseOccurrence)
      .filter((o): o is MeetingOccurrence => o !== null),
    invited: v.invited === true,
    canManage: v.canManage === true,
    canJoin: v.canJoin === true,
  };
  if (RESPONSES.includes(v.myResponse as string)) m.myResponse = v.myResponse as MeetingResponse;
  if (str(v.callId, 80)) m.callId = v.callId;
  if (str(v.previousSeriesId, 80)) m.previousSeriesId = v.previousSeriesId;
  if (str(v.nextSeriesId, 80)) m.nextSeriesId = v.nextSeriesId;
  return m;
}

// --- Labels ----------------------------------------------------------------

export const responseLabels: Record<MeetingResponse, string> = {
  needs_action: "Not answered",
  accepted: "Going",
  declined: "Not going",
  tentative: "Maybe",
};

export function reminderLabel(minutes: number): string {
  if (minutes < 0) return "No reminder";
  if (minutes === 0) return "At start";
  if (minutes === 1440) return "1 day before";
  return `${minutes} min before`;
}

export function recurrenceLabel(r: MeetingRecurrence | null): string {
  if (!r) return "Does not repeat";
  const unit = { daily: "day", weekly: "week", monthly: "month" }[r.frequency];
  const every = r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${unit}s`;
  const days = r.frequency === "weekly" && r.byDay?.length ? ` on ${r.byDay.join(", ")}` : "";
  const end = r.count ? `, ${r.count} times` : r.until ? `, until ${r.until}` : "";
  return every + days + end;
}

/** Explains a server refusal in the scheduler's words. */
export function meetingErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "version_conflict":
      return "This meeting changed since you opened it. Reload it and try again.";
    case "meeting_cancelled":
      return "This meeting was cancelled.";
    case "meeting_started":
      return "This meeting already started and can no longer be changed.";
    case "meeting_not_open":
      return "You can join from 15 minutes before the start until the end.";
    case "calls_unconfigured":
      return "Calling is not configured on this server.";
    case "meeting_superseded":
      return "This series was changed from a later date on. Refresh to open the current series.";
    case "room_call_busy":
      return "A call is already in progress in this room. Start the meeting from that call, or wait until it ends.";
    default:
      return fallback;
  }
}

// --- Scoped store: unsent schedule forms and their retry keys ---------------
//
// A create that failed on the network is retried with the same retry key, so
// the server never makes two meetings. The kept form holds titles and
// invitees of the signed-in company, so it is a scoped store (T018):
// registered as "meeting_drafts" in scopeStores.ts and cleared on every reset.

interface MeetingDraft {
  form: MeetingForm;
  retryKey: string;
  fingerprint: string;
}
const drafts = new Map<string, MeetingDraft>();

export function meetingDraftKey(scope: { companyId: string; userId: string }): string {
  return `${scope.companyId}:${scope.userId}`;
}

/** The retry key for submitting form: reused while the same form is retried. */
export function meetingRetryKey(key: string, form: MeetingForm, fresh: () => string): string {
  const fingerprint = JSON.stringify(meetingRequest(form));
  const prior = drafts.get(key);
  if (prior && prior.fingerprint === fingerprint) return prior.retryKey;
  const retryKey = fresh();
  drafts.set(key, { form: { ...form, inviteeIds: [...form.inviteeIds], byDay: [...form.byDay] }, retryKey, fingerprint });
  return retryKey;
}
export function recallMeetingDraft(key: string): MeetingForm | null {
  return drafts.get(key)?.form ?? null;
}
/** Forget the draft after the server confirmed the meeting. */
export function forgetMeetingDraft(key: string) {
  drafts.delete(key);
}
export function clearMeetingDrafts() {
  drafts.clear();
}
export function meetingDraftCount() {
  return drafts.size;
}
