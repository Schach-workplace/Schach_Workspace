import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, GalleryThumbnails, LayoutGrid, Maximize, Minimize } from 'lucide-react';
import { galleryColumns, pageLabel, type StagePerson } from '../../../../shared/communication/callLayout';
import type { CallMediaState } from '../../../../shared/communication/callMediaSession';
import { degradedLabel } from '../../../../shared/communication/callVideo';
import { QualityBars, StageTile } from '../stage/StageTile';
import { useCallStage } from '../stage/useCallStage';
import { useFullscreen } from '../stage/useFullscreen';
import './callDevices.css';
import '../stage/stage.css';

/**
 * What a meeting adds to the stage (T041 seam for host controls, hands and
 * chat). The stage knows nothing about meetings: it calls these with the
 * person on a tile (`person.identity` is the provider identity the server
 * lists in T039's ModerationParticipant.identities).
 */
export interface CallStageSlots {
  /** After a person's name, e.g. a role or a raised hand. */
  tileBadge?: (person: StagePerson) => ReactNode;
  /** Buttons before a tile's pin, e.g. Mute or Remove. */
  tileActions?: (person: StagePerson) => ReactNode;
  /** In the bar above the videos, e.g. Raise hand or Show chat. */
  toolbar?: ReactNode;
  /** Beside the videos (below on small screens), e.g. chat or people. */
  panel?: ReactNode;
  /** Identities to show first, e.g. raised hands in their order. */
  priority?: readonly string[];
}

/**
 * The video stage (T032.03, T041): speaker view (a big stage and a strip) and
 * gallery view in pages, a pin per tile, full screen, and the state of the
 * links. A remote screen share takes the stage; when it stops (by the sharer,
 * the browser or a lost grant) the shared layout falls back on the next render
 * and a pin on it is dropped with a notice. Page Up and Page Down turn pages
 * while the focus is in the stage.
 */
