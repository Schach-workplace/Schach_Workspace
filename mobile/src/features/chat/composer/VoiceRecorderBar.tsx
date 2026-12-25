import { useAudioPlayerStatus, useAudioRecorderState } from "expo-audio";
import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { recordingTime } from "../../../../../shared/communication/waveform";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { color, radius, size, space, text } from "../../../ui/theme";
import { useReduceMotion } from "../../../ui/useMotion";
import { spokenLength } from "../parts/VoiceBubble";
import { BarButton } from "./BarButton";
import type { VoiceNote } from "./useVoiceNote";

export type VoiceRecorderBarProps = { voice: VoiceNote };

// Takes the place of the message box while a voice note is recorded, and while a finished one waits.
export function VoiceRecorderBar({ voice }: VoiceRecorderBarProps) {
  const [asking, setAsking] = useState(false);
  const { recording, busy } = voice;
  return (
    <View style={styles.row} testID="voice-bar">
      {!busy ? (
        <BarButton
          place="bar"
          icon={icons.remove}
          label={recording ? "Delete recording" : "Delete voice note"}
          onPress={voice.maybeSent && !recording ? () => setAsking(true) : voice.remove}
          testID="voice-delete"
        />
      ) : voice.canCancel ? (
        <BarButton place="bar" icon={icons.close} label="Stop sending" onPress={voice.cancel} />
      ) : null}
      {recording ? <Recording voice={voice} /> : <Kept voice={voice} />}
      <BarButton
        place="main"
        icon={icons.send}
        label="Send voice note"
        busy={busy}
        busyLabel="Sending voice note"
        onPress={voice.send}
        testID="voice-send"
      />
      <ConfirmSheet
        open={asking}
        title="Delete this voice note?"
        detail="Sending did not finish. The note can already be in the chat."
        confirmLabel="Delete"
        confirmIcon={icons.remove}
        danger
        final
        onConfirm={() => {
          setAsking(false);
          voice.remove();
        }}
        onClose={() => setAsking(false)}
      />
    </View>
  );
}

const SAMPLE = 100; // milliseconds between two bars
const BARS = 13;
const QUIET = -60; // decibels. Less than this is a quiet room
const LOWEST = 4;
const HIGHEST = 30;
const SILENCE: readonly number[] = Array.from({ length: BARS }, () => LOWEST);

/** The measured level (decibels, 0 is the loudest) as the height of a bar. Not measured: the lowest bar. */
export function barHeight(level: number | undefined): number {
  if (level === undefined || !Number.isFinite(level)) return LOWEST;
  const part = Math.min(1, Math.max(0, 1 - level / QUIET));
  return Math.round(LOWEST + part * (HIGHEST - LOWEST));
}

function Recording({ voice }: VoiceRecorderBarProps) {
  const now = useAudioRecorderState(voice.recorder, SAMPLE);
  const reduceMotion = useReduceMotion();
  const [wave, setWave] = useState({ from: now, bars: SILENCE });
  if (wave.from !== now)
    setWave({ from: now, bars: now.isRecording ? [...wave.bars.slice(1), barHeight(now.metering)] : wave.bars });
  const seconds = now.durationMillis / 1000;
  const { paused } = voice;
  const time = (
    <Text
      accessibilityRole="timer"
      accessibilityLabel={`${paused ? "Paused" : "Recording"}, ${spokenLength(seconds)}`}
      style={styles.time}
      testID="voice-time"
    >
      {recordingTime(seconds)}
    </Text>
  );
  return (
    <Pill>
      {paused ? null : <View style={styles.dot} />}
      {paused ? null : time}
      {paused ? (
        <View style={styles.paused}>
          {time}
          <Text accessibilityLiveRegion="polite" style={styles.pausedWord}>
            Paused
          </Text>
        </View>
      ) : (
        <View aria-hidden style={styles.wave} testID="voice-wave">
          {(reduceMotion ? SILENCE : wave.bars).map((height, at) => (
            <View key={at} style={[styles.bar, { height }]} />
          ))}
        </View>
      )}
      <BarButton
        place="pill"
        icon={paused ? icons.micOn : icons.pause}
        label={paused ? "Go on recording" : "Pause recording"}
        onPress={paused ? voice.goOn : voice.pause}
        testID="voice-pause"
      />
    </Pill>
  );
}

function Kept({ voice }: VoiceRecorderBarProps) {
  const { playing, currentTime, duration } = useAudioPlayerStatus(voice.player);
  const known = Number.isFinite(duration) && duration > 0;
  const words = !voice.busy
    ? "Voice note"
    : voice.waiting
      ? "Waiting for internet"
      : voice.percent === undefined
        ? "Sending"
        : `Sending, ${voice.percent}%`;
  return (
    <Pill>
      {known && !voice.busy ? (
        <Text accessibilityLabel={spokenLength(playing ? currentTime : duration)} style={styles.time}>
          {recordingTime(playing ? currentTime : duration)}
        </Text>
      ) : null}
      <Text accessibilityLiveRegion={voice.waiting ? "polite" : "none"} style={styles.words}>
        {words}
      </Text>
      {voice.busy ? null : (
        <BarButton
          place="pill"
          icon={playing ? icons.pause : icons.play}
          label={playing ? "Pause voice note" : "Play voice note"}
          onPress={playing ? voice.stopPlaying : voice.play}
          testID="voice-play"
        />
      )}
    </Pill>
  );
}

const Pill = ({ children }: { children: ReactNode }) => <View style={styles.pill}>{children}</View>;

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.snug },
  pill: {
    flex: 1,
    minWidth: 0,
    minHeight: size.composer,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
    borderRadius: radius.composer,
    backgroundColor: color.barRaised,
  },
  dot: { width: size.unread, height: size.unread, borderRadius: size.unread / 2, backgroundColor: color.recording },
  // 38: the bars do not jump when the time gets wider
  time: { ...text.rowTitle, minWidth: 38, flexShrink: 0, color: color.onBar },
  // Large text moves the word under the time
  paused: { flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.near },
  pausedWord: { ...text.meta, color: color.onBar },
  words: { ...text.meta, flex: 1, color: color.onBar, paddingVertical: space.xs },
  wave: {
    flex: 1,
    minWidth: 0,
    height: HIGHEST,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    overflow: "hidden",
  },
  bar: { flexShrink: 0, width: space.xs, borderRadius: space.xxs, backgroundColor: color.onBar },
});
