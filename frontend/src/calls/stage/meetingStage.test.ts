import { expect, it } from 'vitest';
import { RoomEvent } from 'livekit-client';
import * as layout from '../../../../shared/communication/callLayout';
import * as speakers from '../../../../shared/communication/callSpeakers';
import * as video from '../../../../shared/communication/callVideo';
import { registerMeetingStageCases } from '../../../../shared/communication/meetingStage.cases';

registerMeetingStageCases(it, expect, { layout, speakers, video });

it('uses the installed LiveKit SDK event names', () => {
  for (const events of [speakers.SPEAKER_ROOM_EVENTS, video.VIDEO_ROOM_EVENTS, video.QUALITY_ROOM_EVENTS])
    for (const [name, value] of Object.entries(events)) expect(RoomEvent[name as keyof typeof RoomEvent]).toBe(value);
});