export function CallStage({
  media,
  slots = {},
  direct = false,
  connect = false,
  peerName,
  hideSelfPreview,
  onHideSelfPreviewChange,
  meeting = false,
  waiting = false,
  waitingAction,
  bar,
}: {
  /** T029's link state, for the degraded mode. */
  media?: Pick<CallMediaState, 'reconnecting' | 'videoCap'>;
  slots?: CallStageSlots;
  /** In a direct call, float the self preview over the other participant's video. */
  direct?: boolean;
  /** Regular Connect calls use the call-specific presentation. */
  connect?: boolean;
  peerName?: string;
  hideSelfPreview?: boolean;
  onHideSelfPreviewChange?: (hidden: boolean) => void;
  meeting?: boolean;
  waiting?: boolean;
  waitingAction?: ReactNode;
  /** Where the view buttons stand: in the top bar of the call (null until it is there). Not given: above the video. */
  bar?: HTMLElement | null;
}) {
  const { layout, people, refs, video, degraded, count, view, dispatch, signals, size, ownQuality } = useCallStage({
    media,
    priority: slots.priority,
    prioritizeShare: meeting,
    initialMode: connect && !direct ? 'gallery' : 'speaker',
  });
  const [localPreviewHidden, setLocalPreviewHidden] = useState(false);
  const previewHidden = hideSelfPreview ?? localPreviewHidden;
  function changeSelfPreview() {
    const next = !previewHidden;
    setLocalPreviewHidden(next);
    onHideSelfPreviewChange?.(next);
  }
  const root = useRef<HTMLDivElement>(null);
  const fullscreen = useFullscreen(
    useCallback(() => root.current?.closest<HTMLElement>('[role="dialog"]') ?? root.current, []),
  );
  const pair =
    direct &&
    count <= 2 &&
    layout.mode === 'speaker' &&
    !layout.pinned &&
    !layout.order.some((key) => people.get(key)?.source === 'screen_share');

  // Pinning moves the tile between the strip and the stage: the focus follows
  // its button, so keyboard users are not thrown to the start of the dialog.
  const refocus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const key = refocus.current;
    refocus.current = undefined;
    if (!key || root.current?.contains(document.activeElement)) return;
    [...(root.current?.querySelectorAll<HTMLElement>('[data-pin]') ?? [])].find((b) => b.dataset.pin === key)?.focus();
  });

  const turn = (by: number) => dispatch({ type: 'page', page: Math.min(layout.pages - 1, Math.max(0, layout.page + by)) });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (layout.presentation || layout.pages < 2 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if ((event.target as HTMLElement).closest('input, select, textarea, [contenteditable="true"], aside')) return;
    if (event.key !== 'PageDown' && event.key !== 'PageUp') return;
    event.preventDefault();
    turn(event.key === 'PageDown' ? 1 : -1);
  };

  const tile = (key: string, big: boolean) => {
    const original = people.get(key);
    const ref = refs.get(key);
    if (!original || !ref) return null;
    const fallback = direct ? peerName?.trim() || 'Participant' : 'Participant';
    const person = connect && !original.local && !ref.participant.name?.trim()
      ? { ...original, name: fallback, label: original.source === 'screen_share' ? `${fallback}'s screen` : fallback }
      : original;
    const pin = pair
      ? undefined
      : () => {
          refocus.current = key;
          dispatch({ type: 'pin', key });
        };
    return (
      <StageTile
        key={key}
        person={person}
        trackRef={ref}
        big={big}
        showVideo={video.show.has(key)}
        active={person.source === 'camera' && person.identity === signals.active}
        connect={connect}
        hidden={connect && pair && previewHidden && person.local && !big}
        pinned={layout.pinned === key}
        quality={signals.quality.get(person.identity)}
        badge={slots.tileBadge?.(person)}
        actions={slots.tileActions?.(person)}
        onPin={pin}
      />
    );
  };

  const notice = view.notice || fullscreen.problem;
  const waitingView = meeting && waiting && count <= 1 && layout.mode === 'speaker' &&
    !layout.order.some((key) => people.get(key)?.source === 'screen_share');
  const buttons = (
    <div className="connect-call-stage-bar">
      {bar === undefined && <span className="connect-call-people">{count === 1 ? 'Only you are here' : `${count} people`}</span>}
      <QualityBars quality={ownQuality} prefix="You: " />
      {slots.toolbar}
      {connect && pair && count === 2 && (
        <button type="button" className="connect-call-stage-button" aria-pressed={previewHidden} title={previewHidden ? 'Show self preview' : 'Hide self preview'} onClick={changeSelfPreview}>
          {previewHidden ? <Eye size={18} aria-hidden="true" /> : <EyeOff size={18} aria-hidden="true" />}
          <span>{previewHidden ? 'Show self preview' : 'Hide self preview'}</span>
        </button>
      )}
      {!pair && !layout.presentation && (
        <div role="group" aria-label="Layout" className="connect-call-layout-switch">
          <button type="button" aria-pressed={view.mode === 'speaker'} title="Speaker view" onClick={() => dispatch({ type: 'mode', mode: 'speaker' })}>
            <GalleryThumbnails size={18} aria-hidden="true" />
            <span>Speaker view</span>
          </button>
          <button type="button" aria-pressed={view.mode === 'gallery'} title="Gallery view" onClick={() => dispatch({ type: 'mode', mode: 'gallery' })}>
            <LayoutGrid size={18} aria-hidden="true" />
            <span>Gallery view</span>
          </button>
        </div>
      )}
      {fullscreen.supported && (
        <button type="button" className="connect-call-stage-button" aria-pressed={fullscreen.on} title="Full screen" onClick={() => void fullscreen.toggle()}>
          {fullscreen.on ? <Minimize size={18} aria-hidden="true" /> : <Maximize size={18} aria-hidden="true" />}
          <span>Full screen</span>
        </button>
      )}
    </div>
  );
  return (
    <div
      ref={root}
      className={[
        'connect-call-video',
        connect && 'connect-call-video-connect',
        direct && 'connect-call-video-direct',
        pair && 'connect-call-video-pair',
        pair && previewHidden && 'connect-call-preview-hidden',
        meeting && 'connect-call-video-meeting',
      ].filter(Boolean).join(' ')}
      role="group"
      aria-label="Call video feeds"
      onKeyDown={onKeyDown}
    >
      {bar === undefined ? buttons : bar && createPortal(buttons, bar)}
      {degraded !== 'none' && <p className="connect-call-degraded">{degradedLabel(degraded)}</p>}
      {!!notice && (
        <p aria-live="polite" className="connect-hint">
          {notice}
        </p>
      )}
      <div className="connect-call-stage-body">
        <div className="connect-call-stage-main">
          {layout.mode === 'speaker' ? (
            <div className={`connect-call-speaker${waitingView ? ' meeting-stage-waiting' : ''}`}>
              {waitingView && (
                <div className="meeting-waiting-copy">
                  <h2>You’re the first one here.</h2>
                  <p>Others will appear here when they join. Check your microphone and camera while you wait.</p>
                  {waitingAction}
                </div>
              )}
              {layout.stage && tile(layout.stage, true)}
              {layout.strip.length > 0 && <div className="connect-call-strip">{layout.strip.map((key) => tile(key, false))}</div>}
            </div>
          ) : (
            <div
              className="connect-call-gallery"
              style={{ gridTemplateColumns: `repeat(${galleryColumns(layout.gallery.length, size.width, size.height)}, minmax(0, 1fr))` }}
            >
              {layout.gallery.map((key) => tile(key, false))}
            </div>
          )}
          {layout.pages > 1 && !layout.presentation && (
            <div role="group" aria-label="Video pages" className="connect-call-pages">
              <button type="button" className="connect-call-stage-button" disabled={layout.page === 0} onClick={() => turn(-1)}>
                Previous
              </button>
              <span aria-live="polite">{pageLabel(layout)}</span>
              <button type="button" className="connect-call-stage-button" disabled={layout.page === layout.pages - 1} onClick={() => turn(1)}>
                Next
              </button>
            </div>
          )}
        </div>
        {slots.panel && <aside className="connect-call-stage-panel">{slots.panel}</aside>}
      </div>
    </div>
  );
}
