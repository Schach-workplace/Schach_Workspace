// M2-T02.3 and .4: the frame of every new page: top bar with company, search and AI, the connection
// strip, the check of the access, back arrow and Android back. The tab bar is drawn outside of the
// page, by the tab layout or by PageWithTabs, so no page can ever show two.
import { router, useFocusEffect, useIsFocused, useNavigation } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, Platform, StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext, SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { useInboxCount } from "../inbox/useInboxCount";
import { useKeyboardOpen } from "../../ui/ActionStrip";
import type { ConnectionStripProps } from "../../ui/ConnectionStrip";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Screen, type ScreenProps } from "../../ui/Screen";
import { TabBar } from "../../ui/TabBar";
import type { TopBarAction } from "../../ui/TopBar";
import { useReportQuestionCapabilities } from "../../useReportQuestionCapabilities";
import { aiIsOn } from "../ai/aiLinks";
import { AccessFailed } from "./AccessFailed";
import { LeaveForm } from "./LeaveForm";
import { splitSentence } from "./messages";
import { NeedsInternet } from "./NeedsInternet";
import type { SavedPage } from "./savedData";
import { SwitchCompanySheet } from "./SwitchCompanySheet";
import { TABS, backTarget, pageOf, plainAddress, tabHref } from "./tabs";
import { useConnection } from "./useConnection";
import { WaitingItemsSheet } from "./WaitingItemsSheet";
import { useWorkspace } from "./WorkspaceProvider";

export type PageFrameProps = Pick<
  ScreenProps,
  "children" | "onRefresh" | "refreshing" | "floating" | "strip" | "scroll" | "contentStyle" | "testID"
> & {
  page: string; // the row of this page in tabs.ts: "/work", "/task/[id]"
  id?: string; // the open record: of "/task/[id]", also of "/task/edit"
  title: string;
  subtitle?: string; // code or place, on inner pages
  before?: ReactNode; // the mark on Home
  actions?: readonly TopBarAction[]; // on a main page they stand before Search and Ask AI
  onBack?: () => void; // a form with changes asks first. For the arrow and the Android back key
  saved?: Exclude<SavedPage, "chat">; // the page can show this saved data while the access is checked
  offlineTitle?: string; // "KPIs need internet"
  always?: boolean; // it shows nothing of the company, such as Help: also without internet and before the check
};

// Pages in the tab layout without a tab of their own
const HIDDEN_TABS = ["/my-work", "/project-list"];
const isMain = (page: string) => TABS.some(({ href }) => plainAddress(href) === page);

export function PageFrame({
  page,
  id,
  title,
  subtitle,
  before,
  actions = [],
  onBack,
  saved,
  offlineTitle = `${title} needs internet`,
  always = false,
  children,
  scroll = true,
  contentStyle,
  floating,
  strip,
  ...screen
}: PageFrameProps) {
  const w = useWorkspace();
  const connection = useConnection(saved);
  const focused = useIsFocused();
  const [switching, setSwitching] = useState(false);
  const [waiting, setWaiting] = useState(false);
  useActionErrors();

  const main = isMain(page);
  const ai = useReportQuestionCapabilities(main);
  const { back, label } = useBack(page, id, onBack);

  const companies = w.session?.companies ?? [];
  const companyName = companies.find(({ id: one }) => one === w.company)?.name;
  const work = w.foreground && w.work?.company.id === w.company ? w.work : null;

  // Company data shows only while the access is sure, or as the saved copy. After that the page
  // stays behind the check, so that typed text is still there.
  const scope = w.company + ":" + w.session?.user.id;
  const visible = always || w.foreground || (!!saved && !!w.saved?.[saved]);
  const [openedScope, setOpenedScope] = useState("");
  if (visible && openedScope !== scope) setOpenedScope(scope);
  const opened = openedScope === scope;

  const mainActions: TopBarAction[] =
    main && work
      ? [
          {
            icon: icons.search,
            label: "Search",
            onPress: () => router.push({ pathname: "/search", params: { company: w.company } }),
            testID: "workspace-search",
          },
          // Hidden when the server has AI switched off. When it cannot say so, Ask AI explains it.
          ...(aiIsOn(ai.capabilities) || (ai.error && !ai.capabilities)
            ? [
                {
                  icon: icons.askAi,
                  label: "Ask AI",
                  onPress: () => router.push({ pathname: "/ai-chat", params: { company: w.company } }),
                  testID: "workspace-ai-chat",
                },
              ]
            : []),
        ]
      : [];

  return (
    <>
      {/* White signs of the phone on the charcoal bar. */}
      {focused ? <StatusBar style="light" /> : null}
      <LeaveForm />
      <Screen
        {...screen}
        title={title}
        topBar={{
          subtitle,
          before,
          large: main,
          company:
            main && companyName
              ? { name: companyName, onPress: companies.length > 1 ? () => setSwitching(true) : undefined }
              : undefined,
          onBack: back,
          backLabel: label,
          actions: [...actions, ...mainActions],
        }}
        offlineAware={connection.strip ? { ...connection.strip, onOpenKept: () => setWaiting(true) } : false}
        aboveTabs={pageOf(page).bar}
        scroll={scroll}
        floating={visible ? floating : undefined}
        strip={opened && strip ? <View style={!visible && styles.away}>{strip}</View> : undefined}
      >
        {opened ? (
          <View key={scope} style={[scroll ? styles.grow : styles.fill, contentStyle, !visible && styles.away]}>
            {children}
          </View>
        ) : null}
        {visible ? null : isOffline(connection.strip) ? (
          <NeedsInternet
            title={offlineTitle}
            reason={connection.strip?.server ? "accessUnknown" : "nothingSaved"}
            onRetry={() => void connection.retry()}
          />
        ) : w.accessFailure ? (
          <AccessFailed failure={w.accessFailure} onRetry={() => void connection.retry()} />
        ) : (
          <Loading label="Checking your access" />
        )}
      </Screen>
      {main ? <SwitchCompanySheet open={switching} onClose={() => setSwitching(false)} /> : null}
      {waiting ? <WaitingItemsSheet open onClose={() => setWaiting(false)} /> : null}
    </>
  );
}

