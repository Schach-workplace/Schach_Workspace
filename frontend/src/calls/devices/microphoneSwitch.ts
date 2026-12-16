import type { PushToTalkMicrophone } from '../../../../shared/communication/huddles';

/**
 * The parts of a LiveKit Room the microphone switch uses (structural, like
 * DeviceRoomLike, so tests can pass a small fake).
 */
export interface MicrophoneRoomLike {
  getActiveDevice?(kind: MediaDeviceKind): string | undefined;
  localParticipant?: {
    setMicrophoneEnabled?(enabled: boolean, options?: { deviceId?: string }): Promise<unknown>;
  };
}

/**
 * T032 device control: the call's one microphone switch (batch 2 integration
 * with T034 push-to-talk). Turning the microphone on uses the input the
 * device controls selected for the room (CallDeviceControls switches the
 * room's active audioinput), so a press never reopens a different microphone
 * than the one chosen; turning it off mutes the published track. Push-to-talk
 * drives the microphone only through this switch.
 */
export function deviceMicrophoneSwitch(room: MicrophoneRoomLike | undefined): PushToTalkMicrophone {
  return {
    setMicrophoneEnabled: async (enabled) => {
      const participant = room?.localParticipant;
      if (!participant?.setMicrophoneEnabled) return undefined;
      const deviceId = enabled ? room?.getActiveDevice?.('audioinput') : undefined;
      return participant.setMicrophoneEnabled(enabled, deviceId ? { deviceId } : undefined);
    },
  };
}
