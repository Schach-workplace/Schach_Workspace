// M3-T04: Search.
import { Redirect, useLocalSearchParams } from "expo-router";
import { SearchScreen } from "../features/search/SearchScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company } = useLocalSearchParams<{ company?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A search of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/home" />;
  return <SearchScreen />;
}
