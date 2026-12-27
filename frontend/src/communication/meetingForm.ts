// What the forms for a meeting say: which field is wrong, how long, when, and in which time zone.
import {
  MEETING_INVITE_LIMIT,
  emptyMeetingForm,
  meetingFormProblem,
  meetingScheduleProblem,
  wallTimeIn,
  type MeetingForm,
} from '../../../shared/communication/meetings';
import { meetingTimes } from '../../../shared/communication/meetingList';
import { monthLabel, weekdayName } from '../../../shared/dayNames';

export const MEETING_LENGTHS = [15, 30, 45, 60, 90, 120] as const;

/** 90 → "1 hour 30 minutes" */
export function lengthLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours} ${hours === 1 ? 'hour' : 'hours'}`, rest && `${rest} minutes`].filter(Boolean).join(' ');
}

export type MeetingFormField = 'people' | 'title' | 'when' | 'length' | 'repeat' | 'repeatEnd' | 'zone' | 'description';
export type MeetingFormIssues = Partial<Record<MeetingFormField, string>>;

/** The server counts bytes. Nobody has to know what a byte is. */
const plain = (problem: string, what: string) => (problem.includes('bytes') ? `This ${what} is too long. Shorten it.` : problem);

/** The order on the page: the first wrong field gets the cursor. */
export const FIELD_ORDER: readonly MeetingFormField[] = ['title', 'people', 'when', 'length', 'repeat', 'repeatEnd', 'description', 'zone'];

/**
 * Every wrong field with its words. The rules are those of the shared form, asked for one field at a time: all other
 * fields come from a form that is right.
 *
 * @param past an old series may have started long ago
 */
export function scheduleIssues(form: MeetingForm, { now = Date.now(), past = false } = {}): MeetingFormIssues {
  const right: MeetingForm = { ...emptyMeetingForm('UTC', '2099-01-01', now), conversationId: 'x', title: 'x', kind: 'one_time' };
  const ask = (patch: Partial<MeetingForm>) =>
    past ? meetingFormProblem({ ...right, ...patch }) : meetingScheduleProblem({ ...right, ...patch }, now);
  const planned = form.kind !== 'instant';
  const zone = ask({ timeZone: form.timeZone });
  const at = { date: form.date, time: form.time, ...(zone ? {} : { timeZone: form.timeZone }) };
  const when = planned ? ask(at) : '';
  const repeating = form.kind === 'recurring' && !when;
  const rule = { ...at, kind: 'recurring' as const, frequency: form.frequency, interval: form.interval, byDay: form.byDay };
  const repeat = repeating ? ask(rule) : '';
  const found: MeetingFormIssues = {
    title: form.title.trim() ? plain(ask({ title: form.title }), 'title') : 'Give the meeting a title.',
    description: plain(ask({ description: form.description }), 'description'),
    zone,
    length: ask({ durationMinutes: form.durationMinutes }),
    when,
    repeat,
    // Only when the rest of the rule is right, so that the words stand at the field that is wrong
    repeatEnd: repeating && !repeat ? ask({ ...rule, end: form.end, count: form.count, until: form.until }) : '',
    people: form.inviteeIds.length > MEETING_INVITE_LIMIT ? `A meeting can have at most ${MEETING_INVITE_LIMIT} invited people.` : '',
  };
  return Object.fromEntries(Object.entries(found).filter(([, text]) => text));
}

export const endOf = (start: number, minutes: number | string) => (/^\d+$/.test(String(minutes)) ? start + Math.min(Number(minutes), 1440) * 60_000 : start);

const sameZone = (a: string, b: string) => {
  const offset = (zone: string) => {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(0).find(({ type }) => type === 'timeZoneName')?.value;
    } catch {
      return zone;
    }
  };
  return a === b || offset(a) === offset(b);
};

/** "Sunday, 27 December 2026, 2:00 to 2:30 pm". With another zone in the form it says whose time this is. */
export function whenLabel(start: number, end: number, zone: string, formZone = zone): string {
  const local = wallTimeIn(start, zone).slice(0, 10);
  const day = `${weekdayName(local)}, ${Number(local.slice(8))} ${monthLabel(local)}`;
  const times = { startAt: new Date(start).toISOString(), endAt: new Date(end).toISOString() };
  return `${day}, ${meetingTimes(times, zone, local)}${sameZone(zone, formZone) ? '' : ' in your own time'}`;
}

/** "India Standard Time, Kolkata". The names come from the browser. */
export function timeZoneLabel(zone: string): string {
  // Browsers still give the old name of this city
  const city = zone.split('/').at(-1)!.replaceAll('_', ' ').replace(/^Calcutta$/, 'Kolkata');
  try {
    const name = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(0).find(({ type }) => type === 'timeZoneName')?.value ?? '';
    return name && name !== city ? `${city}, ${name}` : city;
  } catch {
    return zone;
  }
}

let all: { value: string; label: string }[] | undefined;
/** All time zones by the name of their city. The chosen one is always in the list, also under an old name. */
export function timeZoneChoices(chosen: string): { value: string; label: string }[] {
  const zones = (Intl as { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf;
  all ??= (zones?.('timeZone') ?? []).map((value) => ({ value, label: timeZoneLabel(value) })).sort((a, b) => a.label.localeCompare(b.label));
  return all.some(({ value }) => value === chosen) ? all : [{ value: chosen, label: timeZoneLabel(chosen) }, ...all];
}
