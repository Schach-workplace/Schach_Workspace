// Saved reports (features/reports/SavedReportsScreen.tsx). With ?id= one of them, with ?form=new a new one: both
// addresses belong to one page of tabs.ts.
import { Redirect, useLocalSearchParams } from "expo-router";
import { SavedReportFormScreen } from "../../features/reports/SavedReportFormScreen";
import { SavedReportsScreen } from "../../features/reports/SavedReportsScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function SavedReportsRoute() {
  const w = useWorkspace();
  const { id = "", form } = useLocalSearchParams<{ id?: string; form?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  const owner = [w.company, w.session?.user.id].join(":");
  return id || form === "new" ? (
    <SavedReportFormScreen key={`${owner}:${id || "new"}`} id={id} />
  ) : (
    <SavedReportsScreen key={owner} />
  );
}
