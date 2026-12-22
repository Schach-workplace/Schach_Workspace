import { useEffect, useState } from "react";
import { Text, Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import { connectStyle } from "./ConnectPresentation";
import { RetentionEditor } from "./RetentionEditor";
import { retentionNotice, roomRetentionPath, type RoomRetention } from "../../shared/communication/policy";

export function RetentionNotice({ company, conversationId }: { company: string; conversationId: string }) {
  if (!company || !conversationId) return null;
  const path = "/companies/" + encodeURIComponent(company) + roomRetentionPath(conversationId);
  return <RoomPolicy key={path} path={path} />;
}

function RoomPolicy({ path }: { path: string }) {
  const [view, setView] = useState<RoomRetention>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    void client.request<RoomRetention>(path).then(value => {
      if (alive) setView(value);
    }).catch(() => { if (alive) setView(undefined); });
    return () => { alive = false; };
  }, [path, revision]);
  if (!view?.retention) return null;
  return <Box style={connectStyle.field}>
    <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Retention</Text>
    <Text style={ui.subtitle}>{retentionNotice(view)}</Text>
    {view.canEdit && <>
      <RetentionEditor<RoomRetention> key={view.version} path={path} view={view} onSaved={setView} />
      <Action title="Reload retention" variant="tertiary" onPress={() => {
        setView(undefined);
        setRevision(value => value + 1);
      }} />
    </>}
  </Box>;
}
