import { expect, it } from 'vitest';
import { RoomEvent } from 'livekit-client';
import * as layout from '../../../../shared/communication/callLayout';
import * as speakers from '../../../../shared/communication/callSpeakers';
import * as video from '../../../../shared/communication/callVideo';
import * as stage from '../../../../shared/communication/callStage';
import { registerMeetingStageCases } from '../../../../shared/communication/meetingStage.cases';

registerMeetingStageCases(it, expect, { layout, speakers, video, stage });

it('uses the installed LiveKit SDK event names', () => {
  for (const events of [speakers.SPEAKER_ROOM_EVENTS, video.VIDEO_ROOM_EVENTS, video.QUALITY_ROOM_EVENTS])
    for (const [name, value] of Object.entries(events)) expect(RoomEvent[name as keyof typeof RoomEvent]).toBe(value);
});

it('takes the letters of a guest from the name, not from the word in brackets', () => {
  expect(layout.initials('Farah Khan (guest)')).toBe('FK');
  expect(layout.initials('Asha (guest)')).toBe('A');
  expect(layout.initials('Rohan Mehta')).toBe('RM');
  expect(layout.initials('')).toBe('?');
});
