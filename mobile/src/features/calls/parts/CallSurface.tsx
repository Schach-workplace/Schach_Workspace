// M8-T04.1: the full call page, in the window on top of everything (calls/stage/callOutlet.tsx), so a sheet
// never covers it. No LiveKit in here: a call that only rings, and the card after a call, use it too.
// <CallOutlet /> must stand somewhere in the app; CallHost.tsx has one.
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { CallOutletContent } from "../../../calls/stage/callOutlet";
import { AppModal } from "../../../ui/AppModal";
import { MessageLayer } from "../../../ui/Message";
import { color } from "../../../ui/theme";

export type CallSurfaceProps = {
  /** The back button of the phone. */
  onBack: () => void;
  children: ReactNode;
};

export function CallSurface({ onBack, children }: CallSurfaceProps) {
  return (
    <CallOutletContent full>
      <CallPage onBack={onBack}>{children}</CallPage>
    </CallOutletContent>
  );
}

/** The page itself, for a caller that draws in the outlet on its own. */
export function CallPage({ onBack, children }: CallSurfaceProps) {
  return (
    <AppModal animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onBack}>
      <StatusBar style="light" />
      <View accessibilityViewIsModal style={styles.page}>
        {children}
        <MessageLayer />
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: color.bar } });
