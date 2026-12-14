import { useEffect, useRef, useState } from 'react';
import { FileDown } from 'lucide-react';
import type { MessageRecording } from '../../../shared/communication/media';

export default function ChatRecording({ recording, url, download, onPlay }: {
  recording: MessageRecording;
  url: string;
  download: string;
  onPlay: (media: HTMLMediaElement) => void;
}) {
  const media = useRef<HTMLMediaElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const current = media.current;
    return () => current?.pause();
  }, []);
  const props = {
    'aria-label': recording.fileName,
    controls: true,
    preload: 'none',
    src: url,
    onPlay: (event: React.SyntheticEvent<HTMLMediaElement>) => onPlay(event.currentTarget),
    onError: () => setFailed(true),
  } as const;
  return (
    <div className={'connect-recording connect-recording-' + recording.kind}>
      {failed ? (
        <span role="status">This {recording.kind} could not play here.</span>
      ) : recording.kind === 'video' ? (
        <video {...props} ref={(node) => { media.current = node; }} playsInline />
      ) : (
        <audio {...props} ref={(node) => { media.current = node; }} />
      )}
      <a className="connect-file" href={download} aria-label={'Download ' + recording.fileName}>
        <FileDown size={15} aria-hidden="true" /> Download
      </a>
    </div>
  );
}
