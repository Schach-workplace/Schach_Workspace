import { Captions, Circle, NotebookText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { captionBanner, type CaptionSessionView } from '../../../shared/communication/callCaptions';
import { recordingBanner, type CallRecordingView } from '../../../shared/communication/callRecording';
import { minutesLine, minutesTitle, type MeetingMinutes } from '../../../shared/communication/meetingMinutes';

/** How long a notice stands on the video. After that its mark in the top line stays. */
export const CALL_NOTICE_MS = 8_000;

/** True for a moment after the text appears or changes. */
export function useBriefly(text: string, ms = CALL_NOTICE_MS) {
  const [over, setOver] = useState('');
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(() => setOver(text), ms);
    return () => clearTimeout(timer);
  }, [text, ms]);
  // A notice that went away and comes back is told again.
  useEffect(() => {
    if (!text) setOver('');
  }, [text]);
  return !!text && over !== text;
}

/** Always visible in the top line of the call while it is recorded or written down. */
export function CallMarks({ recording, captions, minutes }: {
  recording: CallRecordingView | null | undefined;
  captions: CaptionSessionView | null | undefined;
  /** The meeting is being written down. This stays visible the whole time. */
  minutes?: Pick<MeetingMinutes, 'state' | 'reason'>;
}) {
  const banner = recordingBanner(recording);
  if (banner?.tone !== 'live' && !captions && !minutes) return null;
  return (
    <ul className="call-marks" aria-label="About this call">
      {banner?.tone === 'live' && (
        <li title={banner.detail}>
          <Circle className="call-mark-dot" size={10} aria-hidden="true" />
          {banner.title}
        </li>
      )}
      {captions && (
        <li title={captionBanner(captions)}>
          <Captions size={14} aria-hidden="true" />
          Captions on
        </li>
      )}
      {minutes && (
        <li title={minutesLine(minutes)}>
          <span role="status" className="call-mark-said" aria-label={`${minutesTitle(minutes)}. ${minutesLine(minutes)}`}>
            <NotebookText size={14} aria-hidden="true" />
            {minutesTitle(minutes)}
          </span>
        </li>
      )}
    </ul>
  );
}
