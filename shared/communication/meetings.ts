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
import { conversationDisplayName } from "./identity";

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
/** A meeting holds up to 500 people: the organizer and everybody invited. From the 51st on they listen first. */
export const MEETING_MAX_PEOPLE = 500;
export const MEETING_INVITE_LIMIT = MEETING_MAX_PEOPLE - 1;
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
  /** Time the host ended this occurrence for everyone. */
  endedAt?: string;
  resolution: WallResolution;
  state: "scheduled" | "cancelled";
  overridden: boolean;
  version: number;
  sequence: number;
  response?: MeetingResponse;
  callId?: string;
  callIds?: string[];
  callKind?: CallKind;
  status?: "scheduled" | "ongoing" | "ended" | "cancelled";
  canJoin?: boolean;
  canRsvp?: boolean;
  /** How many people are invited (lists only). */
  invitedCount?: number;
  capacity?: number;
  viewerLocalStart?: string;
  viewerLocalEnd?: string;
  title?: string;
  organizerId?: string;
  kind?: MeetingKind;
  recurring?: boolean;
  meetingVersion?: number;
  meetingState?: MeetingState;
  canManage?: boolean;
  canTakeOver?: boolean;
  /** The organizer may move, cancel or answer this one occurrence, also in a series a split ended. */
  canManageOccurrence?: boolean;
  /** What each invited person answered for this date. Only on the date asked for with meetingPaths.one. */
  answers?: { userId: string; response: MeetingResponse }[];
}

export interface MeetingInvitee {
  userId: string;
  role: "organizer" | "attendee";
  response: MeetingResponse;
}

