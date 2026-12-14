import { useEffect, useRef, useState } from 'react';
import { FileDown } from 'lucide-react';
import type { MessageRecording } from '../../../shared/communication/media';
import ChatVoiceNote from './ChatVoiceNote';

type RecordingProps = {
  recording: MessageRecording;
  url: string;
  download: string;
  onPlay: (media: HTMLMediaElement) => void;
};

export default function ChatRecording(props: RecordingProps) {
  return props.recording.kind === 'audio' ? <ChatVoiceNote {...props} /> : <ChatVideo {...props} />;
}

function ChatVideo({ recording, url, download, onPlay }: RecordingProps) {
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
    <div className="connect-recording">
      {failed ? (
        <span role="status">This video could not play here.</span>
      ) : (
        <video {...props} ref={(node) => { media.current = node; }} playsInline />
      )}
      <a className="connect-file" href={download} aria-label={'Download ' + recording.fileName}>
        <FileDown size={15} aria-hidden="true" /> Download
      </a>
    </div>
  );
}
