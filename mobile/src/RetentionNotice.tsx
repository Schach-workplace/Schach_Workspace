// T051: what retention applies to this conversation, read-only on mobile.
// Changing it deletes content and needs the reviewed count of what goes, and
// audit exports need a second administrator and a file download, so those
// controls stay on the web (T051_ADMIN_POLICY_RETENTION.md).
import { useEffect, useState } from "react";
import { Text, Box } from "./GluestackUI";
import { ui } from "./ConnectUI";
import { WorkspaceWebAction } from "./WorkspaceWebAction";
import { client } from "./client";
import { connectStyle } from "./ConnectPresentation";
import {
  retentionNotice,
  roomRetentionPath,
  type RoomRetention,
} from "../../shared/communication/policy";

export function RetentionNotice({
  company,
  conversationId,
}: {
  company: string;
  conversationId: string;
}) {
  const [view, setView] = useState<RoomRetention | null>(null);
  useEffect(() => {
    let alive = true;
    setView(null);
    if (company)
      client
        .request<RoomRetention>(`/companies/${company}${roomRetentionPath(conversationId)}`)
        .then((v) => alive && setView(v))
        // An older server, or a room that just closed: show nothing.
        .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [company, conversationId]);
  if (!view?.retention) return null;
  return (
    <Box style={connectStyle.field}>
      <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Retention</Text>
      <Text style={ui.subtitle}>{retentionNotice(view)}</Text>
      {view.canEdit && (
        <>
          <Text style={ui.subtitle}>You can change this in Schach Workspace on the web, in the conversation&apos;s settings.</Text>
          <WorkspaceWebAction page="connect" company={company} conversation={conversationId} label="Open this conversation on the web" />
          <Text style={ui.subtitle}>Authorized administrators can review holds and audit exports in People → Connect policy.</Text>
          <WorkspaceWebAction page="people" label="Open People on the web" />
        </>
      )}
    </Box>
  );
}
