// Company details: the form of before, until CompanyEdit has a picture (M11-T08.3). new=1 opens it for a new company.
import { Redirect, router, useLocalSearchParams } from "expo-router";
import CompanySettingsScreen from "../../CompanySettingsScreen";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../../Workspace";

export default function CompanyEditRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string; new?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  return (
    <CompanySettingsScreen
      adding={p.new === "1"}
      onBack={() => router.dismissTo({ pathname: "/company-settings", params: { company: w.company } })}
    />
  );
}
