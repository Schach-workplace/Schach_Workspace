// No drawing: follows ChatOneInCall
// M8-T11.5: what people say, as text over the lower edge of the call. Three lines; older lines are above them.
import { useRef, type ComponentRef } from "react";
import { ScrollView, StyleSheet, Text, useWindowDimensions, type StyleProp, type ViewStyle } from "react-native";
import { CAPTION_COLORS, CAPTION_TEXT_SIZE, type CaptionLine } from "../../../../../shared/communication/callCaptions";
import { font, radius, space } from "../../../ui/theme";
import { useCaptionDisplay } from "./useCallCaptions";

export type CaptionBandProps = {
  lines: readonly CaptionLine[];
  /** This phone receives captions now. */
  live: boolean;
  style?: StyleProp<ViewStyle>; // position only
};

const LINES = 3;
const LINE_HEIGHT = 1.4;
const AT_END = 24; // points from the end that still count as the end

export function CaptionBand({ lines, live, style }: CaptionBandProps) {
  const display = useCaptionDisplay();
  const { fontScale } = useWindowDimensions();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // Who reads older lines is not pulled down again
  const follow = useRef(true);
  if (!display.shown) return null;
  const palette = CAPTION_COLORS[display.contrast];
  const fontSize = CAPTION_TEXT_SIZE[display.size];
  const lineHeight = Math.round(fontSize * LINE_HEIGHT);
  const words = { color: palette.text, fontFamily: font.medium, fontSize, lineHeight };
  return (
    <ScrollView
      ref={scroll}
      accessibilityLabel="Captions"
      testID="call-captions"
      style={[styles.band, { backgroundColor: palette.background, maxHeight: LINES * lineHeight * fontScale + 2 * space.near }, style]}
      contentContainerStyle={styles.inside}
      scrollEventThrottle={100}
      onScroll={({ nativeEvent: { contentSize, contentOffset, layoutMeasurement } }) => {
        follow.current = contentSize.height - contentOffset.y - layoutMeasurement.height < AT_END;
      }}
      onContentSizeChange={() => {
        if (follow.current) scroll.current?.scrollToEnd({ animated: false });
      }}
    >
      {lines.map((line, index) => (
        <Text
          key={line.id}
          accessible
          accessibilityLanguage={line.language || undefined}
          accessibilityLabel={`${line.speakerName}: ${line.text}`}
          // Only the newest line is read by itself, so nothing is said twice
          accessibilityLiveRegion={display.announce && index === lines.length - 1 ? "polite" : "none"}
          style={words}
        >
          <Text style={{ color: palette.speaker, fontFamily: font.bold }}>{`${line.speakerName} `}</Text>
          {line.text}
        </Text>
      ))}
      {lines.length ? null : (
        <Text style={words}>{live ? "Captions are on. Nobody has said anything yet." : "Captions begin when you are connected."}</Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  band: { flexGrow: 0, borderRadius: radius.field },
  inside: { paddingVertical: space.near, paddingHorizontal: space.wide },
});
