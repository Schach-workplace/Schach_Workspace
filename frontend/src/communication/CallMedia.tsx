import { useEffect, useMemo, type MutableRefObject } from 'react';
import { useMaybeRoomContext } from '@livekit/components-react';
import type { CallReporter } from '../../../shared/communication/callLifecycle';
import {
  callConnectOptions,
  callRoomOptions,
  parseCallRtc,
  type CallRtcGrant,
} from '../../../shared/communication/callMedia';
import {
  startCallMedia,
  type CallMediaSession,
  type CallMediaState,
  type MediaRoomLike,
} from '../../../shared/communication/callMediaSession';
import { browserPeerConnection } from './callPrejoin';

/** The browser's video codecs, for the shared codec selection. */
function browserVideoCodecs(): string[] | undefined {
  try {
    const sender = (globalThis as { RTCRtpSender?: { getCapabilities?: (kind: string) => { codecs?: { mimeType?: string }[] } | null } }).RTCRtpSender;
    return sender?.getCapabilities?.('video')?.codecs?.map((codec) => codec.mimeType ?? '').filter(Boolean);
  } catch {
    return undefined;
  }
}

/**
 * LiveKit room and connect options for one call (T029.01/.03): adaptive
 * stream, dynacast, simulcast and codec choice, and the grant's ICE routes.
 * Both objects are stable for the connection, so LiveKitRoom never
 * recreates the room or reconnects because of them.
 */
export function useCallRoomSetup(kind: string, rawRtc: unknown) {
  return useMemo(() => {
    const rtc = parseCallRtc(rawRtc);
    return {
      rtc,
      options: callRoomOptions(kind, 'web', browserVideoCodecs()),
      connectOptions: callConnectOptions(rtc),
    };
  }, [kind, rawRtc]);
}

/**
 * Supervises the call's media inside LiveKitRoom (T029.03/.04): audio-first
 * camera, remote video cap on a weak link, decoded first frames, stats and
 * connectivity failure, reported through the T028 reporter.
 */
export function CallMediaMonitor({
  kind,
  audioOnly,
  rtc,
  reporter,
  onState,
  control,
}: {
  kind: string;
  audioOnly: boolean;
  rtc: CallRtcGrant;
  reporter?: CallReporter;
  onState: (state: CallMediaState) => void;
  control: MutableRefObject<CallMediaSession | undefined>;
}) {
  const room = useMaybeRoomContext();
  useEffect(() => {
    if (!room) return;
    const session = startCallMedia(room as unknown as MediaRoomLike, {
      kind,
      audioOnly,
      rtc,
      reporter,
      onState,
      createPeerConnection: browserPeerConnection(),
    });
    control.current = session;
    return () => {
      session.stop();
      if (control.current === session) control.current = undefined;
    };
    // onState is a state setter; the session lives as long as the room and reporter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, reporter, kind, audioOnly, rtc]);
  return null;
}