/** The strip can also say "slow" or "back online": then there is internet. */
export const isOffline = (strip: ConnectionStripProps | null) =>
  !!strip && ["off", "noSignal", "wifiNoInternet"].includes(strip.state);

/**
 * M2-T03.3: an error of an action becomes the red card, which stays. Errors of the background
 * reading are not here: the connection strip tells them.
 */
function useActionErrors() {
  const { actionError, clearActionError, foreground } = useWorkspace();
  const say = useMessage();
  useFocusEffect(
    useCallback(() => {
      if (!actionError || !foreground) return;
      say({ kind: "failed", ...splitSentence(actionError) });
      clearActionError();
    }, [actionError, clearActionError, foreground, say]),
  );
}

type Place = { key?: string; name: string; params?: object; state?: History };
type History = { type?: string; index?: number; routes: readonly Place[]; history?: readonly unknown[] };

/** The address of the page that was open before this one. */
function addressBefore(state: History | undefined): string | undefined {
  if (!state) return undefined;
  let place: Place | undefined;
  if (state.type === "tab") {
    const last = state.history?.at(-2) as { key?: string } | undefined;
    place = last && state.routes.find(({ key }) => key === last.key);
  } else place = state.routes[(state.index ?? 0) - 1];
  // The tabs are one page of the stack: take the tab that is open in them
  while (place?.state) place = place.state.routes[place.state.index ?? 0];
  if (!place) return undefined;
  const { id } = (place.params ?? {}) as { id?: unknown };
  return addressOf(place.name, typeof id === "string" ? id : undefined);
}
/** "goals/index" is the page "/goals". */
const addressOf = (name: string, id?: string) =>
  plainAddress(name.replace(/(^|\/)index$/, "")).replace("[id]", id ? encodeURIComponent(id) : "[id]");

function useBack(page: string, id: string | undefined, onBack: (() => void) | undefined) {
  const { company } = useWorkspace();
  const navigation = useNavigation();
  const find = () => backTarget(addressOf(page, id), { from: addressBefore(navigation.getState()), id });
  const target = find();

  const goBack = () => {
    const to = find();
    if (!to) return;
    if (to.history) router.back();
    else router.dismissTo({ pathname: to.pathname, params: { company, ...to.params } });
  };
  const back = onBack ?? (target ? goBack : undefined);

  // The tab layout has the back key of its own pages, unless the page wants to ask first
  const listens = !!back && (!!onBack || !(isMain(page) || HIDDEN_TABS.includes(page)));
  const latest = useRef(back);
  useLayoutEffect(() => {
    latest.current = back;
  });
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android" || !listens) return;
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        latest.current?.();
        return true;
      });
      return () => listener.remove();
    }, [listens]),
  );
  return { back, label: target?.label };
}

/**
 * The tab bar under the inner pages, old and new. The app layout puts it around every page of the
 * stack; tabs.ts says which pages have it: not forms, chats and calls.
 *
 * @param name the name of the route: "task/[id]"
 */
export function PageWithTabs({ name, children }: { name: string; children: ReactNode }) {
  const w = useWorkspace();
  const insets = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const inboxCount = useInboxCount();
  const page = pageOf(addressOf(name));
  // "/" is the start page and the tab layout, which has its own bar
  if (page.key === "/" || !page.known || !page.bar) return children;
  return (
    <View style={styles.fill}>
      {/* The bar holds the space of the home bar, so nothing inside may add it again. Its sheets
          cover the whole phone: they still need the real values. */}
      <SafeAreaProvider style={styles.fill}>
        <SafeAreaInsetsContext.Provider value={insets}>{children}</SafeAreaInsetsContext.Provider>
      </SafeAreaProvider>
      {keyboardOpen || !w.session?.companies.length ? null : (
        <TabBar active={page.tab} inboxCount={inboxCount} onSelect={(tab) => router.dismissTo(tabHref(tab))} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  away: { display: "none" },
});
