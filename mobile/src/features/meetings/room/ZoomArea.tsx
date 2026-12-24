// M9-T11.2: two fingers make the shared screen larger, one finger moves it. The buttons beside it change `zoom`.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, StyleSheet, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from "react-native";

export const ZOOM_MAX = 4;
export const nextZoom = (zoom: number, by: 1 | -1) => Math.min(ZOOM_MAX, Math.max(1, Math.round(zoom + by)));

const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

type Fingers = { count: number; x: number; y: number; spread: number };

function fingersOf({ nativeEvent }: GestureResponderEvent): Fingers {
  const [a, b] = nativeEvent.touches;
  if (a && b)
    return {
      count: 2,
      x: (a.pageX + b.pageX) / 2,
      y: (a.pageY + b.pageY) / 2,
      spread: Math.max(1, Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY)),
    };
  const one = a ?? nativeEvent;
  return { count: 1, x: one.pageX, y: one.pageY, spread: 1 };
}

export type ZoomAreaProps = {
  zoom: number;
  onZoom: (zoom: number) => void;
  label: string; // spoken: "Screen of Ananya"
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

export function ZoomArea({ zoom, onZoom, label, style, children }: ZoomAreaProps) {
  const [scale] = useState(() => new Animated.Value(zoom));
  const [offset] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));
  const box = useRef({ width: 0, height: 0 });
  const now = useRef({ zoom, x: 0, y: 0 });
  // Where the fingers and the picture were when this number of fingers began to move
  const from = useRef<{ fingers: Fingers; zoom: number; x: number; y: number } | null>(null);

  const put = (next: { zoom: number; x: number; y: number }) => {
    const big = within(next.zoom, 1, ZOOM_MAX);
    // The edge of the picture never comes inside of the frame
    const wide = (box.current.width * (big - 1)) / 2;
    const high = (box.current.height * (big - 1)) / 2;
    now.current = { zoom: big, x: within(next.x, -wide, wide), y: within(next.y, -high, high) };
    scale.setValue(big);
    offset.setValue({ x: now.current.x, y: now.current.y });
  };
  const latest = useRef(put);
  useEffect(() => {
    latest.current = put;
  });
  useEffect(() => {
    if (now.current.zoom !== zoom) latest.current({ ...now.current, zoom });
  }, [zoom]);

  const begin = (event: GestureResponderEvent) => {
    from.current = { fingers: fingersOf(event), ...now.current };
  };
  const move = (event: GestureResponderEvent) => {
    const fingers = fingersOf(event);
    if (from.current?.fingers.count !== fingers.count) return begin(event);
    const { zoom: start, x, y, fingers: first } = from.current;
    put({ zoom: (start * fingers.spread) / first.spread, x: x + fingers.x - first.x, y: y + fingers.y - first.y });
  };
  const end = () => {
    from.current = null;
    if (now.current.zoom !== zoom) onZoom(now.current.zoom);
  };

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      testID="meeting-shared-screen"
      style={[styles.area, style]}
      onLayout={({ nativeEvent }) => {
        box.current = nativeEvent.layout;
      }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={begin}
      onResponderMove={move}
      onResponderRelease={end}
      onResponderTerminate={end}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [...offset.getTranslateTransform(), { scale }] }]}>
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({ area: { overflow: "hidden" } });
