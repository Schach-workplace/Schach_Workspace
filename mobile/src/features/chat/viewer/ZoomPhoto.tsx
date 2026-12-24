import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, View, type GestureResponderEvent } from "react-native";
import { motion } from "../../../ui/theme";
import { useReduceMotion } from "../../../ui/useMotion";

export type ZoomPhotoProps = {
  uri: string;
  onFail: () => void;
  // A finger that moves sideways goes to the next photo of the message
  onPrevious?: () => void;
  onNext?: () => void;
};

const ZOOM = 2.5;
const ZOOM_MS = 250;
const DRAG_STARTS = 10;
const SWIPE = 60;

const clamp = (value: number, most: number) => Math.min(most, Math.max(-most, value));

// The photo over the whole stage. A tap makes it larger, then a finger moves it
export function ZoomPhoto({ uri, onFail, onPrevious, onNext }: ZoomPhotoProps) {
  const reduceMotion = useReduceMotion();
  const [zoomed, setZoomed] = useState(false);
  const [scale] = useState(() => new Animated.Value(1));
  const [offset] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));
  const stage = useRef({ width: 0, height: 0 });
  const left = useRef({ x: 0, y: 0 }); // where the last drag ended
  const start = useRef<{ x: number; y: number } | null>(null);
  useEffect(
    () => () => {
      scale.stopAnimation();
      offset.stopAnimation();
    },
    [scale, offset],
  );

  const moved = ({ nativeEvent }: GestureResponderEvent) => ({
    dx: nativeEvent.pageX - (start.current?.x ?? nativeEvent.pageX),
    dy: nativeEvent.pageY - (start.current?.y ?? nativeEvent.pageY),
  });
  const place = (event: GestureResponderEvent) => {
    const { dx, dy } = moved(event);
    const { width, height } = stage.current;
    return {
      x: clamp(left.current.x + dx, (width * (ZOOM - 1)) / 2),
      y: clamp(left.current.y + dy, (height * (ZOOM - 1)) / 2),
    };
  };
  const release = (event: GestureResponderEvent) => {
    if (zoomed) left.current = place(event);
    else {
      const { dx } = moved(event);
      if (dx >= SWIPE) onPrevious?.();
      else if (dx <= -SWIPE) onNext?.();
    }
    start.current = null;
  };

  const zoom = () => {
    const move = {
      duration: reduceMotion ? 0 : ZOOM_MS,
      easing: Easing.bezier(...motion.arrive),
      useNativeDriver: Platform.OS !== "web",
    };
    left.current = { x: 0, y: 0 };
    setZoomed(!zoomed);
    Animated.parallel([
      Animated.timing(scale, { toValue: zoomed ? 1 : ZOOM, ...move }),
      Animated.timing(offset, { toValue: { x: 0, y: 0 }, ...move }),
    ]).start();
  };

  return (
    <View
      style={styles.stage}
      onLayout={({ nativeEvent }) => {
        stage.current = nativeEvent.layout;
      }}
      onStartShouldSetResponderCapture={({ nativeEvent }) => {
        start.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };
        return false; // a tap still belongs to the photo
      }}
      onMoveShouldSetResponderCapture={(event) => {
        if (!start.current) return false;
        const { dx, dy } = moved(event);
        if (zoomed) return Math.hypot(dx, dy) >= DRAG_STARTS;
        return Math.abs(dx) >= DRAG_STARTS && Math.abs(dx) > Math.abs(dy);
      }}
      onResponderMove={(event) => {
        if (zoomed) offset.setValue(place(event));
      }}
      onResponderRelease={release}
      onResponderTerminate={release}
    >
      <Animated.View style={[styles.stage, { transform: [...offset.getTranslateTransform(), { scale }] }]}>
        <Pressable
          onPress={zoom}
          accessibilityRole="imagebutton"
          accessibilityLabel={zoomed ? "Photo. Tap to make it smaller" : "Photo. Tap to zoom"}
          testID="viewer-photo"
          style={styles.stage}
        >
          {/* memory: a photo of a chat is never stored on the phone */}
          <Image source={{ uri }} contentFit="contain" cachePolicy="memory" onError={onFail} style={styles.stage} />
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, alignSelf: "stretch", overflow: "hidden" },
});
