import { Redirect, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text } from "../GluestackUI";
import { useWorkspace } from "../Workspace";
import ReportScreen from "../ReportScreen";
import { copy as copyStyle } from "../copy";
export default function ReportsRoute() {
  const w = useWorkspace();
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
  if (!w.foreground || !w.work)
    return <Text style={copyStyle.text}>Checking current company access…</Text>;
  return <ReportScreen key={w.company + ":" + w.session.user.id} />;
}
