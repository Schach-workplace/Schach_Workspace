// "More" of the web guest page: the chat of this meeting, reactions and polls,
// and in the call also screen sharing and sound. It stays mounted while it is
// closed, so a message being written and a running screen share survive.
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { MeetingLiveTransport } from '../../../shared/communication/meetingLive';
import { MeetingLivePanel } from './MeetingLivePanel';

const GUEST_TARGET = { kind: 'guest' as const };
type Section = 'chat' | 'activity' | 'devices';
const SECTIONS: { key: Section; label: string }[] = [
  { key: 'chat', label: 'Chat' },
  { key: 'activity', label: 'Reactions and polls' },
  { key: 'devices', label: 'Share and sound' },
];

export function GuestMore({
  open,
  inCall,
  transport,
  onClose,
  devicesSlot,
}: {
  open: boolean;
  inCall: boolean;
  transport: MeetingLiveTransport;
  onClose: () => void;
  /** Receives the element for the controls that need the call's room. */
  devicesSlot: (element: HTMLDivElement | null) => void;
}) {
  const [chosen, setChosen] = useState<Section>('chat');
  const section = chosen === 'devices' && !inCall ? 'chat' : chosen;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open]);
  return (
    <aside
      className="guest-more"
      id="guest-meeting-tools"
      aria-label="More"
      hidden={!open}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) onClose();
      }}
    >
      <div className="guest-more-heading">
        <h2 ref={heading} tabIndex={-1}>More</h2>
        <Button className="guest-icon-button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></Button>
      </div>
      <div className="guest-more-switch" role="group" aria-label="Choose what to show">
        {SECTIONS.filter((item) => inCall || item.key !== 'devices').map((item) => (
          <Button key={item.key} aria-pressed={section === item.key} onClick={() => setChosen(item.key)}>{item.label}</Button>
        ))}
      </div>
      <div className="guest-meeting-live" hidden={section === 'devices'}>
        <MeetingLivePanel transport={transport} target={GUEST_TARGET} section={section === 'activity' ? 'activity' : 'chat'} />
      </div>
      {inCall && <div className="guest-devices" ref={devicesSlot} hidden={section !== 'devices'} />}
    </aside>
  );
}
