// The one row of round buttons of a call or a meeting, as in the app: my microphone and camera with their state in
// words, and everything that is needed less often under "More".
import { useEffect, useRef, type ComponentType, type ReactNode } from 'react';
import { useLocalParticipantPermissions, useTrackToggle } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { Ellipsis, Mic, MicOff, Video, VideoOff } from 'lucide-react';

function MediaButton({ source, on, off, OnIcon, OffIcon }: {
  source: Track.Source.Microphone | Track.Source.Camera;
  on: string;
  off: string;
  OnIcon: ComponentType<{ size?: number; 'aria-hidden'?: 'true' }>;
  OffIcon: ComponentType<{ size?: number; 'aria-hidden'?: 'true' }>;
}) {
  const { enabled, pending, toggle } = useTrackToggle({ source });
  const Icon = enabled ? OnIcon : OffIcon;
  return (
    <button
      type="button"
      className="connect-direct-action call-media-action"
      data-off={enabled ? undefined : ''}
      data-source={source}
      aria-label={enabled ? `${on}, turn off` : `${off}, turn on`}
      aria-busy={pending || undefined}
      onClick={() => {
        if (!pending) void toggle();
      }}
    >
      <Icon size={22} aria-hidden="true" />
      <span>{enabled ? on : off}</span>
    </button>
  );
}

/** Nothing until the server said what this person may send. */
export function CallMediaButtons({ microphone, camera }: { microphone: boolean; camera: boolean }) {
  const permissions = useLocalParticipantPermissions();
  if (!permissions) return null;
  return (
    <>
      {microphone && <MediaButton source={Track.Source.Microphone} on="Mic on" off="Mic off" OnIcon={Mic} OffIcon={MicOff} />}
      {camera && <MediaButton source={Track.Source.Camera} on="Video on" off="Video off" OnIcon={Video} OffIcon={VideoOff} />}
    </>
  );
}

export interface CallTool {
  key: string;
  label: string;
  Icon: ComponentType<{ size?: number; 'aria-hidden'?: 'true' }>;
  /** The tool is open beside the call. */
  open?: boolean;
  controls?: string;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
}

/** "More": the tools stay in the page while it is closed, so that a question that was opened there is not lost. */
export function CallMore({ id, label, open, onOpen, tools, end, children }: {
  id: string;
  label: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  tools: CallTool[];
  /** Ends the call for everybody: apart from the others, as the last one. */
  end?: CallTool;
  children?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const latest = useRef(onOpen);
  latest.current = onOpen;
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('.call-more-panel button')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) latest.current(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);
  const tile = ({ key, label: words, Icon, open: shown, controls, danger, disabled, run }: CallTool) => (
    <button
      key={key}
      type="button"
      className="call-more-tool"
      data-tool={key}
      data-danger={danger || undefined}
      aria-expanded={controls ? !!shown : undefined}
      aria-controls={controls}
      disabled={disabled}
      onClick={() => {
        // The focus goes back to "More" first: what opens now remembers it
        trigger.current?.focus({ preventScroll: true });
        onOpen(false);
        run();
      }}
    >
      <Icon size={20} aria-hidden="true" />
      <span>{words}</span>
    </button>
  );
  return (
    <div
      ref={root}
      className="call-more"
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onOpen(false);
        trigger.current?.focus();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="connect-direct-action"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => onOpen(!open)}
      >
        <Ellipsis size={22} aria-hidden="true" />
        <span>More</span>
      </button>
      <div id={id} role="group" aria-label={label} className="call-more-panel" hidden={!open}>
        <div className="call-more-tools">
          {tools.map(tile)}
          {children}
        </div>
        {end && tile(end)}
      </div>
    </div>
  );
}
