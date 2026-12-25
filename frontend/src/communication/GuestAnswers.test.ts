// U-GUEST-04: every answer of the server has one page, unknown ones the general page.
import { describe, expect, it } from 'vitest';
import { GuestRequestError, type GuestEnded } from '../../../shared/communication/meetingGuests';
import { GUEST_ANSWERS, guestAnswerFor, guestDeviceProblem, guestEarlyText, guestErrorWords, guestMeetingTime, guestWaitFor } from './GuestAnswers';

const refusal = (code: string, status = 409, ended: GuestEnded | null = null) => new GuestRequestError('server text', status, code, ended);
const ended = (reason: GuestEnded['reason'], blocked = false): GuestEnded => ({ reason, canAskAgain: false, blocked });

describe('from an answer of the server to a page', () => {
  it.each([
    ['network', 0, 'offline'],
    ['invite_unavailable', 404, 'expired'],
    ['guests_off', 403, 'expired'],
    ['meeting_not_open', 409, 'early'],
    ['meeting_locked', 409, 'locked'],
    ['lobby_full', 409, 'full'],
    ['meeting_full', 409, 'full'],
    ['too_many_attempts', 429, 'tooManyTries'],
    ['guest_blocked', 403, 'blocked'],
    ['guest_unauthenticated', 401, 'openLink'],
    ['guest_session_ended', 401, 'accessEnded'],
    ['guest_not_allowed', 401, 'accessEnded'],
    ['meeting_ended', 409, 'meetingEnded'],
    ['meeting_cancelled', 409, 'cancelled'],
    ['call_provider_unavailable', 503, 'serviceDown'],
    ['calls_unconfigured', 503, 'noCalls'],
    ['request_failed', 502, 'serviceDown'],
    ['request_failed', 401, 'accessEnded'],
  ])('%s (%i) opens the page %s', (code, status, key) => {
    expect(guestAnswerFor(refusal(code, status))).toBe(key);
  });

  it.each([
    ['rejected', 'rejected'],
    ['removed', 'removed'],
    ['link_stopped', 'expired'],
    ['meeting_ended', 'meetingEnded'],
    ['meeting_cancelled', 'cancelled'],
    ['unavailable', 'accessEnded'],
  ] as const)('the reason %s opens the page %s', (reason, key) => {
    expect(guestAnswerFor(refusal('guest_session_ended', 401, ended(reason)))).toBe(key);
  });

  it('shows Blocked after the second no, whatever the last reason was', () => {
    expect(guestAnswerFor(refusal('guest_session_ended', 401, ended('rejected', true)))).toBe('blocked');
    expect(guestAnswerFor(refusal('guest_session_ended', 401, ended('removed', true)))).toBe('blocked');
  });

  it('never shows the raw text of a broken server', () => {
    const say = (code: string, status: number, message: string) => guestErrorWords(new GuestRequestError(message, status, code), 'That did not work. Try again.');
    expect(say('request_failed', 500, 'Request failed (500).')).toBe('That did not work. Try again.');
    expect(say('request_failed', 418, 'Request failed (418).')).toBe('That did not work. Try again.');
    expect(say('internal', 500, 'sql: no rows')).toBe('That did not work. Try again.');
    expect(say('guest_not_waiting', 409, 'You are not waiting.')).toBe('You are not waiting.');
    expect(guestErrorWords(new Error('x'), 'Try again.')).toBe('Try again.');
  });

  it('gives an unknown answer the general page', () => {
    expect(guestAnswerFor(refusal('something_new', 418))).toBe('unknown');
    expect(guestAnswerFor(refusal('constructor', 409))).toBe('unknown');
    expect(guestAnswerFor(new Error('x'))).toBe('unknown');
    expect(GUEST_ANSWERS.unknown.title).toBe('This did not work');
  });

  it('waits by itself for the host, for captions and recordings, and for the internet', () => {
    expect(guestWaitFor(refusal('meeting_host_absent'))).toBe('host');
    expect(guestWaitFor(refusal('meeting_not_started'))).toBe('host');
    expect(guestWaitFor(refusal('captions_no_guests'))).toBe('ready');
    expect(guestWaitFor(refusal('recording_no_guests'))).toBe('ready');
    expect(guestWaitFor(refusal('network', 0))).toBe('network');
    expect(guestWaitFor(refusal('meeting_locked'))).toBe('');
  });
});

describe('time and device words', () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const at = (hour: number, minute: number) => new Date(2027, 0, 1, hour, minute).toISOString();
  const now = new Date(2027, 0, 1, 9, 0);

  it('tells the time once, with am and pm only where it helps', () => {
    expect(guestMeetingTime({ startAt: at(16, 30), endAt: at(17, 0), timeZone: zone }, now)).toBe('Today, 4:30 to 5:00 pm');
    expect(guestMeetingTime({ startAt: at(11, 30), endAt: at(12, 15), timeZone: zone }, now)).toBe('Today, 11:30 am to 12:15 pm');
    expect(guestMeetingTime({ startAt: at(16, 30), endAt: at(17, 0), timeZone: 'Pacific/Kiritimati' }, now)).toContain('(your time)');
    expect(guestMeetingTime({ startAt: 'x', endAt: 'y', timeZone: zone }, now)).toBe('');
  });

  it('says when the meeting starts', () => {
    expect(guestEarlyText(at(16, 30), now)).toBe('It starts today at 4:30 pm. You can ask to join 15 minutes before. This page will change by itself.');
    expect(guestEarlyText('', now)).toBe('This meeting opens 15 minutes before it starts.');
  });

  it('says that a blocked device does not stop the guest', () => {
    expect(guestDeviceProblem('NotAllowedError', 'camera')).toContain('The camera is blocked in your browser.');
    expect(guestDeviceProblem('NotAllowedError', 'camera')).toContain('You can join without it.');
  });
});
