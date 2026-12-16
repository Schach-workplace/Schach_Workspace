// T038.01 on web: the prejoin device seam (shared PrejoinDevices) through
// getUserMedia directly. T032 (device selection and preview) replaces this at
// merge; the prejoin screen only uses the shared interface.
//
// Every check() and release() starts a new generation. A getUserMedia stream
// that resolves for an older generation (released, or replaced by a newer
// check, e.g. the camera was switched mid-check) is stopped at once and never
// metered, so no capture outlives the prejoin.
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
  let generation = 0;

  const stop = (s: MediaStream) => s.getTracks().forEach((t) => t.stop());
  const superseded: PrejoinResult = { ok: false, blocking: '', audioOnly: false, warning: '' };

  function release() {
    generation += 1;
    if (stream) stop(stream);
    stream = null;
    analyser = null;
    samples = null;
    void audio?.close().catch(() => undefined);
    audio = null;
  }

  // adopt keeps s only for the current generation; a late stream is stopped.
  function adopt(s: MediaStream, mine: number): boolean {
    if (mine !== generation) {
      stop(s);
      return false;
    }
    meter(s);
    return true;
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
    const mine = generation;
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
      return adopt(await media.getUserMedia({ audio: true, video: kind === 'video' }), mine) ? PREJOIN_OK : superseded;
    } catch (first) {
      if (mine !== generation) return superseded;
      if (kind !== 'video') return prejoinFromFailure(kind, 'microphone', webCaptureMessage(errorName(first), 'microphone'));
      // Which device failed? Try the microphone alone: if it works, the call
      // goes ahead with audio only.
      try {
        if (!adopt(await media.getUserMedia({ audio: true }), mine)) return superseded;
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
