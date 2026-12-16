// The parts of a LiveKit Room the T032 web controls use, as a structural
// type: the controls only need useMaybeRoomContext(), so they work with the
// SDK room and with small fakes in tests.
export interface DeviceRoomLike {
  on(event: string, listener: (...args: any[]) => void): unknown;
  off(event: string, listener: (...args: any[]) => void): unknown;
  state?: string;
  getActiveDevice?(kind: MediaDeviceKind): string | undefined;
  switchActiveDevice?(kind: MediaDeviceKind, deviceId: string, exact?: boolean): Promise<unknown>;
  localParticipant?: {
    identity?: string;
    isScreenShareEnabled?: boolean;
    setScreenShareEnabled?(enabled: boolean, capture?: object, publish?: object): Promise<unknown>;
  };
}
