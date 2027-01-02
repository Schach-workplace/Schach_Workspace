// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { EventEmitter } from 'node:events';
import { ParticipantKind, RoomEvent, Track, type Room } from 'livekit-client';
import { afterEach, expect, it, vi } from 'vitest';
import { RecordingPage } from './RecordingPage';
import { END, START, record } from './record';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function fakeTrack() {
  return { attach: vi.fn(), detach: vi.fn() };
}
function person(identity: string, name: string, sources: Partial<Record<Track.Source, { isMuted?: boolean; track?: unknown; trackSid?: string }>> = {}, kind = ParticipantKind.STANDARD) {
  return { identity, name, kind, isSpeaking: false, getTrackPublication: (source: Track.Source) => sources[source] };
}
function fakeRoom(...people: ReturnType<typeof person>[]) {
  return Object.assign(new EventEmitter(), {
    remoteParticipants: new Map(people.map((p) => [p.identity, p])),
    connect: vi.fn(async (_address: string, _token: string) => undefined),
  });
}
const asRoom = (room: unknown) => room as Room;
const places = () => screen.getAllByRole('figure').map((e) => e.getAttribute('aria-label'));

it('shows everybody with a name: camera on, camera paused, no camera at all', () => {
  const camera = fakeTrack();
  const room = fakeRoom(
    person('a', 'Aditi Rao', { [Track.Source.Camera]: { track: camera }, [Track.Source.Microphone]: {} }),
    person('b', 'Rohan Mehta', { [Track.Source.Camera]: { isMuted: true, track: fakeTrack() } }),
    person('c', 'Kabir Singh'),
    person('r', 'Recorder', {}, ParticipantKind.EGRESS),
  );
  render(<RecordingPage room={asRoom(room)} />);
  expect(places()).toEqual(['Aditi Rao', 'Rohan Mehta', 'Kabir Singh']);
  expect(document.querySelectorAll('video')).toHaveLength(1);
  expect(camera.attach).toHaveBeenCalledWith(document.querySelector('video'));
  expect(screen.getByText('RM')).toBeTruthy();
  expect(screen.getAllByLabelText('Microphone off')).toHaveLength(2);
});

it('follows the call: a screen is shared, a camera comes on, somebody leaves', () => {
  const sources: Parameters<typeof person>[2] = {};
  const room = fakeRoom(person('a', 'Aditi Rao', sources), person('b', 'Rohan Mehta'));
  render(<RecordingPage room={asRoom(room)} />);
  const shared = fakeTrack();
  sources[Track.Source.ScreenShare] = { trackSid: 'TR_1', track: shared };
  act(() => void room.emit(RoomEvent.TrackSubscribed));
  expect(places()).toEqual(["Aditi Rao's screen", 'Aditi Rao', 'Rohan Mehta']);
  expect(shared.attach).toHaveBeenCalledOnce();
  delete sources[Track.Source.ScreenShare];
  sources[Track.Source.Camera] = { track: fakeTrack() };
  room.remoteParticipants.delete('b');
  act(() => void room.emit(RoomEvent.TrackUnpublished));
  expect(places()).toEqual(['Aditi Rao']);
  expect(shared.detach).toHaveBeenCalledOnce();
  expect(document.querySelectorAll('video')).toHaveLength(1);
});

it('plays the sound of every person, also of those without a place', () => {
  const sounds = Array.from({ length: 20 }, fakeTrack);
  render(<RecordingPage room={asRoom(fakeRoom(...sounds.map((track, n) => person(`p${n}`, `Person ${n}`, { [Track.Source.Microphone]: { track } }))))} />);
  expect(screen.getByText('5 more')).toBeTruthy();
  for (const sound of sounds) expect(sound.attach).toHaveBeenCalledOnce();
});

it('starts when the pictures are there, after five seconds in any case, and ends with the call', async () => {
  vi.useFakeTimers();
  for (const [ready, wait] of [[2, 250], [0, 5_000]] as const) {
    const room = fakeRoom();
    const said: string[] = [];
    const root = { querySelectorAll: () => [{ readyState: ready }] } as unknown as ParentNode;
    const done = record(asRoom(room), 'ws://livekit:7880', 'token', root, (word) => said.push(word));
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(said).toEqual([START]);
    room.emit(RoomEvent.Disconnected);
    expect(said).toEqual([START, END]);
  }
});

it('says nothing to the recorder when the call cannot be opened', async () => {
  const room = fakeRoom();
  room.connect.mockRejectedValue(new Error('refused'));
  const say = vi.fn();
  await expect(record(asRoom(room), 'ws://livekit:7880', 'token', document, say)).rejects.toThrow('refused');
  expect(say).not.toHaveBeenCalled();
});
