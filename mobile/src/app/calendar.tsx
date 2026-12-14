import { Redirect, useLocalSearchParams, useFocusEffect } from "expo-router";
import { useState, useCallback } from "react";
import { Text } from "../GluestackUI";
import { useWorkspace } from "../Workspace";
import DeadlineAgenda from "../DeadlineAgendaScreen";
import { copy as copyStyle } from "../copy";
export default function Route() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company: string }>();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!focused) return null;
  if (w.restoring) return <Text style={copyStyle.text}>Checking session…</Text>;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company !== w.company) return <Redirect href="/(tabs)/work" />;
  if (!w.foreground || !w.work)
    return <Text style={copyStyle.text}>Checking current company access…</Text>;
  return <DeadlineAgenda key={w.company + ":" + w.session.user.id} />;
}
