import { useEffect, useRef, useState } from "react";
import { Box, Text } from "./GluestackUI";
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
  type WorkflowSummary,
} from "../../shared/communication/automation";

// T050 on mobile: read-only parity. Members see which automations act in
// the room and whether they are paused; creating, publishing, pausing and
// run history stay on the web app (a multi-field editor with versioning and
// secrets shown once does not fit a phone sheet, and fewer write surfaces
// keep the older-build contract simple). Nothing renders while the tenant
// flag is off, and an older server without the endpoint shows nothing.
export default function RoomAutomations({ conversation }: { conversation: string }) {
  const w = useWorkspace();
  const [workflows, setWorkflows] = useState<WorkflowSummary[] | null>(null);
  const alive = useRef(true);
  const company = `/companies/${w.company}`;
  useEffect(() => {
    alive.current = true;
    setWorkflows(null);
    void (async () => {
      const features = parseFeatures(
        await client.request<unknown>(company + featuresPath).catch(() => null),
      );
      if (!alive.current || !features.workflowAutomation) return;
      const room = parseRoomAutomation(
        await client
          .request<unknown>(company + roomAutomationPath(conversation))
          .catch(() => null),
      );
      if (alive.current) setWorkflows(room.workflows);
    })();
    return () => {
      alive.current = false;
    };
  }, [company, conversation]);
  if (!workflows) return null;
  return (
    <Box accessibilityLabel="Room automations">
      <Text>Automations</Text>
      {workflows.length === 0 && <Text>No automations act in this room.</Text>}
      {workflows.map((wf) => (
        <Box key={wf.id} accessibilityLabel={`Automation ${wf.name}`}>
          <Text>{wf.name}</Text>
          <Text>
            {triggerLabel(wf.trigger)} → {wf.actionTypes.map(actionLabel).join(", ")} · version{" "}
            {wf.currentVersion} · {workflowStatusLabel(wf)}
          </Text>
        </Box>
      ))}
      <Text>{MANAGE_ON_WEB}</Text>
    </Box>
  );
}
