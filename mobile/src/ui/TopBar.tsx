import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePressOnce } from "./Button";
import { icons, type AppIcon } from "./icons";
import { SlidingText } from "./SlidingText";
import { color, keepsSize, size, space, stroke, text } from "./theme";
import { useTextSize } from "./useMotion";

export type IconButtonProps = {
  icon: AppIcon;
  label: string; // spoken: the icon has no visible word
  onPress: () => void;
  tint?: string;
  back?: boolean; // the arrow at the left: wider area, larger icon
  testID?: string;
};

export type TopBarAction = Pick<IconButtonProps, "icon" | "label" | "onPress" | "testID">;

export type TopBarProps = {
  title: string;
  subtitle?: string; // code, place, "Online", "Last seen today at 4:02 pm"
  company?: { name: string; onPress?: () => void }; // second line of the main pages. onPress only with two companies or more
  large?: boolean; // main pages (Tasks, Chat, Inbox): title 26
  call?: boolean; // a running call or meeting: title 18 on one line, as in a chat
  onBack?: () => void; // every page except Home and Sign in
  backLabel?: string; // "Back to Tasks", or "Go back without saving" on a form
  before?: ReactNode; // picture of the person in a chat, logo on Home
  onTitle?: () => void; // in a chat the picture and the name open the details
  titleLabel?: string; // spoken with onTitle: "Aditi Rao. Open chat details"
  actions?: readonly TopBarAction[]; // at most three, each with a spoken label
};

// One straight charcoal bar, the same on every page. The owner chose its size: back area 48 with a 26 icon,
// row 52, and nothing between the status bar and the row.
export function TopBar({
  title,
  subtitle,
  company,
  large = false,
  call = false,
  onBack,
  backLabel = "Back",
  before,
  onTitle,
  titleLabel,
  actions = [],
}: TopBarProps) {
  const { top } = useSafeAreaInsets();
  const textSize = useTextSize();
  const beside = before !== undefined && before !== null;
  const titleStyle = beside || call ? text.cardTitle : large ? text.tabTitle : text.screenTitle;
  // Beside a picture or over a call the bar must stay low. The whole name stands in the details
  const mostLines = beside || call ? 2 : undefined;
  // A task may have 200 letters: without an end they fill the whole page, and nothing of the task is left to see.
  // Four large lines hold about as many words as the two lines of the normal size
  const mostTitleLines = mostLines ?? 4;
  const words = (
    <>
      {before}
      <View style={styles.names}>
        <Text
          accessibilityRole="header"
          numberOfLines={textSize.large ? mostTitleLines : onTitle || call ? 1 : 2}
          // InboxLarge draws this title at 39, that is 1.5 times. It is larger than all other text also then.
          // In a chat three icons stand beside the name: larger than 1.5 a name such as "Phoenix" breaks in two
          maxFontSizeMultiplier={large || beside ? 1.5 : undefined} // check-ui-ok
          style={[titleStyle, styles.title]}
        >
          {title}
        </Text>
        {company ? (
          <CompanyLine {...company} />
        ) : subtitle && beside && !textSize.large ? (
          // "Last seen yesterday at 4:02 pm" is wider than its place beside three icons
          <SlidingText style={[text.time, styles.second]}>{subtitle}</SlidingText>
        ) : subtitle ? (
          <Text numberOfLines={textSize.large ? mostLines : 1} style={[beside ? text.time : text.meta, styles.second]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </>
  );
  return (
    <View style={[styles.bar, large && styles.main, large && beside && styles.home, { paddingTop: top, paddingLeft: onBack ? space.xxs : beside ? space.lg : space.md }]}>
      {onBack ? <IconButton icon={icons.back} label={backLabel} onPress={onBack} back /> : null}
      {onTitle ? (
        <Pressable
          onPress={onTitle}
          accessibilityRole="button"
          accessibilityLabel={titleLabel ?? [title, subtitle].filter(Boolean).join(", ")}
          style={({ pressed }) => [styles.words, styles.person, pressed && styles.pressed]}
        >
          {words}
        </Pressable>
      ) : (
        <View style={styles.words}>{words}</View>
      )}
      {actions.map((action) => (
        <View key={action.label} style={large && styles.mainAction}>
          <IconButton {...action} />
        </View>
      ))}
    </View>
  );
}

function CompanyLine({ name, onPress }: { name: string; onPress?: () => void }) {
  if (!onPress) return <Text style={[text.meta, styles.second]}>{name}</Text>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}. Switch company`}
      style={({ pressed }) => [styles.company, pressed && styles.pressed]}
    >
      <Text style={[text.meta, styles.second, styles.companyName]}>{name}</Text>
      <icons.chooseOne size={size.metaIcon} color={color.onBarSub} strokeWidth={stroke.icon} style={keepsSize} />
    </Pressable>
  );
}

export function IconButton({
  icon: Icon,
  label,
  onPress,
  tint = color.onBar,
  back = false,
  testID,
}: IconButtonProps) {
  const press = usePressOnce(onPress);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => [styles.icon, back && styles.back, pressed && styles.pressed]}
    >
      <Icon size={back ? size.topBarBackIcon : size.topBarIcon} color={tint} strokeWidth={stroke.icon} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: color.bar,
    paddingRight: space.xs,
    paddingBottom: size.topBarBottom,
    borderBottomWidth: size.topBarLine,
    borderBottomColor: color.bar,
    flexDirection: "row",
    alignItems: "center",
  },
  main: { paddingRight: space.sm, paddingBottom: size.topBarBottomMain },
  home: { paddingBottom: size.topBarBottom, borderBottomWidth: 0 }, // 58 in the design, without the closing line
  words: { flex: 1, minWidth: 0, minHeight: size.topBar, flexDirection: "row", alignItems: "center", gap: space.sm },
  person: { gap: space.snug },
  names: { flex: 1, minWidth: 0, justifyContent: "center", paddingHorizontal: space.xs },
  title: { color: color.onBar },
  second: { color: color.onBarSub },
  // The line is drawn 20 high but can be pressed on 44: the space around it lies over its neighbours
  company: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    minHeight: size.touch,
    paddingVertical: space.md,
    marginVertical: -space.md,
    paddingRight: space.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  companyName: { flexShrink: 1 },
  icon: { width: size.topBarAction, height: size.topBar, alignItems: "center", justifyContent: "center" },
  mainAction: { marginLeft: space.xs },
  back: { width: size.topBarBack },
  pressed: { opacity: 0.6 },
});
