// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CALL_NOTICE_MS, CallMarks } from './CallOverlay';
import { CallRecordingBanner, type CallRecordingState } from './CallRecordingControls';
import { CallCaptionsPanel, type CallCaptionsState } from './CallCaptions';

const live = { id: 'r1', state: 'recording', noticeOnly: true, myConsent: 'granted' } as never;
const session = { id: 's1', state: 'active', everyone: true, myConsent: 'granted', gaps: 0, retentionDays: 30 };
const captionState = (over = {}, captions: unknown[] = []) =>
  ({ session: { ...session, ...over }, status: { live: true, captions }, busy: false, decide: vi.fn() }) as unknown as CallCaptionsState;
const recordingState = (recording: unknown, over = {}) =>
  ({ recording, supported: true, busy: false, decide: vi.fn(), ...over }) as unknown as CallRecordingState;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const later = () => act(() => { vi.advanceTimersByTime(CALL_NOTICE_MS + 10); });

it('tells about the recording for a moment, and the mark stays', () => {
  render(<><CallRecordingBanner floating state={recordingState(live)} /><CallMarks recording={live} captions={null} /></>);
  expect(screen.getByText('This call is being recorded.')).toBeTruthy();
  later();
  expect(screen.queryByText('This call is being recorded.')).toBeNull();
  expect(screen.getByRole('list', { name: 'About this call' }).textContent).toBe('Recording');
});

it('keeps the sentence where it does not stand on the video', () => {
  render(<CallRecordingBanner state={recordingState(live)} />);
  later();
  expect(screen.getByText('This call is being recorded.')).toBeTruthy();
});

it('keeps a failed recording on the video, and gives it no mark', () => {
  const failed = { ...(live as object), state: 'failed', reason: 'provider' } as never;
  render(<><CallRecordingBanner floating state={recordingState(failed)} /><CallMarks recording={failed} captions={null} /></>);
  later();
  expect(screen.getByText('Recording failed')).toBeTruthy();
  expect(screen.queryByRole('list', { name: 'About this call' })).toBeNull();
});

it('tells again when a second recording starts', () => {
  const { rerender } = render(<CallRecordingBanner floating state={recordingState(live)} />);
  later();
  rerender(<CallRecordingBanner floating state={recordingState(null)} />);
  rerender(<CallRecordingBanner floating state={recordingState(live)} />);
  expect(screen.getByText('This call is being recorded.')).toBeTruthy();
});

it('shows captions on the video only when somebody spoke', () => {
  const told = 'Captions are on. What everyone says is written down.';
  const { rerender } = render(<><CallCaptionsPanel floating state={captionState()} /><CallMarks recording={null} captions={session as never} /></>);
  expect(screen.getByText(told)).toBeTruthy();
  later();
  expect(screen.queryByText(told)).toBeNull();
  expect(screen.queryByRole('log')).toBeNull();
  expect(screen.getByText('Captions on').getAttribute('title')).toBe(told);
  expect(screen.getByRole('button', { name: 'Hide captions' })).toBeTruthy();
  rerender(<CallCaptionsPanel floating state={captionState({}, [{ id: 'l1', speakerName: 'Meera', text: 'काम झाले', language: 'mr' }])} />);
  expect(screen.getByRole('log').textContent).toContain('काम झाले');
});

it('tells for a moment that words are missing', () => {
  render(<CallCaptionsPanel floating state={captionState({ gaps: 2 })} />);
  expect(screen.getByText('Some speech could not be captioned.')).toBeTruthy();
  later();
  expect(screen.queryByText('Some speech could not be captioned.')).toBeNull();
});

it('never hides a question or a choice of the person', () => {
  render(<CallCaptionsPanel floating state={captionState({ everyone: false })} />);
  later();
  expect(screen.getByRole('button', { name: 'Stop captioning me' })).toBeTruthy();
});
