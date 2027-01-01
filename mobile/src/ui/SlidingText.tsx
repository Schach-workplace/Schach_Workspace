// One line that slides to its end and back when it is wider than its place, as the second line of a chat in WhatsApp.
// It goes twice and then rests at the end, where the time stands. With less motion it takes two lines instead.
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import { motion } from "./theme";
import { useReduceMotion } from "./useMotion";

export type SlidingTextProps = { children: string; style?: StyleProp<TextStyle>; testID?: string };

/** The places of the line, one after the other, in points to the left. Empty: it fits. */
export function slides(text: number, room: number): number[] {
  const over = Math.ceil(text - room);
  return text > 0 && room > 0 && over > 0 ? [over, 0, over] : [];
}

export function SlidingText({ children, style, testID }: SlidingTextProps) {
  const reduce = useReduceMotion();
  const [room, setRoom] = useState(0);
  const [wide, setWide] = useState(0);
  const at = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    at.setValue(0);
    const way = reduce ? [] : slides(wide, room);
    if (!way.length) return;
    const moving = Animated.sequence(
      way.flatMap((place) => [
        Animated.delay(motion.slideRest),
        Animated.timing(at, {
          toValue: -place,
          duration: way[0] * motion.slidePoint,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    moving.start();
    return () => moving.stop();
  }, [at, children, reduce, room, wide]);

  if (reduce)
    return (
      <Text numberOfLines={2} style={style} testID={testID}>
        {children}
      </Text>
    );
  return (
    <View style={styles.room} onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.width)} testID={testID}>
      <Animated.View style={[styles.line, { transform: [{ translateX: at }] }]}>
        <Text numberOfLines={1} onLayout={({ nativeEvent }) => setWide(nativeEvent.layout.width)} style={style}>
          {children}
        </Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  room: { overflow: "hidden" },
  line: { flexDirection: "row", width: 1000 }, // more than any line, so that the text takes its own width
});
