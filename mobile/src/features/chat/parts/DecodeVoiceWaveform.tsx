import { useMemo } from "react";
import { DomWebView } from "@expo/dom-webview";
import { waveformBarCount, type VoiceWaveform } from "../../../../../shared/communication/waveform";

function decodePage(data: string) {
  // Only the already-authorized bytes enter this isolated page. It has no
  // credentials, external scripts, file access or network requests.
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">
<script>
addEventListener("load", async () => {
  let result = null;
  try {
    const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), byte => byte.charCodeAt(0));
    const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes.buffer);
    const count = ${waveformBarCount};
    const bars = Array(count).fill(0);
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const samples = audio.getChannelData(channel);
      for (let i = 0; i < count; i++) {
        const start = Math.floor(i * audio.length / count);
        const end = Math.floor((i + 1) * audio.length / count);
        const stride = Math.max(1, Math.floor((end - start) / 128));
        for (let sample = start; sample < end; sample += stride)
          bars[i] = Math.max(bars[i], Math.abs(samples[sample]));
      }
    }
    const scale = Math.max(0.03, ...bars);
    result = { duration: audio.duration, bars: bars.map(peak => Math.max(0.12, peak / scale)) };
  } catch {}
  window.ReactNativeWebView.postMessage(JSON.stringify(result));
});
</script>`;
}

export type DecodeVoiceWaveformProps = {
  data: string; // the voice note, base64
  onDecoded: (waveform: VoiceWaveform | null) => void;
};

// Works out the length of a voice note, in a page that nobody sees
export function DecodeVoiceWaveform({ data, onDecoded }: DecodeVoiceWaveformProps) {
  const source = useMemo(() => ({ uri: "data:text/html;charset=utf-8," + encodeURIComponent(decodePage(data)) }), [data]);
  return (
    <DomWebView
      source={source}
      style={{ width: 1, height: 1 }}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      onMessage={({ nativeEvent }) => {
        try {
          const value = JSON.parse(nativeEvent.data);
          if (value && typeof value.duration === "number" && Number.isFinite(value.duration) &&
              value.duration > 0 && Array.isArray(value.bars) && value.bars.length === waveformBarCount &&
              value.bars.every((bar: unknown) => typeof bar === "number" && bar >= 0 && bar <= 1)) {
            onDecoded(value);
            return;
          }
        } catch {
          // Without an answer the bubble shows no length until the note is played.
        }
        onDecoded(null);
      }}
    />
  );
}