/** Disambiguate equal names using identifiers already available to the viewer. */
export function meetingPersonLabels(people: readonly { id: string; name: string; employeeId?: string }[]): Map<string, string> {
  const byName = new Map<string, number>();
  for (const person of people) {
    const key = person.name.trim().toLocaleLowerCase();
    byName.set(key, (byName.get(key) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const person of people) {
    const duplicate = (byName.get(person.name.trim().toLocaleLowerCase()) ?? 0) > 1;
    const identifier = person.employeeId?.trim() || person.id;
    labels.set(person.id, duplicate ? `${person.name} · ${identifier}` : person.name);
  }
  return labels;
}

export interface MeetingRoom {
  id: string;
  title: string;
  kind: string;
  public?: boolean;
  peerId?: string;
  peerName?: string;
}

export function meetingRoomLabels(rooms: readonly MeetingRoom[], people: readonly { id: string; name: string; employeeId?: string }[] = []) {
  return meetingPersonLabels(rooms.map((room) => {
    const peer = people.find((person) => person.id === room.peerId);
    const name = conversationDisplayName(room, people) || "Conversation";
    const identifier = peer?.employeeId || room.peerId || room.id;
    const unknown = room.kind === "dm" && !room.peerName && !peer?.name;
    return { id: room.id, name: unknown ? `${name} · ${identifier}` : name, employeeId: identifier };
  }));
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
  canTakeOver?: boolean;
  canJoin: boolean;
  /** The meeting is written down when the company has minutes on. Left out by a server that knows no minutes. */
  takeMinutes?: boolean;
  callId?: string;
  callKind?: CallKind;
  capacity?: number;
  /** A "this and following" edit split the series: the one it continues. */
  previousSeriesId?: string;
  /** This series ended at an edit and continues as this series. */
  nextSeriesId?: string;
}

export interface MeetingCalendar {
  occurrences: MeetingOccurrence[];
  timeZone: string;
  complete: boolean;
  nextCursor?: string;
  capacity?: number;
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
  const formatDay = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short" });
  const startLocal = wallTimeIn(start, zone);
  const endLocal = wallTimeIn(end, zone);
  const endDay = startLocal.slice(0, 10) !== endLocal.slice(0, 10) ? `${formatDay.format(end)}, ` : "";
  return `${formatDay.format(start)}, ${startLocal.slice(11)}–${endDay}${endLocal.slice(11)}`;
}

/** Show the organizer's local time only if the civil dates or times differ. */
export function organizerTimeLabel(o: Pick<MeetingOccurrence, "startAt" | "endAt" | "timeZone">, viewerZone: string): string {
  const start = Date.parse(o.startAt);
  const end = Date.parse(o.endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || !isValidTimeZone(o.timeZone) || !isValidTimeZone(viewerZone)) return "";
  if (wallTimeIn(start, o.timeZone) === wallTimeIn(start, viewerZone) && wallTimeIn(end, o.timeZone) === wallTimeIn(end, viewerZone)) return "";
  return `${occurrenceLabel(o, o.timeZone)} ${o.timeZone}`;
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

type OccurrenceTiming = Pick<MeetingOccurrence, "startAt" | "endAt" | "state" | "endedAt" | "meetingState" | "canRsvp">;

/** A recorded end or elapsed date remains history if its series is later cancelled. */
export function occurrenceStatus(o: OccurrenceTiming, now = Date.now()): "scheduled" | "ended" | "cancelled" {
  if (o.state === "cancelled") return "cancelled";
  if (o.endedAt || Date.parse(o.endAt) <= now) return "ended";
  return o.meetingState === "cancelled" ? "cancelled" : "scheduled";
}

export function canRespondToOccurrence(o: OccurrenceTiming, now = Date.now()): boolean {
  return o.canRsvp !== false && occurrenceStatus(o, now) === "scheduled" && Number.isFinite(Date.parse(o.endAt));
}

/** Join is offered from 15 minutes before the start until the effective end. */
export function canJoinNow(o: OccurrenceTiming, now = Date.now()): boolean {
  const start = Date.parse(o.startAt);
  const end = Date.parse(o.endAt);
  return canRespondToOccurrence(o, now) && Number.isFinite(start) && now >= start - MEETING_JOIN_LEAD_MS && now < end;
}

/** Next timestamp at which join eligibility changes, for open reminder views. */
export function nextMeetingBoundary(o: OccurrenceTiming, now = Date.now()): number | null {
  if (occurrenceStatus(o, now) !== "scheduled") return null;
  const lead = Date.parse(o.startAt) - MEETING_JOIN_LEAD_MS;
  const end = Date.parse(o.endAt);
  return [lead, end].filter((at) => Number.isFinite(at) && at > now).sort((a, b) => a - b)[0] ?? null;
}

/** Match the server's civil-date recurrence expansion (including skipped month dates). */
export function meetingRecurrencePreview(form: MeetingForm): string {
  if (form.kind !== "recurring" || meetingFormProblem(form)) return "";
  const interval = Number(form.interval), requested = Number(form.count);
  const start = Date.parse(form.date + "T00:00:00Z");
  if (!Number.isFinite(start)) return "";
  const first = new Date(start), firstWeekday = (first.getUTCDay() + 6) % 7;
  const weekdays = form.byDay.length ? form.byDay : [MEETING_WEEKDAYS[firstWeekday]];
  const until = form.end === "until" ? Date.parse(form.until + "T00:00:00Z") : Infinity;
  let count = 0;
  let last = "";
  for (let day = 0; day <= 731; day++) {
    const instant = start + day * DAY_MS;
    if (instant > until) break;
    const date = new Date(instant);
    const months = (date.getUTCFullYear() - first.getUTCFullYear()) * 12 + date.getUTCMonth() - first.getUTCMonth();
    const matches = form.frequency === "daily" ? day % interval === 0
      : form.frequency === "weekly" ? Math.floor((day + firstWeekday) / 7) % interval === 0 &&
        weekdays.includes(MEETING_WEEKDAYS[(date.getUTCDay() + 6) % 7])
      : months % interval === 0 && date.getUTCDate() === first.getUTCDate();
    if (!matches) continue;
    last = date.toISOString().slice(0, 10);
    count++;
    if (count > MAX_MEETING_OCCURRENCES) return "A series can have at most 200 meetings.";
    if (form.end === "count" && count === requested) break;
  }
  if (form.end === "count" && count !== requested) return "These meetings do not fit within the two-year limit.";
  return last ? `${count} meeting${count === 1 ? "" : "s"} · Last date ${last}` : "";
}

// --- Requests --------------------------------------------------------------

const enc = encodeURIComponent;
export const meetingPaths = {
  list: (company: string, from: string, to: string, zone: string, cursor?: string) =>
    `/companies/${enc(company)}/meetings?${new URLSearchParams({ from, to, timeZone: zone, ...(cursor ? { cursor } : {}) })}`,
  create: (company: string) => `/companies/${enc(company)}/meetings`,
  /** With occurrence, that date also carries everybody's answers; zone is only for that form. */
  one: (company: string, meeting: string, occurrence?: string, zone?: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}` +
    (occurrence ? `?${new URLSearchParams({ occurrenceId: occurrence, ...(zone ? { timeZone: zone } : {}) })}` : ""),
  occurrence: (company: string, meeting: string, occurrence: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/occurrences/${enc(occurrence)}`,
  cancel: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/cancel`,
  rsvp: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/rsvp`,
  start: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/start`,
  ics: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/ics`,
  invite: (company: string, meeting: string) => `/companies/${enc(company)}/meetings/${enc(meeting)}/invite`,
  invitation: (company: string, conversation: string, message: string) =>
    `/companies/${enc(company)}/conversations/${enc(conversation)}/messages/${enc(message)}/meeting-invitation`,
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
  /** Keep the literal input (including blank and invalid pastes) until submission. */
  durationMinutes: number | string;
  reminderMinutes: number;
  inviteeIds: string[];
  frequency: MeetingFrequency;
  interval: number | string;
  byDay: MeetingWeekday[];
  end: "count" | "until";
  count: number | string;
  until: string;
  callKind: CallKind;
  /** Left out counts as true, as on the server. */
  takeMinutes?: boolean;
}

export function emptyMeetingForm(zone: string, date: string, now = Date.now()): MeetingForm {
  let time = "09:00";
  if (isValidTimeZone(zone) && date <= wallTimeIn(now, zone).slice(0, 10)) {
    // Round in the chosen civil zone. Skip ambiguous times whose first
    // occurrence is already past, so the preview agrees with the server.
    const local = parseWallTime(wallTimeIn(now, zone))!;
    const quarter = 15 * 60_000;
    let next = (Math.floor(local / quarter) + 1) * quarter;
    while (true) {
      const wall = new Date(next).toISOString().slice(0, 16);
      if (resolveWallTime(wall, zone)!.ms > now) {
        date = wall.slice(0, 10);
        time = wall.slice(11);
        break;
      }
      next += quarter;
    }
  }
  return {
    conversationId: "",
    title: "",
    description: "",
    kind: "one_time",
    timeZone: zone,
    date,
    time,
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
    takeMinutes: true,
  };
}

function wholeNumberInRange(value: number | string, min: number, max: number) {
  return /^\d+$/.test(String(value)) && Number(value) >= min && Number(value) <= max;
}

export function meetingDurationProblem(value: number | string): string {
  return wholeNumberInRange(value, 5, 1440) ? "" : "Enter a duration of 5 to 1440 whole minutes.";
}

/** Client-side checks that mirror the server's; the server stays authoritative. */
export function meetingFormProblem(form: MeetingForm): string {
  if (!form.conversationId) return "Choose the conversation the meeting belongs to.";
  const encoder = new TextEncoder();
  if (!form.title.trim() || /[\r\n]/.test(form.title)) return "Give the meeting a title on one line.";
  if (encoder.encode(form.title.trim()).length > 200) return "Shorten the title to 200 UTF-8 bytes or fewer.";
  if (encoder.encode(form.description).length > 2000) return "Shorten the description to 2000 UTF-8 bytes or fewer.";
  if (!isValidTimeZone(form.timeZone)) return "Choose a valid time zone.";
  const durationProblem = meetingDurationProblem(form.durationMinutes);
  if (durationProblem) return durationProblem;
  if (form.inviteeIds.length > MEETING_INVITE_LIMIT) return `A meeting can have at most ${MEETING_INVITE_LIMIT} invitees.`;
  if (form.kind === "instant") return "";
  if (!resolveWallTime(`${form.date}T${form.time}`, form.timeZone)) return "Choose a valid date and time.";
  if (form.kind === "recurring") {
    if (!wholeNumberInRange(form.interval, 1, 30)) return "Enter a whole repeat interval from 1 to 30.";
    if (form.end === "count" && !wholeNumberInRange(form.count, 1, MAX_MEETING_OCCURRENCES))
      return `Enter a whole number of meetings from 1 to ${MAX_MEETING_OCCURRENCES}.`;
    if (form.end === "until") {
      const last = parseWallTime(`${form.until}T00:00`);
      const first = parseWallTime(`${form.date}T00:00`);
      if (last === null || first === null || last < first) return "Choose a last date on or after the first meeting.";
      if (last - first > 731 * DAY_MS) return "Choose a last date within two years.";
    }
    if (form.frequency === "weekly" && form.byDay.length > 0) {
      const day = MEETING_WEEKDAYS[(new Date(`${form.date}T12:00:00Z`).getUTCDay() + 6) % 7];
      if (!form.byDay.includes(day)) return "The first date must fall on one of the chosen weekdays.";
    }
  }
  return "";
}

/** Creating is distinct from editing an existing series, whose first date may be historical. */
export function meetingScheduleProblem(form: MeetingForm, now = Date.now()): string {
  const problem = meetingFormProblem(form);
  if (problem || form.kind === "instant") return problem;
  return resolveWallTime(`${form.date}T${form.time}`, form.timeZone)!.ms <= now
    ? "Choose a start time in the future."
    : "";
}

/** The create request body for form (the retry key is added by the caller). */
export function meetingRequest(form: MeetingForm): Record<string, unknown> {
  const body: Record<string, unknown> = {
    conversationId: form.conversationId,
    title: form.title.trim(),
    description: form.description,
    kind: form.kind,
    timeZone: form.timeZone,
    durationMinutes: Number(form.durationMinutes),
    inviteeIds: [...form.inviteeIds],
    ...(form.kind === "instant" || form.callKind === "audio" ? { callKind: form.callKind } : {}),
    // On is the default of the server, so an older server never sees the field
    ...(form.takeMinutes === false ? { takeMinutes: false } : {}),
  };
  if (form.kind === "instant") {
    return body;
  }
  body.localStart = `${form.date}T${form.time}`;
  body.reminderMinutes = form.reminderMinutes;
  if (form.kind === "recurring") {
    const recurrence: MeetingRecurrence = { frequency: form.frequency, interval: Number(form.interval) };
    if (form.frequency === "weekly" && form.byDay.length > 0)
      recurrence.byDay = MEETING_WEEKDAYS.filter((d) => form.byDay.includes(d));
    if (form.end === "count") recurrence.count = Number(form.count);
    else recurrence.until = form.until;
    body.recurrence = recurrence;
  }
  return body;
}

// --- Editing ---------------------------------------------------------------

/** An occurrence that started (or has a call) is history and never changes. */
export function occurrenceIsHistory(o: Pick<MeetingOccurrence, "startAt" | "callId" | "endedAt">, now: number): boolean {
  return Date.parse(o.startAt) <= now || !!o.callId || !!o.endedAt;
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
    callKind: m.callKind ?? "video",
    takeMinutes: m.takeMinutes ?? true,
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
  if (Number(form.durationMinutes) !== Number(initial.durationMinutes)) body.durationMinutes = Number(form.durationMinutes);
  if (form.reminderMinutes !== initial.reminderMinutes) body.reminderMinutes = form.reminderMinutes;
  if (JSON.stringify([...form.inviteeIds].sort()) !== JSON.stringify([...initial.inviteeIds].sort())) body.inviteeIds = [...form.inviteeIds];
  if ((form.takeMinutes ?? true) !== (initial.takeMinutes ?? true)) body.takeMinutes = form.takeMinutes ?? true;
  if (form.kind === "recurring") {
    const rule = (f: MeetingForm) => JSON.stringify(meetingRequest(f).recurrence ?? null);
    if (rule(form) !== rule(initial)) body.recurrence = meetingRequest(form).recurrence;
  }
  return body;
}

/** Use the known dates for an unchanged series and account for dates retained by a split. */
export function editRecurrencePreview(meeting: Meeting, initial: MeetingForm, form: MeetingForm, now: number): string {
  const history = meeting.occurrences.filter((o) => occurrenceIsHistory(o, now));
  if (form.kind !== "recurring" || !history.length) return meetingRecurrencePreview(form);
  if (meetingFormProblem(form)) return "";
  const patch = meetingEditRequest(meeting, initial, form);
  if (!patch.localStart && !patch.timeZone && !patch.recurrence && !patch.durationMinutes) {
    const dates = meeting.occurrences.map((o) => o.recurrenceLocal.slice(0, 10)).filter(Boolean).sort();
    return dates.length ? `${dates.length} dates · Last date ${dates.at(-1)}` : "";
  }
  const cutoff = Math.max(now, ...history.map((o) => Math.max(Date.parse(o.startAt), resolveWallTime(o.recurrenceLocal, meeting.timeZone)?.ms ?? -Infinity)));
  const held = new Set(history.map((o) => o.id));
  const kept = meeting.occurrences.filter((o) => !held.has(o.id) && (resolveWallTime(o.recurrenceLocal, meeting.timeZone)?.ms ?? Infinity) <= cutoff);
  const remaining = Number(form.count) - history.length - kept.length;
  if (form.end === "count" && remaining < 1) return `This series already has ${history.length + kept.length} retained dates. Choose a greater number of meetings.`;
  const patternChanged = initial.frequency !== form.frequency || Number(initial.interval) !== Number(form.interval) ||
    [...initial.byDay].sort().join() !== [...form.byDay].sort().join();
  if (!patch.localStart && (patternChanged || patch.timeZone)) {
    return "The next date follows the revised repeat rule and the original series start. Choose a new first date to preview the changed series.";
  }
  const next = !patch.localStart ? meeting.occurrences.map((o) => o.recurrenceLocal).filter((slot) => (resolveWallTime(slot, meeting.timeZone)?.ms ?? -Infinity) > cutoff).sort()[0] : undefined;
  return meetingRecurrencePreview({ ...form, count: remaining, ...(next ? { date: next.slice(0, 10), time: next.slice(11, 16) } : {}) });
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
  if (Array.isArray(v.callIds)) o.callIds = v.callIds.filter((id): id is string => str(id, 80));
  if (v.callKind === "video" || v.callKind === "audio") o.callKind = v.callKind;
  if (v.status === "scheduled" || v.status === "ongoing" || v.status === "ended" || v.status === "cancelled") o.status = v.status;
  if (typeof v.canJoin === "boolean") o.canJoin = v.canJoin;
  if (int(v.invitedCount) > 0) o.invitedCount = int(v.invitedCount);
  if (typeof v.canRsvp === "boolean") o.canRsvp = v.canRsvp;
  if (int(v.capacity) > 0) o.capacity = int(v.capacity);
  if (str(v.viewerLocalStart, 16)) o.viewerLocalStart = v.viewerLocalStart;
  if (str(v.viewerLocalEnd, 16)) o.viewerLocalEnd = v.viewerLocalEnd;
  if (str(v.title)) o.title = v.title;
  if (str(v.organizerId, 80)) o.organizerId = v.organizerId;
  if (KINDS.includes(v.kind as string)) o.kind = v.kind as MeetingKind;
  if (v.recurring === true) o.recurring = true;
  if (typeof v.meetingVersion === "number") o.meetingVersion = int(v.meetingVersion);
  if (v.meetingState === "scheduled" || v.meetingState === "cancelled") o.meetingState = v.meetingState;
  if (v.canManage === true) o.canManage = true;
  if (v.canTakeOver === true) o.canTakeOver = true;
  // A server without the field: canManage implies managing one occurrence.
  if (typeof v.canManageOccurrence === "boolean") o.canManageOccurrence = v.canManageOccurrence;
  else if (v.canManage === true) o.canManageOccurrence = true;
  if (Array.isArray(v.answers))
    o.answers = v.answers.flatMap((raw) => {
      const a = (raw ?? {}) as Record<string, unknown>;
      return str(a.userId, 80) && RESPONSES.includes(a.response as string) ? [{ userId: a.userId, response: a.response as MeetingResponse }] : [];
    });
  return o;
}

export function parseCalendar(raw: unknown): MeetingCalendar {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const occurrences = (Array.isArray(v.occurrences) ? v.occurrences : [])
    .map(parseOccurrence)
    .filter((o): o is MeetingOccurrence => o !== null);
  return { occurrences, timeZone: str(v.timeZone, 64) ? v.timeZone : "UTC", complete: v.complete === true,
    ...(str(v.nextCursor, 2048) ? { nextCursor: v.nextCursor } : {}),
    ...(int(v.capacity) > 0 ? { capacity: int(v.capacity) } : {}) };
}

/** Read all pages of a date range, including older servers with a bounded-list response. */
export async function loadMeetingCalendar(company: string, from: string, to: string, zone: string, read: (path: string) => Promise<unknown>): Promise<MeetingCalendar> {
  const rows = new Map<string, MeetingOccurrence>();
  let capacity: number | undefined;
  let complete = true;
  async function range(first: string, last: string): Promise<void> {
    let cursor: string | undefined;
    const seen = new Set<string>();
    do {
      let page: MeetingCalendar;
      try {
        page = parseCalendar(await read(meetingPaths.list(company, first, last, zone, cursor)));
      } catch (error) {
        if (cursor || first >= last || (error as { code?: string })?.code !== "range_too_large") throw error;
        const days = Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS);
        const middle = shiftCivilDate(first, Math.floor(days / 2));
        await range(first, middle);
        await range(shiftCivilDate(middle, 1), last);
        return;
      }
      capacity = page.capacity ?? capacity;
      for (const row of page.occurrences) rows.set(row.id, row);
      if (!page.nextCursor) {
        complete = complete && page.complete;
        return;
      }
      if (seen.has(page.nextCursor)) throw new Error("The calendar could not finish loading. Retry.");
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
    } while (cursor);
  }
  await range(from, to);
  return { occurrences: [...rows.values()].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt) || a.id.localeCompare(b.id)), timeZone: zone, complete, capacity };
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
    canTakeOver: v.canTakeOver === true,
    canJoin: v.canJoin === true,
  };
  if (RESPONSES.includes(v.myResponse as string)) m.myResponse = v.myResponse as MeetingResponse;
  if (str(v.callId, 80)) m.callId = v.callId;
  if (v.callKind === "video" || v.callKind === "audio") m.callKind = v.callKind;
  if (int(v.capacity) > 0) m.capacity = int(v.capacity);
  if (typeof v.takeMinutes === "boolean") m.takeMinutes = v.takeMinutes;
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
    case "meeting_ended":
      return "This meeting has ended.";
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
    case "meeting_full":
      return "This meeting is full. You can join when the host makes room.";
    case "meeting_locked":
      return "The host locked this meeting. Nobody new can join.";
    case "meeting_lobby_waiting":
      return "You are in the lobby. The host will let you in.";
    case "meeting_removed":
      return "A host removed you from this meeting.";
    case "participant_ineligible":
      return "This person cannot host calls in this room.";
    case "participant_not_present":
      return "This person is not in the meeting.";
    case "host_present":
      return "The host is still here. Ask them to hand over.";
    case "cohost_present":
      return "A co-host is in the call and can take over as host.";
    case "claimer_not_present":
      return "Join the call first, then take over as host.";
    case "claim_not_allowed":
    case "takeover_not_allowed":
      return "Only a co-host or a room admin can take over.";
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
  const retryKey = prior?.fingerprint === fingerprint ? prior.retryKey : fresh();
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
