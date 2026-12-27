// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { syntheticMeeting, type SyntheticMeeting } from '../../../../shared/communication/callCapacity.fixture';

const env = vi.hoisted(() => ({ meeting: undefined as any, trackOptions: undefined as any }));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  useMaybeRoomContext: () => env.meeting.room,
  useTracks: (_sources: unknown, options: unknown) => {
    env.trackOptions = options;
    return env.meeting.refs();
  },
  ParticipantTile: ({ trackRef }: any) => <video data-track={`${trackRef.participant.identity}:${trackRef.source}`} />,
}));

import { CallStage } from '../devices/CallStage';

let meeting: SyntheticMeeting;
function resize(width: number, height: number) {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  act(() => void window.dispatchEvent(new Event('resize')));
}
const videos = () => [...document.querySelectorAll('[data-track]')].map((e) => e.getAttribute('data-track'));
const tiles = () => screen.getAllByRole('figure').map((e) => e.getAttribute('aria-label'));
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  meeting = env.meeting = syntheticMeeting(25);
  resize(1440, 900);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('keeps the actual self preview in the waiting layout and prioritizes a live share', () => {
  meeting = env.meeting = syntheticMeeting(1);
  const { rerender } = render(<CallStage meeting waiting />);
  expect(screen.getByText('You’re the first one here.')).toBeTruthy();
  const camera = document.querySelector('[data-track="p00:camera"]');
  expect(camera).not.toBeNull();
  rerender(<CallStage meeting waiting waitingAction={<button>Invite people</button>} />);
  expect(document.querySelector('[data-track="p00:camera"]')).toBe(camera);
  act(() => void meeting.share('p00'));
  rerender(<CallStage meeting waiting />);
  expect(screen.queryByText('You’re the first one here.')).toBeNull();
  expect(document.querySelector('[data-source="screen_share"]')).not.toBeNull();
});

it('keeps a 50-person meeting to one page of tiles and video', () => {
  meeting = env.meeting = syntheticMeeting(50);
  render(<CallStage />);
  expect(screen.getByText('50 people')).toBeTruthy();
  click('Gallery view');
  const seen = new Set<string | null>();
  for (let page = 1; page <= 5; page++) {
    expect(screen.getByText(`Page ${page} of 5`)).toBeTruthy();
    act(() => void vi.advanceTimersByTime(2_000));
    expect(tiles().length).toBeLessThanOrEqual(12);
    expect(meeting.receiving()).toEqual(videos().filter((key) => key !== 'p00:camera').sort());
    tiles().forEach((name) => seen.add(name));
    if (page < 5) click('Next');
  }
  expect(seen.size).toBe(50);
  expect(meeting.hearing()).toBe(49);
  click('Speaker view');
  act(() => meeting.speak('p49'));
  expect(document.querySelector('.connect-call-tile-stage')?.getAttribute('aria-label')).toBe('Person 49');
  act(() => void vi.advanceTimersByTime(2_000));
  expect(meeting.receiving().length).toBeLessThanOrEqual(7);
});

it('shows a 25-person meeting in pages and receives only the videos on screen', () => {
  render(
    <StrictMode>
      <CallStage />
    </StrictMode>,
  );
  expect(env.trackOptions).toEqual({ onlySubscribed: false });
  expect(screen.getByText('25 people')).toBeTruthy();
  click('Gallery view');
  expect(tiles().length).toBe(12);
  expect(screen.getByText('Page 1 of 3')).toBeTruthy();
  act(() => void vi.advanceTimersByTime(2_000));
  // Every tile with a camera shows it; the others say why they do not.
  expect(meeting.receiving()).toEqual(videos().filter((key) => key !== 'p00:camera').sort());
  expect(videos().length + screen.getAllByText('Their camera is off').length).toBe(12);
  const first = tiles();
  click('Next');
  expect(screen.getByText('Page 2 of 3')).toBeTruthy();
  expect(tiles().some((name) => first.includes(name))).toBe(false);
  // Page Down and Page Up turn pages from inside the stage.
  fireEvent.keyDown(screen.getByRole('button', { name: 'Previous' }), { key: 'PageDown' });
  expect(screen.getByText('Page 3 of 3')).toBeTruthy();
  expect(tiles()).toEqual(['Person 24']);
  expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
  act(() => void vi.advanceTimersByTime(2_000));
  expect(meeting.receiving()).toEqual(['p24:camera']);
  expect(meeting.hearing()).toBe(24);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Previous' }), { key: 'PageUp' });
  expect(screen.getByText('Page 2 of 3')).toBeTruthy();
  cleanup();
  expect(meeting.room.listenerCount()).toBe(0);
});

