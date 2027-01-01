// The words of the web guest page: one table from an answer of the server to
// the page the guest reads. An answer nobody planned gets the general page,
// so the guest never sees an empty screen or a raw server text.
import {
  Ban,
  Clock4,
  Hourglass,
  Link2Off,
  Lock,
  LogOut,
  PhoneOff,
  TriangleAlert,
  UserMinus,
  UserX,
  Users,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { GuestRequestError } from '../../../shared/communication/meetingGuests';

export type GuestAnswerKey =
  | 'early'
  | 'locked'
  | 'full'
  | 'noAnswer'
  | 'expired'
  | 'openLink'
  | 'rejected'
  | 'removed'
  | 'blocked'
  | 'meetingEnded'
  | 'cancelled'
  | 'left'
  | 'accessEnded'
  | 'tooManyTries'
  | 'serviceDown'
  | 'noCalls'
  | 'offline'
  | 'unknown';

export interface GuestAnswerPage {
  icon: LucideIcon;
  /** Red badge: the host said no. */
  stop?: boolean;
  title: string;
  text: string;
  /** The orange button. It is shown only when the page can really do it. */
  action?: string;
}

export const GUEST_ANSWERS: Record<GuestAnswerKey, GuestAnswerPage> = {
  early: { icon: Clock4, title: 'The meeting has not started', text: 'This meeting opens 15 minutes before it starts.', action: 'Check again' },
  locked: { icon: Lock, title: 'The meeting is locked', text: 'The host has stopped new people from joining.', action: 'Try again' },
  full: { icon: Users, title: 'This meeting is full', text: 'There is no room for more people right now.', action: 'Try again' },
  noAnswer: { icon: Hourglass, title: 'Nobody has answered yet', text: 'The host may be busy. You keep your place, and this page changes by itself.', action: 'Ask again' },
  expired: { icon: Link2Off, title: 'This link no longer works', text: 'Ask the person who sent it for a new one.' },
  openLink: { icon: Link2Off, title: 'Open your meeting link again', text: 'This page needs the link from your invitation.' },
  rejected: { icon: UserX, stop: true, title: 'The host did not let you in', text: 'Contact the person who sent you the link.', action: 'Ask again' },
  removed: { icon: UserMinus, stop: true, title: 'You were removed from the meeting', text: 'The host must let you back in.', action: 'Ask to come back' },
  blocked: { icon: Ban, stop: true, title: 'You cannot join this meeting', text: 'The host said no twice. Contact the person who sent you the link.' },
  meetingEnded: { icon: PhoneOff, title: 'The meeting has ended', text: 'You can close this page.' },
  cancelled: { icon: PhoneOff, title: 'The meeting was cancelled', text: 'Ask the person who sent you the link if there is a new date.' },
  left: { icon: LogOut, title: 'You left the meeting', text: 'You can close this page.', action: 'Join again' },
  accessEnded: { icon: Link2Off, title: 'Your access to this meeting has ended', text: 'Ask the host if you want to come back.' },
  tooManyTries: { icon: Hourglass, title: 'Too many tries', text: 'Too many people are trying from this network. This page will check again when it can.', action: 'Try again' },
  serviceDown: { icon: PhoneOff, title: 'The call service is not answering', text: 'Wait a moment, then try again.', action: 'Try again' },
  noCalls: { icon: PhoneOff, title: 'Calls are not available', text: 'Contact the person who sent you the link.' },
  offline: { icon: WifiOff, title: 'No connection', text: 'Check your internet. This page tries again by itself.', action: 'Try again' },
  unknown: { icon: TriangleAlert, title: 'This did not work', text: 'Try again. If it does not help, contact the person who sent you the link.', action: 'Try again' },
};

const CODES: Record<string, GuestAnswerKey> = {
  network: 'offline',
  invite_unavailable: 'expired',
  guests_off: 'expired',
  meeting_not_open: 'early',
  meeting_locked: 'locked',
  lobby_full: 'full',
  meeting_full: 'full',
  too_many_attempts: 'tooManyTries',
  guest_entry_busy: 'tooManyTries',
  guest_blocked: 'blocked',
  guest_unauthenticated: 'openLink',
  guest_session_ended: 'accessEnded',
  guest_not_allowed: 'accessEnded',
  meeting_ended: 'meetingEnded',
  meeting_cancelled: 'cancelled',
  call_provider_unavailable: 'serviceDown',
  calls_unconfigured: 'noCalls',
};

/** The page for a refusal. The reason, when the server tells it, wins over the code. */
export function guestAnswerFor(e: unknown): GuestAnswerKey {
  if (!(e instanceof GuestRequestError)) return 'unknown';
  if (e.ended) {
    if (e.ended.blocked) return 'blocked';
    switch (e.ended.reason) {
      case 'rejected':
        return 'rejected';
      case 'removed':
        return 'removed';
      case 'link_stopped':
        return 'expired';
      case 'meeting_ended':
        return 'meetingEnded';
      case 'meeting_cancelled':
        return 'cancelled';
      default:
        return 'accessEnded';
    }
  }
  if (Object.hasOwn(CODES, e.code)) return CODES[e.code];
  if (e.status === 429) return 'tooManyTries';
  if (e.status === 401) return 'accessEnded';
  return e.status >= 502 && e.status <= 504 ? 'serviceDown' : 'unknown';
}

/** The words on the page: those of the server, unless it broke or gave none. The guest never reads "Request failed (500)." */
export const guestErrorWords = (e: unknown, fallback: string) =>
  e instanceof GuestRequestError && e.code !== 'request_failed' && e.status !== 500 ? e.message : fallback;

/** Refusals of the call that end by themselves: the page waits and tries again. */
export type GuestWait = '' | 'host' | 'ready' | 'network';
const WAITS: Record<string, GuestWait> = {
  network: 'network',
  meeting_host_absent: 'host',
  meeting_not_started: 'host',
  guest_not_admitted: 'host',
  captions_no_guests: 'ready',
  recording_no_guests: 'ready',
};

export function guestWaitFor(e: unknown): GuestWait {
  return e instanceof GuestRequestError && Object.hasOwn(WAITS, e.code) ? WAITS[e.code] : '';
}

// --- Time -------------------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

function clock(d: Date) {
  // Newer browsers put a narrow space before AM and PM.
  const [time, half = ''] = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).split(/\s/);
  return { time, half: half.toLowerCase() };
}

