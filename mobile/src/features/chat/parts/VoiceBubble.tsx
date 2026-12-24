import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
} from "react-native";
import { recordingTime } from "../../../../../shared/communication/waveform";
import { usePressOnce } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { color, radius, size, space, stroke, text } from "../../../ui/theme";
import { Bubble, SignLine, type BubbleFrameProps } from "./Bubble";
import { FILE_STATE, type FileState } from "./FileBubble";

export type VoiceBubbleProps = BubbleFrameProps & {
  length?: number; // seconds. Left out until it is known: then no number stands there
  position?: number; // seconds
  playing?: boolean;
  loading?: boolean;
  failed?: boolean; // it could not be played, a tap tries again
  note?: FileState;
  onToggle: () => void; // play or pause
  onSeek?: (seconds: number) => void; // left out while the place cannot be changed
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

// "4 minutes 12 seconds": a screen reader reads 4:12 as a time of the day
export function spokenLength(seconds: number): string {
  const all = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(all / 3600);
  const minutes = Math.floor((all % 3600) / 60);
  const rest = all % 60;
  const parts = [hours && plural(hours, "hour"), minutes && plural(minutes, "minute"), rest && plural(rest, "second")];
  return parts.filter(Boolean).join(" ") || "0 seconds";
}

// The second under the finger
export function secondsAt(x: number, width: number, length: number): number {
  return width > 0 && Number.isFinite(x) ? Math.min(1, Math.max(0, x / width)) * length : 0;
}

const STEP = 5; // seconds, for the screen reader
const DRAG_START = 6; // points, before the finger moves the place

export function VoiceBubble({
  length,
  position = 0,
  playing = false,
  loading = false,
  failed = false,
  note = "ready",
  onToggle,
  onSeek,
  ...bubble
}: VoiceBubbleProps) {
  const toggle = usePressOnce(onToggle);
  const known = length !== undefined && Number.isFinite(length) && length > 0 ? length : undefined;
  const own = bubble.own ?? false;
  const ink = own ? color.onBar : color.ink;
  const whose = own ? "your voice note" : `voice note from ${bubble.name}`;
  const now = note === "ready" ? null : FILE_STATE[note];
  const words = ["Voice note", known !== undefined && spokenLength(known), now?.words].filter(Boolean).join(", ");
  const Sign = failed ? icons.retry : playing ? icons.pause : icons.play;

  return (
    <Bubble {...bubble} words={words} controls={!now}>
      {now ? (
        <SignLine icon={now.icon} own={own}>
          {now.words}
        </SignLine>
      ) : (
        <View style={styles.all}>
          <View style={styles.row}>
            <Pressable
              onPress={toggle}
              accessibilityRole="button"
              accessibilityLabel={failed ? `Try again, ${whose}` : `${playing ? "Pause" : "Play"} ${whose}`}
              aria-busy={loading && !failed}
              style={({ pressed }) => [styles.play, pressed && styles.playPressed]}
            >
              {loading && !failed ? (
                <ActivityIndicator size="small" color={color.onOrange} />
              ) : (
                <Sign size={size.fieldIcon} color={color.onOrange} strokeWidth={stroke.icon} />
              )}
            </Pressable>
            <Place length={known} position={position} own={own} onSeek={onSeek} />
            {known === undefined ? null : (
              <Text aria-hidden style={[styles.number, { color: ink }]}>
                {recordingTime(playing || position > 0 ? Math.min(position, known) : known)}
              </Text>
            )}
          </View>
          {failed ? (
            <View accessibilityRole="alert">
              <SignLine icon={icons.failed} own={own}>
                This voice note could not be played.
              </SignLine>
            </View>
          ) : null}
        </View>
      )}
    </Bubble>
  );
}

type PlaceProps = { length?: number; position: number; own: boolean; onSeek?: (seconds: number) => void };

// How far the voice note is. A tap or a finger that moves sideways changes the place
function Place({ length, position, own, onSeek }: PlaceProps) {
  const [dragged, setDragged] = useState<number | null>(null);
  const width = useRef(0);
  const finger = useRef({ at: 0, x: 0, y: 0 });
  const at = length === undefined ? 0 : Math.min(Math.max(0, dragged ?? position), length);
  const bar = (
    <View pointerEvents="none" style={[styles.track, own && styles.trackOwn]}>
      <View style={[styles.fill, own && styles.fillOwn, { width: `${length ? (at / length) * 100 : 0}%` }]} />
    </View>
  );
  if (length === undefined || !onSeek) return <View style={styles.place}>{bar}</View>;

  const seek = (seconds: number) => onSeek(Math.min(length, Math.max(0, seconds)));
  const under = (event: GestureResponderEvent) =>
    secondsAt(finger.current.at + event.nativeEvent.pageX - finger.current.x, width.current, length);
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Place in the voice note"
      aria-valuemin={0}
      aria-valuemax={Math.ceil(length)}
      aria-valuenow={Math.floor(at)}
      aria-valuetext={`${spokenLength(at)} of ${spokenLength(length)}`}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event: AccessibilityActionEvent) =>
        seek(at + (event.nativeEvent.actionName === "increment" ? STEP : -STEP))
      }
      onLayout={(event) => {
        width.current = event.nativeEvent.layout.width;
      }}
      // Only looks where the finger starts. The list can still be scrolled from here
      onStartShouldSetResponderCapture={(event) => {
        const { locationX, pageX, pageY } = event.nativeEvent;
        finger.current = { at: locationX, x: pageX, y: pageY };
        return false;
      }}
      onMoveShouldSetResponder={(event) => {
        const across = Math.abs(event.nativeEvent.pageX - finger.current.x);
        return across > DRAG_START && across > Math.abs(event.nativeEvent.pageY - finger.current.y);
      }}
      onResponderMove={(event) => setDragged(under(event))}
      onResponderRelease={(event) => {
        seek(under(event));
        setDragged(null);
      }}
      onResponderTerminate={() => setDragged(null)}
      style={styles.place}
    >
      <Pressable
        accessible={false}
        focusable={false}
        onPress={() => seek(secondsAt(finger.current.at, width.current, length))}
        style={styles.placeTap}
      >
        {bar}
      </Pressable>
    </View>
  );
}

// 272 in the design, without the space and the edge of the bubble. Not in the theme yet: size.voiceBubble
const WIDTH = 246;

const styles = StyleSheet.create({
  all: { width: WIDTH, maxWidth: "100%" },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  play: {
    width: size.touch,
    height: size.touch,
    borderRadius: radius.pill,
    backgroundColor: color.orange,
    alignItems: "center",
    justifyContent: "center",
  },
  playPressed: { backgroundColor: color.orangePressed },
  place: { flex: 1, minHeight: size.touch, justifyContent: "center" },
  placeTap: { minHeight: size.touch, justifyContent: "center" },
  track: { height: space.snug, borderRadius: space.snug / 2, overflow: "hidden", backgroundColor: color.line },
  trackOwn: { backgroundColor: color.sub },
  fill: { height: "100%", borderRadius: space.snug / 2, backgroundColor: color.ink },
  fillOwn: { backgroundColor: color.onBar },
  number: text.metaStrong,
});
