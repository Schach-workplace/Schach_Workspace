import { expect, it } from 'vitest';
import { RoomEvent, VideoQuality, type Room } from 'livekit-client';
import * as implementation from '../../../shared/communication/callMedia';
import * as session from '../../../shared/communication/callMediaSession';
import * as lifecycle from '../../../shared/communication/callLifecycle';
import { registerCallMediaCases } from '../../../shared/communication/callMedia.cases';
import { registerCallMediaSessionCases } from '../../../shared/communication/callMediaSession.cases';
// The native client registers the same cases (T029 parity).
registerCallMediaCases(it, expect, implementation, lifecycle);
registerCallMediaSessionCases(it, expect, session, implementation, lifecycle);

it('uses the room event and video quality values of the installed LiveKit SDK', () => {
  for (const [name, value] of Object.entries(session.CALL_ROOM_EVENTS))
    expect(RoomEvent[name as keyof typeof RoomEvent]).toBe(value);
  expect(session.CALL_VIDEO_QUALITY).toEqual({
    low: VideoQuality.LOW,
    medium: VideoQuality.MEDIUM,
    high: VideoQuality.HIGH,
  });
});

it('reads the peer connections where the installed LiveKit SDK keeps them', () => {
  // The type check fails here when an update of the SDK moves them.
  const links = (room: Pick<Room, 'engine'>): session.MediaRoomLike['engine'] => room.engine;
  const engine = { pcManager: { publisher: { getConnectionState: () => 'connected' } } } as unknown as Room['engine'];
  expect(links({ engine })?.pcManager?.publisher?.getConnectionState()).toBe('connected');
});