function dayWord(d: Date, now: Date) {
  const days = Math.round((dayStart(d) - dayStart(now)) / DAY);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "Today, 4:30 to 5:00 pm", in the time of the guest's own device. */
export function guestMeetingTime(meeting: { startAt: string; endAt: string; timeZone: string }, now = new Date()): string {
  const start = new Date(meeting.startAt);
  const end = new Date(meeting.endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';
  const from = clock(start);
  const to = clock(end);
  const fromText = from.half === to.half ? from.time : `${from.time} ${from.half}`;
  const elsewhere = meeting.timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `${dayWord(start, now)}, ${fromText} to ${to.time} ${to.half}${elsewhere ? ' (your time)' : ''}`;
}

/** What the page says while the meeting is not open yet. */
export function guestEarlyText(startAt: string, now = new Date()): string {
  const start = new Date(startAt);
  if (Number.isNaN(start.getTime())) return GUEST_ANSWERS.early.text;
  const { time, half } = clock(start);
  const day = dayWord(start, now);
  const word = day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : `on ${day}`;
  return `It starts ${word} at ${time} ${half}. You can ask to join 15 minutes before. This page will change by itself.`;
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';

// --- Microphone and camera -----------------------------------------------------

export type GuestDevice = 'microphone' | 'camera';

/** Why the microphone or camera did not come on (DOMException names). */
export function guestDeviceProblem(name: string, device: GuestDevice): string {
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return `The ${device} is blocked in your browser. Open the settings of this site in your browser and allow the ${device}. You can join without it.`;
    case 'NotFoundError':
    case 'OverconstrainedError':
      return `No ${device} was found. You can join without it.`;
    case 'NotReadableError':
      return `Another app uses the ${device}. Close that app and try again. You can join without it.`;
    case 'NotSupportedError':
      return `This browser cannot use the ${device}. Use another browser, or join without it.`;
    default:
      return `The ${device} did not start. Try again, or join without it.`;
  }
}

export const errorName = (e: unknown) => (e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '');
