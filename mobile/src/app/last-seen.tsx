// Until M7-T14 fills this page, it shows the old text. It was only in the menu of a direct chat.
import { Redirect } from "expo-router";
import LastSeenSettings from "../LastSeenSettings";
import { Page, useWorkspace } from "../Workspace";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return (
    <Page safeBottom>
      <LastSeenSettings />
    </Page>
  );
}
