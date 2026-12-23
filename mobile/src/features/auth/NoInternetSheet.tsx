import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { border, color, messageBadge, messageShadow, motion, radius, size, space, stroke, text } from "../../ui/theme";
import { useReduceMotion } from "../../ui/useMotion";

export type NoInternetSheetProps = {
  detail?: string; // what the internet is needed for
  onRetry: () => void; // sends the same data once more
  onClose: () => void;
  style?: StyleProp<ViewStyle>; // position only
};

export const noInternetTitle = "No internet";
export const noInternetSignIn = "You need it to sign in.";

// The card of NetSignIn. It looks like a failed Message, but it belongs to its form: it goes away
// as soon as the form is sent again, and it never stays on the next page.
export function NoInternetSheet({ detail = noInternetSignIn, onRetry, onClose, style }: NoInternetSheetProps) {
  const reduceMotion = useReduceMotion();
  const [place] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) {
      place.setValue(1);
      return;
    }
    const arrive = Animated.timing(place, {
      toValue: 1,
      duration: motion.message,
      easing: Easing.bezier(...motion.arrive),
      useNativeDriver: Platform.OS !== "web",
    });
    arrive.start();
    return () => arrive.stop();
  }, [place, reduceMotion]);
  useEffect(() => {
    // iOS has no live region
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(`${noInternetTitle}. ${detail}`);
  }, [detail]);

  const Failed = icons.failed;
  return (
    <Animated.View
      role="alert"
      accessibilityLiveRegion="assertive"
      testID="no-internet"
      style={[
        styles.card,
        style,
        {
          opacity: place,
          transform: [
            { translateY: place.interpolate({ inputRange: [0, 1], outputRange: [motion.messageFrom, 0] }) },
            { scale: place.interpolate({ inputRange: [0, 1], outputRange: [motion.messageScale, 1] }) },
          ],
        },
      ]}
    >
      <View style={styles.badge}>
        <Failed size={size.icon} color={color.white} strokeWidth={stroke.strong} />
      </View>
      <View style={styles.words}>
        <Text style={styles.title}>{noInternetTitle}</Text>
        <Text style={styles.detail}>{detail}</Text>
      </View>
      <View style={styles.actions}>
        <Button label="Not now" kind="onDark" onPress={onClose} style={styles.quiet} />
        <Button label="Try again" kind="primary" icon={icons.retry} onPress={onRetry} style={styles.main} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: size.messageCard,
    borderRadius: radius.card,
    borderWidth: border.control,
    borderColor: color.white,
    backgroundColor: color.bar,
    paddingVertical: space.sm,
    paddingLeft: space.near,
    paddingRight: space.snug,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.md,
    rowGap: space.sm,
    ...messageShadow,
  },
  badge: {
    width: size.messageBadge,
    height: size.messageBadge,
    borderRadius: radius.pill,
    backgroundColor: messageBadge.failed,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  title: { ...text.rowTitle, color: color.white },
  detail: { ...text.meta, color: color.messageDetail },
  // Not now and Try again share the row 1 to 1.3. With large text they stand under each other
  actions: {
    width: "100%",
    paddingRight: space.xs,
    paddingBottom: space.xxs,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  quiet: { flexGrow: 1, flexBasis: 120 },
  main: { flexGrow: 1.3, flexBasis: 156 },
});
