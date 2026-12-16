// T038.01 on web: the prejoin device seam (shared PrejoinDevices) through
// getUserMedia directly. T032 (device selection and preview) replaces this at
// merge; the prejoin screen only uses the shared interface.
import {
  PREJOIN_OK,
  prejoinFromFailure,
  webCaptureMessage,
  type MeetingCallKind,
  type PrejoinDevices,
  type PrejoinResult,
} from '../../../shared/communication/meetingLobby';

type Media = Pick<MediaDevices, 'getUserMedia'>;

const errorName = (e: unknown) => (e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '');

export function webPrejoinDevices(
  media: Media | undefined = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined,
  secure: boolean = typeof window === 'undefined' || window.isSecureContext !== false,
): PrejoinDevices {
  let stream: MediaStream | null = null;
  let audio: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let samples: Uint8Array<ArrayBuffer> | null = null;

  function release() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    analyser = null;
    samples = null;
    void audio?.close().catch(() => undefined);
    audio = null;
  }

  function meter(s: MediaStream) {
    stream = s;
    try {
      const Context = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
      if (!Context || s.getAudioTracks().length === 0) return;
      audio = new Context();
      analyser = audio.createAnalyser();
      analyser.fftSize = 256;
      audio.createMediaStreamSource(s).connect(analyser);
      samples = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    } catch {
      analyser = null; // The meter is optional; the test result still stands.
    }
  }

  async function check(kind: MeetingCallKind): Promise<PrejoinResult> {
    release();
    if (!secure)
      return { ok: false, blocking: 'Open Workspace over https to use your microphone and camera.', audioOnly: false, warning: '' };
    if (!media?.getUserMedia)
      return {
        ok: false,
        blocking: 'This browser cannot use your microphone or camera. Update it or use another browser.',
        audioOnly: false,
        warning: '',
      };
    try {
      meter(await media.getUserMedia({ audio: true, video: kind === 'video' }));
      return PREJOIN_OK;
    } catch (first) {
      if (kind !== 'video') return prejoinFromFailure(kind, 'microphone', webCaptureMessage(errorName(first), 'microphone'));
      // Which device failed? Try the microphone alone: if it works, the call
      // goes ahead with audio only.
      try {
        meter(await media.getUserMedia({ audio: true }));
        return prejoinFromFailure(kind, 'camera', webCaptureMessage(errorName(first), 'camera'));
      } catch (second) {
        return prejoinFromFailure(kind, 'microphone', webCaptureMessage(errorName(second), 'microphone'));
      }
    }
  }

  return {
    check,
    previewStream: () => stream,
    micLevel() {
      if (!analyser || !samples) return undefined;
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (const v of samples) peak = Math.max(peak, Math.abs(v - 128));
      return Math.min(1, peak / 128);
    },
    release,
  };
}
