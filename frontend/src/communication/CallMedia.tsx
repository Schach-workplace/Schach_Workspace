import { useEffect, useMemo } from 'react';
import { useMaybeRoomContext } from '@livekit/components-react';
import { callRoomSetup } from '../../../shared/communication/callMedia';
import { mountCallMedia, type CallMediaMonitorProps } from '../../../shared/communication/callMediaSession';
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
 * LiveKit room and connect options for one call (T029.01/.03), from the
 * shared callRoomSetup: adaptive stream, the gated dynacast and codec
 * preference, and the grant's relay routes. Both objects are stable for
 * the connection, so LiveKitRoom never recreates the room or reconnects
 * because of them.
 */
export function useCallRoomSetup(kind: string, rawRtc: unknown) {
  return useMemo(() => {
    const setup = callRoomSetup(kind, rawRtc, 'web', browserVideoCodecs());
    // The SDK treats every beforeunload/pagehide as a local hang-up. The
    // workspace owns that decision because a persisted page can be restored.
    return { ...setup, options: { ...setup.options, disconnectOnPageLeave: false } };
  }, [kind, rawRtc]);
}

/**
 * Supervises the call's media inside LiveKitRoom (T029.03/.04) through the
 * shared session: audio-first camera, remote video cap on a weak link,
 * decoded first frames, stats and connectivity failure, reported through
 * the T028 reporter.
 */
export function CallMediaMonitor(props: CallMediaMonitorProps) {
  const room = useMaybeRoomContext();
  const { kind, audioOnly, rtc, reporter } = props;
  useEffect(
    () => (room ? mountCallMedia(room, props, browserPeerConnection()) : undefined),
    // onState is a state setter and control a ref; the session lives as long as the room and reporter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [room, reporter, kind, audioOnly, rtc],
  );
  return null;
}
