import { Text } from "../../GluestackUI";
import { Redirect, useLocalSearchParams } from "expo-router";
import { copy as copyStyle } from "../../copy";
import { useWorkspace } from "../../Workspace";
import FinanceAssistanceScreen from "../../FinanceAssistanceScreen";
export default function Route() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{
    company?: string;
    extraction?: string;
    intake?: string;
    tool?: string;
    candidate?: string;
    row?: string;
    import?: string;
  }>();
  if (w.restoring)
    return (
      <Text accessibilityRole="progressbar" style={copyStyle.text}>
        Checking your session…
      </Text>
    );
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company)
    return <Redirect href="/(tabs)/more" />;
  return (
    <FinanceAssistanceScreen
      initialJob={p.extraction}
      initialIntake={p.intake}
      initialTool={p.tool}
      initialCandidate={p.candidate}
      initialRow={p.row}
      initialImport={p.import}
    />
  );
}
