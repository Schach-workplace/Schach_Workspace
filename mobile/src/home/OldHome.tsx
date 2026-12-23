// The route of Home until M3. Only its test still opens it: delete both with TodayScreen.tsx (M3-T02.7).
import { useState } from "react";
import { Action } from "../ConnectUI";
import { StatusNotice } from "../MobileUI";
import { Page, useWorkspace } from "../Workspace";
import TodayScreen from "./TodayScreen";

export default function OldHome() {
  const w = useWorkspace();
  const [refreshing, setRefreshing] = useState(false);
  async function reload() {
    setRefreshing(true);
    try {
      await w.refresh();
    } catch (error) {
      w.setError((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  }
  const ready = w.foreground && w.work && w.company === w.work.company.id &&
    w.session?.user.id === w.work.me.id;
  if (!ready || !w.work) {
    return (
      <Page>
        <StatusNotice action={w.error && <Action title="Try again" busy={refreshing} onPress={reload} />}>
          {w.error ? "Your work could not be loaded." : "Loading your workspace…"}
        </StatusNotice>
      </Page>
    );
  }
  return (
    <Page scroll={false}>
      <TodayScreen work={w.work} refreshing={refreshing} onRefresh={reload} />
    </Page>
  );
}
