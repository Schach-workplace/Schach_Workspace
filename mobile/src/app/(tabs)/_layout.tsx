import { Redirect, Tabs } from "expo-router";
import { StyleSheet, useWindowDimensions, type ColorValue, type ImageSourcePropType } from "react-native";
import { Spinner, Image, Text, Box } from "../../GluestackUI";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useWorkspace } from "../../Workspace";
import { colors, leading, metrics, typeScale } from "../../mobileTheme";
import { NoCompanyScreen } from "../../Invitations";
import { usePalette } from "../../design/theme";
import { unreadNotificationCount } from "../../tabBadges";
import { inboxIndicator } from "../../../../shared/workspaceNavigation";
import homeIcon from "../../../assets/tabs/layout-dashboard.png";
import workIcon from "../../../assets/tabs/clipboard-list.png";
import inboxIcon from "../../../assets/tabs/bell.png";
import connectIcon from "../../../assets/tabs/message-circle.png";
import moreIcon from "../../../assets/tabs/menu.png";

export const unstable_settings = { anchor: "home" };

function tabIcon(source: ImageSourcePropType) {
  return function TabIcon({
    color,
    focused,
  }: {
    color: ColorValue;
    focused: boolean;
  }) {
    return (
      <Box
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
      </Box>
    );
  };
}
const quickTabs = [
  { name: "home", label: "Home", icon: tabIcon(homeIcon), testID: "workspace-tab-home" },
  { name: "work", label: "Tasks", icon: tabIcon(workIcon), testID: "workspace-tab-work" },
  { name: "chats", label: "Chat", icon: tabIcon(connectIcon), testID: "workspace-tab-connect" },
  { name: "inbox", label: "Inbox", icon: tabIcon(inboxIcon), testID: "workspace-tab-inbox" },
  { name: "more", label: "More", icon: tabIcon(moreIcon), testID: "workspace-tab-more" },
] as const;
// Keep these routes openable from More and deep links. On SDK 58, href: null
// redirects away from an active hidden tab.
const directoryTabOptions = {
  tabBarButton: () => null,
  tabBarItemStyle: { display: "none" as const },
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
  const palette = usePalette();
  const inbox = inboxIndicator(unreadNotificationCount(
    w.foreground && w.work?.company.id === w.company ? w.work : null,
  ));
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
          backgroundColor: palette.canvas,
        }}
      >
        <Spinner
          size="large"
          color={palette.accent}
          accessible={false}
        />
        <Text
          accessibilityRole="progressbar"
          style={{ color: palette.text, fontSize: typeScale.body }}
        >
          Checking your session…
        </Text>
      </SafeAreaView>
    );
  if (!w.session) return <Redirect href="/login" />;
  if (!w.session.companies.length) return <NoCompanyScreen />;
  // The navigator's default height is smaller than our icon and scaled label.
  // Reserve space for its item padding as well as the operating system inset.
  const height = Math.max(60, 39 + Math.ceil(leading.meta * Math.min(fontScale, maxLabelScale))) + bottom;
  return (
    <Tabs
      key={w.session.user.id + ":" + w.company + ":" + w.policyEpoch}
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarLabelPosition: "below-icon",
        tabBarActiveTintColor: palette.accent,
        tabBarInactiveTintColor: palette.secondary,
        tabBarStyle: {
          backgroundColor: palette.surface,
          borderTopColor: palette.border,
          height,
        },
        tabBarLabel: tabLabel,
        tabBarItemStyle: s.item,
      }}
    >
      {quickTabs.map((tab) => {
        const isInbox = tab.name === "inbox";
        return (
          <Tabs.Screen
            key={tab.name}
            name={tab.name}
            options={{
              title: tab.label,
              tabBarIcon: tab.icon,
              tabBarButtonTestID: tab.testID,
              tabBarAccessibilityLabel: isInbox ? inbox.label : tab.label,
              tabBarBadge: isInbox ? inbox.badge : undefined,
              tabBarBadgeStyle: { backgroundColor: palette.attention, color: palette.onAccent },
            }}
          />
        );
      })}
      <Tabs.Screen name="project-list" options={directoryTabOptions} />
      <Tabs.Screen name="my-work" options={directoryTabOptions} />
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
