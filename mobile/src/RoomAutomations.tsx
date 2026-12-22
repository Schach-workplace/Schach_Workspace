import { useEffect, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { WorkspaceWebAction } from "./WorkspaceWebAction";
import { useWorkspace } from "./Workspace";
import { client } from "./client";
import {
  MANAGE_ON_WEB,
  actionLabel,
  featuresPath,
  parseFeatures,
  parseRoomAutomation,
  roomAutomationPath,
  triggerLabel,
  workflowStatusLabel,
  type RoomAutomation,
} from "../../shared/communication/automation";

// T050 on mobile: read-only parity. Members see which automations act in
// the room and whether they are paused; creating, publishing, pausing and
// run history stay on the web app (a multi-field editor with versioning and
// secrets shown once does not fit a phone sheet, and fewer write surfaces
// keep the older-build contract simple). Nothing renders while the tenant
// flag is off, and an older server without the endpoint shows nothing.
export default function RoomAutomations({ conversation }: { conversation: string }) {
  const w = useWorkspace();
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<{ key: string; room: RoomAutomation | null }>();
  const company = `/companies/${encodeURIComponent(w.company)}`;
  const key = JSON.stringify([company, conversation, attempt]);
  useEffect(() => {
    let active = true;
    void (async () => {
      const features = parseFeatures(await client.request<unknown>(company + featuresPath).catch(() => null));
      if (!active || !features.workflowAutomation) return;
      const raw = await client.request<unknown>(company + roomAutomationPath(conversation)).catch(() => null);
      if (active) setView({ key, room: raw ? parseRoomAutomation(raw) : null });
    })();
    return () => {
      active = false;
    };
  }, [company, conversation, key]);
  if (view?.key !== key) return null;
  const workflows = view.room?.workflows ?? [];
  return (
    <Box accessibilityLabel="Room automations">
      <Text>Automations</Text>
      {!view.room && <Text accessibilityRole="alert">Automations could not be refreshed.</Text>}
      {view.room && workflows.length === 0 && <Text>No automations act in this room.</Text>}
      {workflows.map((wf) => (
        <Box key={wf.id} accessibilityLabel={`Automation ${wf.name}`}>
          <Text>{wf.name}</Text>
          <Text>
            {triggerLabel(wf.trigger)} → {wf.actionTypes.map(actionLabel).join(", ")} · version {wf.currentVersion} ·{" "}
            {workflowStatusLabel(wf)}
          </Text>
        </Box>
      ))}
      <Text accessibilityRole="button" onPress={() => setAttempt((value) => value + 1)} style={{ paddingVertical: 12 }}>
        Refresh automations
      </Text>
      <Text>{MANAGE_ON_WEB}</Text>
      {(view.room?.canManage || view.room?.canSeeRuns) && (
        <WorkspaceWebAction
          company={w.company}
          page="connect"
          conversation={conversation}
          label="Open this room on the web for automations"
        />
      )}
    </Box>
  );
}
