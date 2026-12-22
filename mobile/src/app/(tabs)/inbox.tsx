import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { RefreshControl, ScrollView } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Page, useWorkspace } from "../../Workspace";
import AttentionInbox from "../../AttentionInbox";
import { mobileUI } from "../../MobileUI";
export default function Inbox() {
  const w = useWorkspace();
  const { view } = useLocalSearchParams<{ view?: string }>();
  const [refreshing, setRefreshing] = useState(false);
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  async function reload() {
    try {
      await w.refresh("attention");
    } catch (e) {
      w.setError((e as Error).message);
    }
  }
  const reloadOnFocus = useEffectEvent(reload);
  // Re-read attention (and the unread badge source) whenever Inbox is shown.
  useEffect(() => {
    if (focused) void reloadOnFocus();
  }, [focused]);
  async function pull() {
    setRefreshing(true);
    try {
      await reload();
    } finally {
      setRefreshing(false);
    }
  }
  return (
    <Page scroll={false}>
      <ScrollView
        contentContainerStyle={mobileUI.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={pull} />
        }
      >
        <AttentionInbox key={w.company + ":" + w.session?.user.id}
          view={view === "notifications" || view === "chat" ? view : "actions"}
          onViewChange={value => router.setParams({ view: value })} />
      </ScrollView>
    </Page>
  );
}
