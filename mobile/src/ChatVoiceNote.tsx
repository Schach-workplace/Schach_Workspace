import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { Pressable, Text, Box } from "./GluestackUI";
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { recordingTime } from "../../shared/communication/waveform";
import type { MessageRecording } from "../../shared/communication/media";
import { colors, metrics, space, typeScale } from "./mobileTheme";
import { useVoiceWaveform } from "./VoiceWaveforms";
import { CALL_AUDIO_PLAY, callHoldsAudio, stopForCall, useCallHoldsAudio } from "./callAudio";

type VoiceNoteProps = {
  recording: MessageRecording;
  uri: string;
  headers: Record<string, string>;
  token: string;
  active: boolean;
  onPlay: () => void;
  onDownload: () => void;
};

export default function ChatVoiceNote({ recording, uri, headers, token, active, onPlay, onDownload }: VoiceNoteProps) {
  const waveform = useVoiceWaveform(uri, token, recording.size);
  const card = { name: recording.fileName, bars: waveform?.bars, onDownload };
  // T041: a call owns the audio session. A note it stopped waits to be played
  // again by the person; it does not start by itself when the call ends.
  const inCall = useCallHoldsAudio();
  const [stopped, setStopped] = useState(false);
  const [blocked, setBlocked] = useState(false);
  if (active && inCall && !stopped) setStopped(true);
  if (!inCall && blocked) setBlocked(false);
  return active && !inCall && !stopped ? (
    <PlayingVoiceNote {...card} uri={uri} headers={headers} decodedDuration={waveform?.duration} />
  ) : (
    <VoiceCard
      {...card}
      duration={waveform?.duration ?? 0}
      notice={blocked ? CALL_AUDIO_PLAY : ""}
      onToggle={() => {
        if (callHoldsAudio()) {
          setBlocked(true);
          return;
        }
        setStopped(false);
        onPlay();
      }}
    />
  );
}

type VoiceCardProps = {
  name: string;
  bars?: number[];
  duration: number;
  current?: number;
  playing?: boolean;
  loading?: boolean;
  failed?: boolean;
  notice?: string;
  onToggle: () => void;
  onDownload: () => void;
  onSeek?: (seconds: number) => void;
};

function PlayingVoiceNote({ uri, headers, decodedDuration, ...card }: Pick<VoiceCardProps, "name" | "bars" | "onDownload"> & {
  uri: string;
  headers: Record<string, string>;
  decodedDuration?: number;
}) {
  const source = useMemo(() => ({ uri, headers }), [uri, headers]);
  const player = useAudioPlayer(source, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    // Paused before the call's session starts (see callAudio.ts).
    const done = stopForCall(() => {
      mounted.current = false;
      player.pause();
      return true;
    });
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).then(() => {
      if (mounted.current) player.play();
    }).catch(() => { if (mounted.current) setFailed(true); });
    return () => {
      mounted.current = false;
      done();
    };
  }, [player]);

  const duration = Number.isFinite(status.duration) && status.duration > 0 ? status.duration : decodedDuration ?? 0;
  function seek(seconds: number) {
    void player.seekTo(seconds).catch(() => { if (mounted.current) setFailed(true); });
  }
  function toggle() {
    if (status.playing) {
      player.pause();
    } else if (status.didJustFinish || (duration > 0 && status.currentTime >= duration - 0.05)) {
      void player.seekTo(0).then(() => {
        if (mounted.current) player.play();
      }).catch(() => { if (mounted.current) setFailed(true); });
    } else {
      player.play();
    }
  }
  return (
    <VoiceCard
      {...card}
      duration={duration}
      current={status.currentTime}
      playing={status.playing}
      loading={!status.isLoaded && !status.didJustFinish}
      failed={failed || ("error" in status && !!status.error)}
      onToggle={toggle}
      onSeek={status.isLoaded && duration > 0 ? seek : undefined}
    />
  );
}

