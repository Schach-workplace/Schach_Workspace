import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Download, Pause, Play } from 'lucide-react';
import type { MessageRecording } from '../../../shared/communication/media';

const waveformLimit = 1024 * 1024;
const barCount = 36;

function formatTime(seconds: number) {
  const time = Math.floor(seconds);
  return Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0');
}

async function readWaveform(url: string, signal: AbortSignal) {
  const response = await fetch(url, { credentials: 'include', signal });
  if (!response.ok) return;
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > waveformLimit || signal.aborted) return;
  const context = new OfflineAudioContext(1, 1, 16000);
  const audio = await context.decodeAudioData(bytes);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel));
  const bars = Array.from({ length: barCount }, (_, index) => {
    const start = Math.floor((index * audio.length) / barCount);
    const end = Math.floor(((index + 1) * audio.length) / barCount);
    const stride = Math.max(1, Math.floor((end - start) / 128));
    let peak = 0;
    for (const samples of channels) {
      for (let position = start; position < end; position += stride)
        peak = Math.max(peak, Math.abs(samples[position]));
    }
    return peak;
  });
  const scale = Math.max(0.03, ...bars);
  return { duration: audio.duration, bars: bars.map((peak) => Math.max(0.12, peak / scale)) };
}

export default function ChatVoiceNote({ recording, url, download, onPlay }: {
  recording: MessageRecording;
  url: string;
  download: string;
  onPlay: (media: HTMLMediaElement) => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const [waveform, setWaveform] = useState<Awaited<ReturnType<typeof readWaveform>>>();
  const [current, setCurrent] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const media = player.current;
    return () => media?.pause();
  }, []);

  useEffect(() => {
    const element = card.current;
    if (!element || !recording.size || recording.size > waveformLimit ||
        typeof OfflineAudioContext === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    const request = new AbortController();
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void readWaveform(url, request.signal).then((data) => {
        if (!request.signal.aborted) setWaveform(data);
      }).catch(() => {});
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      request.abort();
    };
  }, [url, recording.size]);

  const duration = mediaDuration || waveform?.duration || 0;
  const position = Math.min(current, duration);
  const fraction = duration ? position / duration : 0;
  function updateTime(media: HTMLAudioElement) {
    setCurrent(media.currentTime);
    if (Number.isFinite(media.duration)) setMediaDuration(media.duration);
  }
  function toggle() {
    const media = player.current;
    if (!media) return;
    if (!media.paused) {
      media.pause();
      return;
    }
    setFailed(false);
    setLoading(true);
    if (media.error) media.load();
    void media.play().catch((error) => {
      setLoading(false);
      if (error.name !== 'AbortError') setFailed(true);
    });
  }
  return (
    <div ref={card} className="connect-voice-note">
      <audio
        ref={player}
        src={url}
        preload="none"
        onPlay={(event) => {
          setPlaying(true);
          onPlay(event.currentTarget);
        }}
        onPlaying={() => setLoading(false)}
        onWaiting={() => setLoading(true)}
        onPause={() => { setPlaying(false); setLoading(false); }}
        onEnded={() => { setPlaying(false); setLoading(false); }}
        onTimeUpdate={(event) => updateTime(event.currentTarget)}
        onSeeked={() => setLoading(false)}
        onDurationChange={(event) => updateTime(event.currentTarget)}
        onError={() => { setPlaying(false); setLoading(false); setFailed(true); }}
      />
      <button type="button" className="connect-voice-play"
        aria-label={(playing ? 'Pause ' : 'Play ') + recording.fileName} onClick={toggle}>
        {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
      </button>
      <div className="connect-voice-content">
        <div className="connect-voice-seek" style={{ '--voice-progress': `${fraction * 100}%` } as CSSProperties}>
          {waveform ? (
            <div className="connect-voice-waveform" aria-hidden="true">
              {waveform.bars.map((level, index) => (
                <span key={index}
                  className={(index + 0.5) / barCount <= fraction ? 'played' : undefined}
                  style={{ height: `${level * 100}%` }} />
              ))}
            </div>
          ) : <div className="connect-voice-track" aria-hidden="true" />}
          <input type="range" aria-label={'Seek in ' + recording.fileName}
            aria-valuetext={formatTime(position) + ' of ' + formatTime(duration)}
            min={0} max={duration || 1} step={0.1} value={position} disabled={!duration}
            onChange={(event) => {
              if (player.current) player.current.currentTime = event.currentTarget.valueAsNumber;
              setCurrent(event.currentTarget.valueAsNumber);
            }} />
        </div>
        <span className="connect-voice-time">
          {loading ? 'Loading…' : (duration > 0 ? `${formatTime(position)} / ${formatTime(duration)}` : '0:00')}
        </span>
      </div>
      <a className="connect-voice-download" href={download} aria-label={'Download ' + recording.fileName}>
        <Download size={16} aria-hidden="true" />
      </a>
      {failed && <span className="connect-voice-error" role="status">Unable to play this audio clip.</span>}
    </div>
  );
}
