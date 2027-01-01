import { initializeReportTemps } from "../reportClient";
import { AtkinsonHyperlegibleNext_400Regular } from "@expo-google-fonts/atkinson-hyperlegible-next/400Regular";
import { AtkinsonHyperlegibleNext_500Medium } from "@expo-google-fonts/atkinson-hyperlegible-next/500Medium";
import { AtkinsonHyperlegibleNext_600SemiBold } from "@expo-google-fonts/atkinson-hyperlegible-next/600SemiBold";
import { AtkinsonHyperlegibleNext_700Bold } from "@expo-google-fonts/atkinson-hyperlegible-next/700Bold";
import { AtkinsonHyperlegibleNext_800ExtraBold } from "@expo-google-fonts/atkinson-hyperlegible-next/800ExtraBold";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { View } from "react-native";
import { router, Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { messagesShown } from "../features/shell/messagesShown";
import { WorkspaceProvider, useWorkspace } from "../features/shell/WorkspaceProvider";
import { ActiveCall } from "../CallRuntime";
import { IncomingCallHost } from "../features/calls/incoming/IncomingCallHost";
import NativeCallHost from "../callsNative/NativeCallHost";
import IosCallKitHost from "../callsNative/IosCallKitHost";
import { client } from "../client";
import { useLateLink } from "../lateLink";
import { FirstPasswordScreen } from "../features/auth/FirstPasswordScreen";
import { TermsScreen } from "../features/safety/TermsScreen";
import { homePieces } from "../features/home/homeParts";
import { AskAlertsSheet } from "../features/notifications/AskAlertsSheet";
import { useOpenChat } from "../features/notifications/usePush";
import { useRememberOpened } from "../features/search/useRememberOpened";
import { FeedbackProvider } from "../features/shell/FeedbackProvider";
import { OpeningScreen } from "../features/shell/opening/OpeningScreen";
import { splitSentence } from "../features/shell/messages";
import { isOffline, PageWithTabs } from "../features/shell/PageFrame";
import { CompanySwitched } from "../features/shell/SwitchCompanySheet";
import { tabHref } from "../features/shell/tabs";
import { UnknownAddressTold } from "../features/shell/unknownAddress";
import { UnsavedFormPage } from "../features/shell/unsavedForm";
import { useConnection } from "../features/shell/useConnection";
import { accessChangedMessage } from "../features/shell/useWorkspaceController";
import { MessageProvider, useMessage } from "../ui/Message";
import { color, font } from "../ui/theme";

export const unstable_settings = { anchor: "index" };

// The splash stays until the opening has drawn the same picture (src/keepSplash.ts, the first line of the app).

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
    // The data begins to load at once and does not wait for the font
    <WorkspaceProvider>{ready ? <WorkspaceRoutes /> : null}</WorkspaceProvider>
  );
}

/** One message card for all pages (M2-T03). */
function AppMessages({ scope, enabled, children }: { scope: string | null; enabled: boolean; children: ReactNode }) {
  const shown = messagesShown(useWorkspace());
  // In the background and while the access is checked no message shows, and an old one goes away
  return (
    <MessageProvider scope={shown ? scope : null}>
      <Feedback scope={scope} enabled={enabled}>{children}</Feedback>
      <CompanySwitched />
      <AccessChanged />
      <AlertAnswered />
      <UnknownAddressTold />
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

function Feedback(props: { scope: string | null; enabled: boolean; children: ReactNode }) {
  return <FeedbackProvider {...props} say={useMessage()} />;
}

const pageLayout: ComponentProps<typeof Stack>["screenLayout"] = ({ route, children }) => (
  <PageWithTabs name={route.name}>
    {route.name === "(tabs)" ? children : <UnsavedFormPage>{children}</UnsavedFormPage>}
  </PageWithTabs>
);

const FIRST_PAGES = ["/", "/home", "/login"];

/** The opening over the pages (M2-T08). Calls and messages stay above it. */
function Opening({ onOver, children }: { onOver: () => void; children: ReactNode }) {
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
      // The opening leaves only when the page that comes next is there. Else a white page shows between them
      signedIn={session ? true : looking || pathname !== "/login" ? null : false}
      ready={!!session?.passwordChangeRequired || session?.termsAccepted === false || noCompany || !!work || !!saved}
      offline={isOffline(strip) && !strip?.server}
      noServer={!!strip?.server || (!!error && !work)}
      interrupted={interrupted}
      pieces={homePieces(workspace, new Date())}
      onOver={onOver}
      onTryAgain={() => void (session ? refresh() : restore()).catch(() => {})}
    >
      {children}
    </OpeningScreen>
  );
}

function WorkspaceRoutes() {
  useRememberOpened();
  useOpenChat();
  useLateLink();
  const { session, foreground, company, policyEpoch, reloadSession } = useWorkspace();
  const locked = !!session?.passwordChangeRequired;
  // Calls still ring: the page with the terms stands only in the place of the other pages
  const terms = !locked && session?.termsAccepted === false ? session.termsVersion : undefined;
  const [openingOver, setOpeningOver] = useState(false);
  const scope = session ? JSON.stringify([session.user.id, company, policyEpoch]) : null;

  return (
    <AppMessages scope={scope} enabled={foreground}>
      <StatusBar style="light" />
      <View style={{ flex: 1, backgroundColor: color.page }}>
        <Opening onOver={() => setOpeningOver(true)}>
          {locked ? (
            <FirstPasswordScreen key={session?.user.id} onSaved={() => reloadSession()} />
          ) : terms ? (
            <TermsScreen key={session?.user.id} version={terms} onAccepted={() => reloadSession()} />
          ) : (
            <Stack screenLayout={pageLayout} screenOptions={{ headerShown: false, gestureEnabled: true }} />
          )}
        </Opening>
      </View>
      {!locked && <>
        <ActiveCall />
        <IncomingCallHost />
        <NativeCallHost />
        <IosCallKitHost />
        <AskAlertsSheet openingOver={openingOver && !terms} />
      </>}
    </AppMessages>
  );
}