function VoiceCard({ name, bars, duration, current = 0, playing, loading, failed, notice, onToggle, onDownload, onSeek }: VoiceCardProps) {
  const [trackWidth, setTrackWidth] = useState(0);
  const position = Math.min(Math.max(0, current), duration);
  const fraction = duration > 0 ? position / duration : 0;
  function seek(seconds: number) {
    onSeek?.(Math.max(0, Math.min(duration, seconds)));
  }
  return (
    <Box style={styles.card}>
      <Box style={styles.row}>
        <Pressable accessibilityRole="button" accessibilityLabel={(playing ? "Pause " : "Play ") + name}
          accessibilityState={{ busy: !!loading && !failed, disabled: !!failed }}
          disabled={failed} onPress={onToggle}
          style={({ pressed }) => [styles.playButton, pressed && styles.playPressed, failed && styles.disabled]}>
          {playing ? (
            <Box style={styles.pauseIcon} accessible={false}>
              <Box style={styles.pauseBar} /><Box style={styles.pauseBar} />
            </Box>
          ) : <Box style={styles.playIcon} accessible={false} />}
        </Pressable>
        <Box style={styles.content}>
          <Pressable accessibilityRole="adjustable" accessibilityLabel={"Seek in " + name}
            accessibilityState={{ disabled: !onSeek }}
            accessibilityValue={{ min: 0, max: Math.ceil(duration), now: Math.floor(position),
              text: recordingTime(position) + " of " + recordingTime(duration) }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={({ nativeEvent }) => seek(position + (nativeEvent.actionName === "increment" ? 5 : -5))}
            disabled={!onSeek}
            onLayout={({ nativeEvent }) => setTrackWidth(nativeEvent.layout.width)}
            onPress={({ nativeEvent }) => { if (trackWidth > 0) seek(nativeEvent.locationX / trackWidth * duration); }}
            style={styles.seek}>
            {bars?.length ? (
              <Box style={styles.waveform} accessible={false} pointerEvents="none">
                {bars.map((level, index) => (
                  <Box key={index} style={[
                    styles.bar, { height: `${level * 100}%` },
                    (index + 0.5) / bars.length <= fraction && styles.played,
                  ]} />
                ))}
              </Box>
            ) : (
              <Box style={styles.track} accessible={false} pointerEvents="none">
                <Box style={[styles.trackFill, { width: `${fraction * 100}%` }]} />
              </Box>
            )}
          </Pressable>
          <Text style={styles.time}>
            {loading && !failed ? "Loading…" : duration > 0
              ? recordingTime(position) + " / " + recordingTime(duration)
              : "0:00"}
          </Text>
        </Box>
        <Pressable accessibilityRole="button" accessibilityLabel={"Download " + name} onPress={onDownload}
          style={({ pressed }) => [styles.download, pressed && styles.downloadPressed]}>
          <Text style={styles.downloadIcon} accessible={false}>↓</Text>
        </Pressable>
      </Box>
      {!!notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
      {failed && <Text accessibilityRole="alert" style={styles.error}>This audio could not play here.</Text>}
    </Box>
  );
}

const styles = StyleSheet.create({
  card: {
    width: 288, maxWidth: "100%", paddingHorizontal: space.sm, paddingBottom: space.xs,
    marginTop: space.xs, borderColor: colors.border, borderWidth: 1,
    borderRadius: metrics.panelRadius, backgroundColor: colors.surface,
  },
  row: { flexDirection: "row", alignItems: "center", gap: space.xs },
  playButton: {
    width: metrics.touch, height: metrics.touch, borderRadius: metrics.touch / 2,
    backgroundColor: colors.accent, alignItems: "center", justifyContent: "center",
  },
  playPressed: { backgroundColor: colors.accentPressed },
  disabled: { opacity: 0.55 },
  playIcon: {
    width: 0, height: 0, borderTopWidth: 8, borderBottomWidth: 8, borderLeftWidth: 13, marginStart: 3,
    borderTopColor: "transparent", borderBottomColor: "transparent", borderLeftColor: colors.onAccent,
  },
  pauseIcon: { flexDirection: "row", gap: 4 },
  pauseBar: { width: 4, height: 15, borderRadius: 2, backgroundColor: colors.onAccent },
  content: { flex: 1, minWidth: 0 },
  seek: { minHeight: metrics.touch, justifyContent: "center" },
  waveform: { flexDirection: "row", alignItems: "center", gap: 2, height: 24 },
  bar: { flex: 1, borderRadius: 2, backgroundColor: colors.controlBorder },
  played: { backgroundColor: colors.accent },
  track: { height: 4, borderRadius: 4, overflow: "hidden", backgroundColor: colors.border },
  trackFill: { height: "100%", backgroundColor: colors.accent },
  time: { marginTop: -space.xs, fontSize: typeScale.meta, color: colors.secondary, fontVariant: ["tabular-nums"] },
  download: { width: metrics.touch, height: metrics.touch, justifyContent: "center", alignItems: "center", borderRadius: metrics.radius },
  downloadPressed: { backgroundColor: colors.surfaceMuted },
  downloadIcon: { color: colors.secondary, fontSize: typeScale.title, fontWeight: "600" },
  notice: { color: colors.secondary, paddingBottom: space.sm, fontSize: typeScale.meta },
  error: { color: colors.error, paddingBottom: space.sm, fontSize: typeScale.meta },
});
