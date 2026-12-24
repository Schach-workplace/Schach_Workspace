import { Redirect } from "expo-router";
import { LastSeenScreen } from "../features/chat/lastseen/LastSeenScreen";
import { useWorkspace } from "../Workspace";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <LastSeenScreen />;
}
