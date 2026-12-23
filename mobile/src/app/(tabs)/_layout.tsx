import { Redirect, Tabs, router, useFocusEffect } from "expo-router";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useCallback, useLayoutEffect, useRef } from "react";
import { BackHandler, Platform, StyleSheet, View } from "react-native";
import { TABS, activeTab, backTarget, plainAddress, type TabId } from "../../features/shell/tabs";
import { NoCompanyScreen } from "../../Invitations";
import { unreadNotificationCount } from "../../tabBadges";
import { useKeyboardOpen } from "../../ui/ActionStrip";
import { Loading } from "../../ui/Loading";
import { TabBar } from "../../ui/TabBar";
import { color } from "../../ui/theme";
import { useWorkspace } from "../../Workspace";

export const unstable_settings = { anchor: "home" };

export default function Layout() {
  const w = useWorkspace();
  const inboxCount = unreadNotificationCount(
    w.foreground && w.work?.company.id === w.company ? w.work : null,
  );
  if (w.restoring)
    return (
      <View style={styles.page}>
        <Loading label="Checking your session…" />
      </View>
    );
  if (!w.session) return <Redirect href="/login" />;
  if (!w.session.companies.length) return <NoCompanyScreen />;
  return (
    <Tabs
      key={w.session.user.id + ":" + w.company + ":" + w.policyEpoch}
      backBehavior="history"
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <AppTabBar {...props} inboxCount={inboxCount} />}
    >
      {TABS.map(({ id, label }) => (
        <Tabs.Screen key={id} name={id} options={{ title: label }} />
      ))}
      {/* Pages without a tab of their own: links and More open them. The bar only draws TABS.
          href: null is no choice here: on SDK 58 it redirects away from an active hidden tab. */}
      <Tabs.Screen name="project-list" />
      <Tabs.Screen name="my-work" />
    </Tabs>
  );
}

function AppTabBar({ state, emitter, navigateToTab, inboxCount }: BottomTabBarProps & { inboxCount: number }) {
  const keyboardOpen = useKeyboardOpen();
  const page = state.routes[state.index]?.name ?? "home";

  const select = (tab: TabId) => {
    const route = state.routes.find(({ name }) => name === tab);
    if (!route) return;
    const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
    if (page !== tab && !event.defaultPrevented) navigateToTab(route.key);
  };

  // The Android back key: a main page goes to Home, Home leaves the app
  const goBack = () => {
    const target = backTarget("/" + page);
    if (!target) {
      BackHandler.exitApp();
      return true;
    }
    // My tasks and Projects go to the page that was open before, when there is one
    if (!TABS.some(({ id }) => id === page) && router.canGoBack()) return false;
    const up = state.routes.find(({ name }) => "/" + name === plainAddress(target.pathname));
    if (!up) return false;
    navigateToTab(up.key);
    return true;
  };
  const latest = useRef(goBack);
  useLayoutEffect(() => {
    latest.current = goBack;
  });
  // Only while no other page lies over the tabs
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const listener = BackHandler.addEventListener("hardwareBackPress", () => latest.current());
      return () => listener.remove();
    }, []),
  );

  return keyboardOpen ? null : <TabBar active={activeTab("/" + page)} inboxCount={inboxCount} onSelect={select} />;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.page },
});
