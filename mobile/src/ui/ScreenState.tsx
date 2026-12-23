import { StyleSheet, Text, View } from "react-native";
import { Button } from "./Button";
import type { AppIcon } from "./icons";
import { color, radius, size, space, stroke, text } from "./theme";

export type StateAction = { label: string; icon?: AppIcon; onPress: () => void };

export type ScreenStateProps = {
  icon: AppIcon;
  title: string; // "KPIs need internet"
  detail: string; // one sentence that says what to do
  action?: StateAction;
  secondAction?: StateAction; // quiet, after the first: "Open phone settings"
};

const ICON = 50;

// Empty, failed, no internet or no right to see it, for a whole page.
export function ScreenState({ icon: Icon, title, detail, action, secondAction }: ScreenStateProps) {
  return (
    <View style={styles.page}>
      <View style={styles.circle}>
        <Icon size={ICON} color={color.ink} strokeWidth={stroke.icon} />
      </View>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={styles.detail}>{detail}</Text>
      {action || secondAction ? (
        <View style={styles.actions}>
          {action ? <Button kind="dark" {...action} /> : null}
          {secondAction ? <Button kind="line" {...secondAction} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: space.xl * 2,
    paddingHorizontal: space.block,
  },
  circle: {
    width: size.stateCircle,
    height: size.stateCircle,
    borderRadius: radius.pill,
    backgroundColor: color.soft,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { ...text.tabTitle, color: color.ink, textAlign: "center", marginTop: space.block + space.xxs, marginBottom: space.sm },
  detail: { ...text.lead, color: color.sub, textAlign: "center", maxWidth: 300 },
  actions: {
    marginTop: space.block + space.xxs,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: space.near,
  },
});
