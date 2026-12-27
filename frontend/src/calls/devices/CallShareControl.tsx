import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMaybeRoomContext } from '@livekit/components-react';
import { MonitorUp, Square } from 'lucide-react';
import {
  createShareController,
  parsePublishGrant,
  screenShareCapability,
  screenShareSettings,
  sharerBanner,
  type ShareState,
} from '../../../../shared/communication/callScreenShare';
import type { DeviceRoomLike } from './deviceRoom';
import { DEVICE_ROOM_EVENTS, webDisplayMedia, webMobileBrowser } from './webDevices';

/**
 * T032.02/.03 on the web: a screen share through getDisplayMedia (LiveKit),
 * only when the join grant allows it. The browser's own picker is the
 * consent; nothing is published when it is refused. While sharing, a banner
 * with "Stop sharing" stays on screen whatever the layout; the browser's
 * "Stop sharing" bar ends the share the same way.
 */
export function CallShareControl({
  kind,
  publish,
  connected,
  direct = false,
}: {
  kind: string;
  /** The token answer's publish block (absent from older servers). */
  publish?: unknown;
  connected: boolean;
  direct?: boolean;
}) {
  const room = useMaybeRoomContext() as unknown as DeviceRoomLike | undefined;
  const [state, setState] = useState<ShareState>({ status: 'idle', notice: '' });
  const limitId = useId();
  const capability = useMemo(
    () =>
      screenShareCapability({
        platform: 'web',
        kind,
        grant: parsePublishGrant(publish),
        displayMedia: webDisplayMedia(),
        mobileBrowser: webMobileBrowser(),
      }),
    [kind, publish],
  );
  const allowed = useRef(false);
  allowed.current = !!room && connected && capability.supported;
  const controller = useMemo(() => {
    if (!room) return undefined;
    const settings = screenShareSettings('web');
    return createShareController(
      {
        start: async () => {
          await room.localParticipant?.setScreenShareEnabled?.(true, settings.capture, settings.publish);
        },
        stop: async () => {
          await room.localParticipant?.setScreenShareEnabled?.(false);
        },
      },
      { allowed: () => allowed.current, onState: setState },
    );
  }, [room]);

  useEffect(() => {
    if (!room || !controller) return;
    const unpublished = (publication: { source?: string } | undefined) => {
      if (publication?.source === 'screen_share') controller.ended('system');
    };
    // A connection that is built again comes back without the screen, also when the sharing had only begun.
    const cut = () => controller.ended('system');
    room.on(DEVICE_ROOM_EVENTS.LocalTrackUnpublished, unpublished);
    room.on(DEVICE_ROOM_EVENTS.Disconnected, cut);
    return () => {
      room.off(DEVICE_ROOM_EVENTS.LocalTrackUnpublished, unpublished);
      room.off(DEVICE_ROOM_EVENTS.Disconnected, cut);
      // Leaving the call (or the company) ends the share.
      void controller.revoke();
    };
  }, [room, controller]);

  // The grant or the connection went away while sharing.
  useEffect(() => {
    if (!capability.supported || !connected) void controller?.revoke();
  }, [capability.supported, connected, controller]);

  if (!room || !controller || !capability.visible) return null;
  const banner = sharerBanner(state.status, 'web');
  const requesting = state.status === 'requesting';
  const shareLabel = requesting ? 'Choose what to share…' : 'Share screen';
  const disabled = !capability.supported || !connected || requesting || state.status === 'stopping';
  const describedBy = capability.limitation ? limitId : undefined;
  return (
    <div className="connect-call-share">
      {direct ? (
        <>
          <button
            type="button"
            className="connect-direct-action"
            aria-label={banner?.stopLabel ?? shareLabel}
            aria-disabled={disabled}
            aria-describedby={describedBy}
            data-sharing={banner ? '' : undefined}
            onClick={() => {
              if (disabled) return;
              if (banner) void controller.stop();
              else void controller.start();
            }}
          >
            {banner ? <Square size={20} aria-hidden="true" /> : <MonitorUp size={20} aria-hidden="true" />}
            <span>{banner ? banner.stopLabel : requesting ? 'Choose' : 'Share'}</span>
          </button>
          {banner && <p role="status" className="connect-direct-share-notice">{banner.text}</p>}
        </>
      ) : banner ? (
        <div role="status" className="connect-share-banner">
          <span>{banner.text}</span>
          <button
            type="button"
            className="button button-secondary connect-danger"
            disabled={state.status === 'stopping'}
            onClick={() => void controller.stop()}
          >
            {banner.stopLabel}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="button button-secondary"
          disabled={!capability.supported || !connected || state.status !== 'idle'}
          aria-describedby={describedBy}
          onClick={() => void controller.start()}
        >
          {shareLabel}
        </button>
      )}
      {!!capability.limitation && (
        <p id={limitId} className="connect-hint">
          {capability.limitation}
        </p>
      )}
      {!!state.notice && (
        <p aria-live="polite" className="connect-hint">
          {state.notice}
        </p>
      )}
    </div>
  );
}
