// Reports. Addresses of before with a tool open the page of this tool.
import { Redirect, useLocalSearchParams } from "expo-router";
import { ReportsScreen } from "../features/reports/ReportsScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function ReportsRoute() {
  const w = useWorkspace();
  const { tool, company = w.company } = useLocalSearchParams<{ tool?: string; company?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  if (tool === "saved") return <Redirect href={{ pathname: "/report/saved", params: { company } }} />;
  if (tool === "questions") return <Redirect href={{ pathname: "/report/questions", params: { company } }} />;
  return <ReportsScreen />;
}