it('follows the speaker steadily and puts a share on the stage', () => {
  const { rerender } = render(<CallStage />);
  const stage = () => document.querySelector('.connect-call-tile-stage')?.getAttribute('aria-label');
  act(() => meeting.speak('p07'));
  expect(stage()).toBe('Person 7');
  act(() => meeting.speak('p08'));
  expect(stage()).toBe('Person 7');
  act(() => void vi.advanceTimersByTime(1_200));
  expect(stage()).toBe('Person 8');
  act(() => void meeting.share('p11'));
  rerender(<CallStage />);
  expect(stage()).toBe("Person 11's screen");
  // Seven cameras or screens at most in speaker view: the stage and the strip.
  act(() => void vi.advanceTimersByTime(2_000));
  expect(tiles().length).toBe(7);
  expect(meeting.receiving().length).toBeLessThanOrEqual(7);
  meeting.unshare('p11');
  rerender(<CallStage />);
  expect(stage()).toBe('Person 8');
});

it('focuses a meeting presentation over a later gallery page and a pinned camera', () => {
  const { rerender } = render(<CallStage meeting />);
  click('Gallery view');
  click('Pin Person 1');
  click('Next');
  expect(screen.getByText('Page 2 of 3')).toBeTruthy();

  act(() => void meeting.share('p23'));
  rerender(<CallStage meeting />);
  expect(document.querySelector('.connect-call-tile-stage')?.getAttribute('aria-label')).toBe("Person 23's screen");
  expect(meeting.receiving()).toContain('p23:screen_share');
  expect(screen.queryByRole('button', { name: 'Gallery view' })).toBeNull();

  meeting.unshare('p23');
  rerender(<CallStage meeting />);
  expect(screen.getByRole('button', { name: 'Gallery view' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('Page 2 of 3')).toBeTruthy();
  click('Previous');
  expect(screen.getByRole('button', { name: 'Unpin Person 1' })).toBeTruthy();
});

it('uses a floating self preview for a direct pair and restores the layout controls while sharing', () => {
  meeting = env.meeting = syntheticMeeting(2);
  const { rerender } = render(<CallStage direct />);
  const feed = screen.getByRole('group', { name: 'Call video feeds' });
  const stage = () => feed.querySelector('.connect-call-tile-stage');
  expect(feed.classList.contains('connect-call-video-pair')).toBe(true);
  expect(stage()?.getAttribute('aria-label')).toBe('Person 1');
  expect(feed.querySelector('.connect-call-strip')?.contains(screen.getByRole('figure', { name: 'You' }))).toBe(true);
  expect(within(feed).queryByRole('button', { name: /Pin|Gallery view/ })).toBeNull();

  act(() => void meeting.share('p01'));
  rerender(<CallStage direct />);
  expect(feed.classList.contains('connect-call-video-pair')).toBe(false);
  expect(stage()?.getAttribute('aria-label')).toBe("Person 1's screen");
  expect(within(feed).getByRole('button', { name: 'Gallery view' })).toBeTruthy();

  meeting.unshare('p01');
  rerender(<CallStage direct />);
  expect(feed.classList.contains('connect-call-video-pair')).toBe(true);
  expect(stage()?.getAttribute('aria-label')).toBe('Person 1');
});

it('distinguishes a published video waiting for media from a camera that is off', () => {
  meeting = env.meeting = syntheticMeeting(6);
  const { rerender } = render(<CallStage connect />);
  expect(screen.getByRole('button', { name: 'Gallery view' }).getAttribute('aria-pressed')).toBe('true');
  const remote = screen.getByRole('figure', { name: 'Person 1' });
  const cameraOff = screen.getByRole('figure', { name: 'Person 5' });
  const camera = remote.querySelector('video')!;
  expect(within(remote).getByText('Waiting for video')).toBeTruthy();
  expect(within(cameraOff).getByText('Their camera is off')).toBeTruthy();
  fireEvent.loadedData(camera);
  expect(within(remote).queryByText('Waiting for video')).toBeNull();

  const publication = meeting.people[1].trackPublications.get('p01-camera')!;
  Object.assign(publication.track!, { streamState: 'paused' });
  rerender(<CallStage connect />);
  expect(within(remote).getByText('Video temporarily unavailable')).toBeTruthy();
  expect(remote.querySelector('video')).toBe(camera);
  Object.assign(publication.track!, { streamState: 'active' });
  rerender(<CallStage connect />);
  expect(within(remote).queryByText('Video temporarily unavailable')).toBeNull();
});

it('hides a direct self preview without detaching it or the remote camera', () => {
  meeting = env.meeting = syntheticMeeting(2);
  const { rerender } = render(<CallStage connect direct />);
  const remote = document.querySelector('[data-track="p01:camera"]')!;
  const self = document.querySelector('[data-track="p00:camera"]')!;
  act(() => fireEvent.loadedData(remote));
  click('Hide self preview');
  expect(self.closest('figure')?.hidden).toBe(true);
  expect(meeting.people[0].trackPublications.get('p00-camera')?.isMuted).toBe(false);
  meeting.people[1].isMicrophoneEnabled = false;
  rerender(<CallStage connect direct slots={{ panel: <input aria-label="Message" /> }} />);
  expect(document.querySelector('[data-track="p01:camera"]')).toBe(remote);
  expect(document.querySelector('[data-track="p00:camera"]')).toBe(self);
  expect(within(remote.closest('figure')!).getByLabelText('Microphone off')).toBeTruthy();
  click('Show self preview');
  expect(self.closest('figure')?.hidden).toBe(false);
  expect(document.querySelector('[data-track="p00:camera"]')).toBe(self);
});

it('keeps the keyboard focus on the pin button when the tile moves', () => {
  render(<CallStage />);
  const pin = screen.getByRole('button', { name: 'Pin Person 3' });
  pin.focus();
  fireEvent.click(pin);
  const unpin = screen.getByRole('button', { name: 'Unpin Person 3' });
  expect(document.querySelector('.connect-call-tile-stage')?.contains(unpin)).toBe(true);
  expect(document.activeElement).toBe(unpin);
  // Pins work in both views; the pinned tile leads the gallery.
  click('Gallery view');
  expect(tiles()[0]).toBe('Person 3');
});

it('says when the pinned person left', () => {
  const { rerender } = render(<CallStage />);
  click('Pin Person 3');
  act(() => meeting.leave('p03'));
  rerender(<CallStage />);
  expect(screen.getByText('The pinned video ended. Showing the active speaker.').getAttribute('aria-live')).toBe('polite');
  expect(screen.getByText('24 people')).toBeTruthy();
});

it('fits small screens with fewer, larger tiles', () => {
  render(<CallStage />);
  click('Gallery view');
  resize(390, 800);
  expect(tiles().length).toBe(4);
  expect(screen.getByText('Page 1 of 7')).toBeTruthy();
  expect((document.querySelector('.connect-call-gallery') as HTMLElement).style.gridTemplateColumns).toContain('repeat(2');
  resize(800, 390);
  expect(tiles().length).toBe(6);
});

it('degrades to fewer videos, then audio only, and recovers', () => {
  const { rerender } = render(<CallStage media={{ reconnecting: false, videoCap: 'high' }} />);
  click('Gallery view');
  rerender(<CallStage media={{ reconnecting: false, videoCap: 'low' }} />);
  expect(screen.getByText('Your connection is weak: less video')).toBeTruthy();
  expect(videos().filter((key) => key !== 'p00:camera').length).toBe(4);
  expect(screen.getAllByText('Video paused').length).toBeGreaterThan(0);
  act(() => void vi.advanceTimersByTime(2_000));
  expect(meeting.receiving().length).toBe(4);
  rerender(<CallStage media={{ reconnecting: false, videoCap: 'off' }} />);
  expect(screen.getByText('Your connection is weak: audio only')).toBeTruthy();
  expect(videos().filter((key) => key !== 'p00:camera')).toEqual([]);
  expect(tiles().length).toBe(12);
  expect(meeting.hearing()).toBe(24);
  rerender(<CallStage media={{ reconnecting: true, videoCap: 'off' }} />);
  expect(screen.getByText('Reconnecting…')).toBeTruthy();
  rerender(<CallStage media={{ reconnecting: false, videoCap: 'high' }} />);
  expect(screen.queryByText(/Your connection is weak/)).toBeNull();
  expect(videos().length).toBeGreaterThan(5);
});

it('shows link quality in words, for oneself and for weak participants', () => {
  render(<CallStage />);
  expect(screen.getByText('You: Good connection')).toBeTruthy();
  act(() => meeting.room.emit('connectionQualityChanged', 'poor', meeting.people[2]));
  expect(within(screen.getByRole('figure', { name: 'Person 2' })).getAllByText('Weak connection').length).toBeGreaterThan(0);
  expect(within(screen.getByRole('figure', { name: 'Person 1' })).queryByText(/connection/)).toBeNull();
});

it('gives meetings a place for roles, hands, host controls and chat', () => {
  const mute = vi.fn();
  render(
    <CallStage
      slots={{
        priority: ['p22'],
        tileBadge: (person) => person.identity === 'p22' && <span>Hand raised</span>,
        tileActions: (person) =>
          person.source === 'camera' && !person.local && (
            <button type="button" onClick={() => mute(person.identity)}>{`Mute ${person.name}`}</button>
          ),
        toolbar: <button type="button">Raise hand</button>,
        panel: <input aria-label="Message" />,
      }}
    />,
  );
  click('Gallery view');
  expect(tiles()[0]).toBe('Person 22');
  expect(within(screen.getByRole('figure', { name: 'Person 22' })).getByText('Hand raised')).toBeTruthy();
  click('Mute Person 22');
  expect(mute).toHaveBeenCalledWith('p22');
  expect(screen.queryByRole('button', { name: 'Mute You' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Raise hand' })).toBeTruthy();
  // Typing in the panel never turns pages.
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message' }), { key: 'PageDown' });
  expect(screen.getByText(/Page 1 of/)).toBeTruthy();
});

it('opens the whole call screen full screen, and explains a refusal', async () => {
  vi.useRealTimers();
  const request = vi.fn(async function (this: HTMLElement) {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: this });
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  const exit = vi.fn(async () => {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  (HTMLElement.prototype as any).requestFullscreen = request;
  try {
    render(
      <div role="dialog">
        <CallStage />
        <button type="button">Leave call</button>
      </div>,
    );
    click('Full screen');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Full screen' }).getAttribute('aria-pressed')).toBe('true'));
    // Leave and mute stay reachable: the dialog goes full screen, not the videos.
    expect(document.fullscreenElement?.getAttribute('role')).toBe('dialog');
    // Escape leaves full screen, never the call.
    const closed = vi.fn();
    document.addEventListener('keydown', closed, true);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Leave call' }), { key: 'Escape' });
    document.removeEventListener('keydown', closed, true);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Full screen' }).getAttribute('aria-pressed')).toBe('false'));
    request.mockRejectedValueOnce(new TypeError('denied'));
    click('Full screen');
    expect(await screen.findByText('Your browser did not allow full screen.')).toBeTruthy();
  } finally {
    delete (document as any).fullscreenEnabled;
    delete (document as any).fullscreenElement;
    delete (document as any).exitFullscreen;
    delete (HTMLElement.prototype as any).requestFullscreen;
  }
});
