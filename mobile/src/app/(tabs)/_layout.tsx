import { Redirect, Tabs } from "expo-router";
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ColorValue,
  type ImageSourcePropType,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useWorkspace } from "../../Workspace";
import { colors, leading, metrics, typeScale } from "../../mobileTheme";
import { tabBadge, unreadNotificationCount } from "../../tabBadges";
import { NoCompanyScreen } from "../../Invitations";
import chatIcon from "../../../assets/tabs/message-circle.png";
import workIcon from "../../../assets/tabs/clipboard-list.png";
import inboxIcon from "../../../assets/tabs/bell.png";
import callsIcon from "../../../assets/tabs/phone.png";
import moreIcon from "../../../assets/tabs/ellipsis.png";

function tabIcon(source: ImageSourcePropType) {
  return function TabIcon({
    color,
    focused,
  }: {
    color: ColorValue;
    focused: boolean;
  }) {
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[s.iconSlot, focused && s.selectedIcon]}
      >
        <Image
          source={source}
          resizeMode="contain"
          fadeDuration={0}
          accessible={false}
          style={[s.icon, { tintColor: color }]}
        />
      </View>
    );
  };
}
const icons = {
  chats: tabIcon(chatIcon),
  work: tabIcon(workIcon),
  inbox: tabIcon(inboxIcon),
  calls: tabIcon(callsIcon),
  more: tabIcon(moreIcon),
};
const maxLabelScale = 1.6;

function tabLabel({ children, color }: { children: string; color: ColorValue }) {
  return (
    <Text numberOfLines={1} maxFontSizeMultiplier={maxLabelScale} style={[s.label, { color }]}>
      {children}
    </Text>
  );
}

export default function Layout() {
  const w = useWorkspace();
  const { fontScale } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  if (w.restoring)
    return (
      <SafeAreaView
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          backgroundColor: colors.canvas,
        }}
      >
        <ActivityIndicator
          size="large"
          color={colors.accent}
          accessible={false}
        />
        <Text
          accessibilityRole="progressbar"
          style={{ color: colors.text, fontSize: typeScale.body }}
        >
          Checking your session…
        </Text>
      </SafeAreaView>
    );
  if (!w.session) return <Redirect href="/login" />;
  if (!w.session.companies.length) return <NoCompanyScreen />;
  const unread = unreadNotificationCount(w.foreground ? w.work : null);
  // The navigator's default height is smaller than our icon and scaled label.
  // Reserve space for its item padding as well as the operating system inset.
  const height = Math.max(60, 39 + Math.ceil(leading.meta * Math.min(fontScale, maxLabelScale))) + bottom;
  return (
    <Tabs
      key={w.session.user.id + ":" + w.company + ":" + w.policyEpoch}
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarLabelPosition: "below-icon",
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.secondary,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height,
        },
        tabBarLabel: tabLabel,
        tabBarItemStyle: s.item,
        tabBarBadgeStyle: {
          backgroundColor: colors.attention,
          color: colors.onAccent,
        },
      }}
    >
      <Tabs.Screen
        name="chats"
        options={{
          title: "Chats",
          tabBarIcon: icons.chats,
          tabBarButtonTestID: "workspace-tab-chats",
        }}
      />
      <Tabs.Screen
        name="work"
        options={{
          title: "Work",
          tabBarIcon: icons.work,
          tabBarButtonTestID: "workspace-tab-work",
        }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: "Inbox",
          tabBarIcon: icons.inbox,
          tabBarButtonTestID: "workspace-tab-inbox",
          tabBarBadge: tabBadge(unread),
          tabBarAccessibilityLabel: unread
            ? `Inbox, ${unread} unread ${unread === 1 ? "notification" : "notifications"}`
            : "Inbox",
        }}
      />
      <Tabs.Screen
        name="calls"
        options={{
          title: "Calls",
          tabBarIcon: icons.calls,
          tabBarButtonTestID: "workspace-tab-calls",
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: "More",
          tabBarIcon: icons.more,
          tabBarButtonTestID: "workspace-tab-more",
        }}
      />
    </Tabs>
  );
}

const s = StyleSheet.create({
  item: { minHeight: metrics.touch },
  label: {
    fontSize: typeScale.meta,
    lineHeight: leading.meta,
    fontWeight: "600",
  },
  iconSlot: {
    width: 36,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: metrics.radius,
  },
  selectedIcon: { backgroundColor: colors.accentSoft },
  icon: { width: 22, height: 22 },
});
