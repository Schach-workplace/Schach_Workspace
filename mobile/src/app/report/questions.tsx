// Questions about tasks (features/reports/ReportQuestionsScreen.tsx).
import { Redirect } from "expo-router";
import { ReportQuestionsScreen } from "../../features/reports/ReportQuestionsScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function ReportQuestionsRoute() {
  const w = useWorkspace();
  return !w.session && !w.restoring ? <Redirect href="/login" /> : <ReportQuestionsScreen />;
}
