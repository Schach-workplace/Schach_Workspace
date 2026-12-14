export const waveformLimit = 1024 * 1024;
export const waveformBarCount = 36;

export interface VoiceWaveform {
  duration: number;
  bars: number[];
}

export function waveformPeaks(channels: Float32Array[], length: number) {
  const bars = Array.from({ length: waveformBarCount }, (_, index) => {
    const start = Math.floor((index * length) / waveformBarCount);
    const end = Math.floor(((index + 1) * length) / waveformBarCount);
    const stride = Math.max(1, Math.floor((end - start) / 128));
    let peak = 0;
    for (const samples of channels) {
      for (let position = start; position < end; position += stride)
        peak = Math.max(peak, Math.abs(samples[position]));
    }
    return peak;
  });
  const scale = Math.max(0.03, ...bars);
  return bars.map((peak) => Math.max(0.12, peak / scale));
}

export function recordingTime(seconds: number) {
  const time = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return Math.floor(time / 60) + ":" + String(time % 60).padStart(2, "0");
}
