// M5-T01: the tab Inbox. Old links and push notifications come with ?view=..., and the one list has it all.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { BackHandler, Platform, ScrollView } from "react-native";
import AttentionInbox from "../../AttentionInbox";
import { InboxScreen } from "../../features/inbox/InboxScreen";
import { mobileUI } from "../../MobileUI";
import { icons } from "../../ui/icons";
import { TextButton } from "../../ui/TextButton";
import { Page, useWorkspace } from "../../Workspace";

export default function InboxRoute() {
  const w = useWorkspace();
  const scope = `${w.company}:${w.session?.user.id}`;
  // Whose tools are open: after a switch of the company the new Inbox opens
  const [tools, setTools] = useState("");
  if (tools !== scope) return <InboxScreen onOpenTools={() => setTools(scope)} />;
  return <InboxTools key={scope} onClose={() => setTools("")} />;
}

/** Later, Hand over and Remove are still on the old page. M5-T02 replaces it with a sheet. */
function InboxTools({ onClose }: { onClose: () => void }) {
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        onClose();
        return true;
      });
      return () => listener.remove();
    }, [onClose]),
  );
  return (
    <Page scroll={false}>
      <ScrollView contentContainerStyle={mobileUI.listContent} showsVerticalScrollIndicator={false}>
        <TextButton label="Back to Inbox" icon={icons.back} onPress={onClose} testID="inbox-tools-back" />
        <AttentionInbox view="actions" onViewChange={(view) => (view === "actions" ? undefined : onClose())} />
      </ScrollView>
    </Page>
  );
}
