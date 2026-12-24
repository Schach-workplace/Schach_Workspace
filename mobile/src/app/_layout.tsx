import "../../global.css";
import { initializeReportTemps } from "../reportClient";
import { AtkinsonHyperlegibleNext_400Regular } from "@expo-google-fonts/atkinson-hyperlegible-next/400Regular";
import { AtkinsonHyperlegibleNext_500Medium } from "@expo-google-fonts/atkinson-hyperlegible-next/500Medium";
import { AtkinsonHyperlegibleNext_600SemiBold } from "@expo-google-fonts/atkinson-hyperlegible-next/600SemiBold";
import { AtkinsonHyperlegibleNext_700Bold } from "@expo-google-fonts/atkinson-hyperlegible-next/700Bold";
import { AtkinsonHyperlegibleNext_800ExtraBold } from "@expo-google-fonts/atkinson-hyperlegible-next/800ExtraBold";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { Box, GluestackUIProvider } from "../GluestackUI";
import { router, Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { WorkspaceProvider, useWorkspace } from "../Workspace";
import { FeedbackProvider } from "../FeedbackBanner";
import { ActiveCall } from "../CallRuntime";
import { IncomingCallHost } from "../features/calls/incoming/IncomingCallHost";
import NativeCallHost from "../callsNative/NativeCallHost";
import IosCallKitHost from "../callsNative/IosCallKitHost";
import { colors } from "../mobileTheme";
import { client } from "../client";
import { FirstPasswordScreen } from "../features/auth/FirstPasswordScreen";
import { homePieces } from "../features/home/homeParts";
import { AskAlertsSheet } from "../features/notifications/AskAlertsSheet";
import { useOpenChat } from "../features/notifications/usePush";
import { useRememberOpened } from "../features/search/useRememberOpened";
import { OpeningScreen } from "../features/shell/opening/OpeningScreen";
import { splitSentence } from "../features/shell/messages";
import { isOffline, PageWithTabs } from "../features/shell/PageFrame";
import { CompanySwitched } from "../features/shell/SwitchCompanySheet";
import { tabHref } from "../features/shell/tabs";
import { UnsavedFormPage } from "../features/shell/unsavedForm";
import { useConnection } from "../features/shell/useConnection";
import { accessChangedMessage } from "../features/shell/useWorkspaceController";
import { MessageLayer, MessageProvider, useMessage } from "../ui/Message";
import { font } from "../ui/theme";

export const unstable_settings = { anchor: "index" };

// The splash stays until the opening has drawn the same picture. Called here, because in a component it can be too late.
void SplashScreen.preventAutoHideAsync().catch(() => {});

export default function Layout() {
  useEffect(() => {
    void initializeReportTemps().catch(() => {});
  }, []);
  // The names of theme.ts, one for each weight
  const [fontsLoaded, fontError] = useFonts({
    [font.regular]: AtkinsonHyperlegibleNext_400Regular,
    [font.medium]: AtkinsonHyperlegibleNext_500Medium,
    [font.semibold]: AtkinsonHyperlegibleNext_600SemiBold,
    [font.bold]: AtkinsonHyperlegibleNext_700Bold,
    [font.heavy]: AtkinsonHyperlegibleNext_800ExtraBold,
  });
  // Without the font the app still opens, with the letters of the phone
  const ready = fontsLoaded || !!fontError;
  return (
    <GluestackUIProvider>
      {/* The data begins to load at once and does not wait for the font */}
      <WorkspaceProvider>{ready ? <WorkspaceRoutes /> : null}</WorkspaceProvider>
    </GluestackUIProvider>
  );
}

/** One message card for old and new pages (M2-T03). */
function AppMessages({ scope, enabled, children }: { scope: string | null; enabled: boolean; children: ReactNode }) {
  // In the background and while the access is checked no message shows, and an old one goes away
  return (
    <MessageProvider scope={enabled ? scope : null}>
      <OldMessages scope={scope} enabled={enabled}>{children}</OldMessages>
      <CompanySwitched />
      <AccessChanged />
      <AlertAnswered />
    </MessageProvider>
  );
}

/** M2-T05.5: other rights can close the open page, so Home opens and says why, once. */
function AccessChanged() {
  const { accessChange, foreground } = useWorkspace();
  const say = useMessage();
  const told = useRef(0);
  useEffect(() => {
    if (!foreground || accessChange === told.current) return;
    told.current = accessChange;
    router.dismissTo(tabHref("home"));
    say(accessChangedMessage);
  }, [accessChange, foreground, say]);
  return null;
}

/** M10-T09: Approve, Reject and Answer on an alert work without the page, so the result is told here, once. */
function AlertAnswered() {
  const { alertResult, foreground } = useWorkspace();
  const say = useMessage();
  const told = useRef<typeof alertResult>(null);
  useEffect(() => {
    if (!foreground || !alertResult || alertResult === told.current) return;
    told.current = alertResult;
    const { ok, message, again } = alertResult;
    say({
      kind: ok ? "done" : "failed",
      ...splitSentence(message),
      action: again && { label: "Try again", onPress: again },
    });
  }, [alertResult, foreground, say]);
  return null;
}

function OldMessages(props: { scope: string | null; enabled: boolean; children: ReactNode }) {
  return <FeedbackProvider {...props} say={useMessage()} sheetLayer={<OldSheetMessages />} />;
}

/** The content of an old sheet already begins below the status bar. */
function OldSheetMessages() {
  const insets = useSafeAreaInsets();
  return (
    <SafeAreaInsetsContext.Provider value={{ ...insets, top: 0 }}>
      <MessageLayer />
    </SafeAreaInsetsContext.Provider>
  );
}

const pageLayout: ComponentProps<typeof Stack>["screenLayout"] = ({ route, children }) => (
  <PageWithTabs name={route.name}>
    {route.name === "(tabs)" ? children : <UnsavedFormPage>{children}</UnsavedFormPage>}
  </PageWithTabs>
);

const FIRST_PAGES = ["/", "/home", "/login"];

/** The opening over the pages (M2-T08). Calls and messages stay above it. */
function Opening({ children }: { children: ReactNode }) {
  const workspace = useWorkspace();
  const { session, work, saved, call, error, restoring, restore, refresh } = workspace;
  const pathname = usePathname();
  const { strip } = useConnection();
  // A session that got no answer is still there: its token stays on the phone
  const looking = restoring || (!!error && !!client.token);
  const noCompany = !!session && !session.companies.length;
  const interrupted = !!call || !FIRST_PAGES.includes(pathname);
  useEffect(() => {
    // The opening takes the splash away with its first picture. Interrupted, it may never draw one
    if (interrupted) SplashScreen.hide();
  }, [interrupted]);
  return (
    <OpeningScreen
      signedIn={session ? true : looking ? null : false}
      ready={!!session?.passwordChangeRequired || noCompany || !!work || !!saved}
      offline={isOffline(strip) && !strip?.server}
      noServer={!!strip?.server || (!!error && !work)}
      interrupted={interrupted}
      pieces={homePieces(workspace, new Date())}
      onTryAgain={() => void (session ? refresh() : restore()).catch(() => {})}
    >
      {children}
    </OpeningScreen>
  );
}

function WorkspaceRoutes() {
  useRememberOpened();
  useOpenChat();
  const { session, foreground, company, policyEpoch, reloadSession } = useWorkspace();
  const locked = !!session?.passwordChangeRequired;
  const scope = session ? JSON.stringify([session.user.id, company, policyEpoch]) : null;

  return (
    <AppMessages scope={scope} enabled={foreground}>
      <StatusBar style="auto" />
      <Box style={{ flex: 1, backgroundColor: colors.canvas }}>
        <Opening>
          {locked ? (
            <FirstPasswordScreen key={session?.user.id} onSaved={() => reloadSession()} />
          ) : (
            <Stack screenLayout={pageLayout} screenOptions={{ headerShown: false, gestureEnabled: true }} />
          )}
        </Opening>
      </Box>
      {!locked && <>
        <ActiveCall />
        <IncomingCallHost />
        <NativeCallHost />
        <IosCallKitHost />
        <AskAlertsSheet />
      </>}
    </AppMessages>
  );
}
