import { workspaceHomeView } from "../../../../shared/workspaceNavigation";
import { StatusNotice } from "../../MobileUI";
import OverviewScreen from "../../OverviewScreen";
import FinanceScreen from "../../FinanceScreen";
import WorkScreen from "../../WorkScreen";
import { Page, useWorkspace } from "../../Workspace";
import WorkspaceNextAction from "../../WorkspaceNextAction";

export default function Home() {
  const w = useWorkspace();
  if (!w.work) {
    return (
      <Page>
        <StatusNotice tone={w.error ? "error" : "neutral"}>
          {w.error || "Loading your workspace…"}
        </StatusNotice>
      </Page>
    );
  }
  const destination = workspaceHomeView(w.work.me.role);
  const next = <WorkspaceNextAction />;
  if (destination === "finance") return <FinanceScreen headerSupplement={next} />;
  if (destination === "my-work") return <WorkScreen personal form="$work:home" headerSupplement={next} />;
  return <OverviewScreen headerSupplement={next} />;
}
