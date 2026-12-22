import { useEffect, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { AdminField, AdminChoice, AdminError, useAdminAction } from "./AdminControls";
import { space } from "./mobileTheme";
import { useWorkspace } from "./Workspace";
import { client } from "./client";
import {
  ACTION_LABELS, MAX_WORKFLOW_ACTIONS, TASK_PRIORITIES, TRIGGER_LABELS,
  actionLabel, draftFromDefinition, featuresPath, parseFeatures, parseRoomAutomation,
  parseRuns, roomAutomationPath, runStatusLabel, triggerLabel, workflowBody,
  workflowDraftProblem, workflowPath, workflowRunsPath, workflowStatusLabel,
  workflowVersionsPath, workflowsPath, type ActionType, type RoomAutomation,
  type TriggerType, type WorkflowAction, type WorkflowDraft, type WorkflowRun,
} from "../../shared/communication/automation";

type Editor = { id?: string; version?: number; draft: WorkflowDraft };

export default function RoomAutomations({ conversation }: { conversation: string }) {
  const w = useWorkspace();
  if (!conversation || !w.company || w.foreground === false) return null;
  return <AutomationList key={JSON.stringify([w.company, w.session?.user.id, w.policyEpoch, conversation])}
    conversation={conversation} company={w.company} />;
}

function AutomationList({ company, conversation }: { company: string; conversation: string }) {
  const [attempt, setAttempt] = useState(0);
  const [room, setRoom] = useState<RoomAutomation | null>();
  const [editing, setEditing] = useState<Editor>();
  const [history, setHistory] = useState<{ id: string; runs: WorkflowRun[] }>();
  const { busy, error, setError, run } = useAdminAction();
  const root = "/companies/" + encodeURIComponent(company);
  useEffect(() => {
    let active = true;
    void (async () => {
      const features = parseFeatures(await client.request<unknown>(root + featuresPath).catch(() => null));
      if (!active || !features.workflowAutomation) return;
      const raw = await client.request<unknown>(root + roomAutomationPath(conversation)).catch(() => null);
      if (active) setRoom(raw ? parseRoomAutomation(raw) : null);
    })();
    return () => { active = false; };
  }, [root, conversation, attempt]);
  function refresh() {
    setRoom(undefined);
    setHistory(undefined);
    setEditing(undefined);
    setError("");
    setAttempt(value => value + 1);
  }
  function change(path: string, method: "POST" | "PATCH", body: unknown) {
    void run(async current => {
      await client.request(root + path, method, body);
      if (current()) refresh();
    });
  }
  if (room === undefined) return null;
  if (room?.canManage && editing) {
    return <AutomationEditor room={room} editor={editing} busy={busy} error={error}
      onClose={() => { setEditing(undefined); setError(""); }}
      onSave={draft => change(editing.id ? workflowVersionsPath(conversation, editing.id) : workflowsPath(conversation),
        "POST", workflowBody(draft, editing.version))} />;
  }
  return <Box accessibilityLabel="Room automations" style={{ gap: space.sm }}>
    <Text accessibilityRole="header" style={ui.name}>Automations</Text>
    {!room && <Text accessibilityRole="alert">Automations could not be refreshed.</Text>}
    {room?.workflows.length === 0 && <Text>No automations act in this room.</Text>}
    {room?.workflows.map(wf => (
      <Box key={wf.id} accessibilityLabel={"Automation " + wf.name} style={{ gap: space.xs }}>
        <Text style={ui.name}>{wf.name}</Text>
        <Text style={ui.subtitle}>{triggerLabel(wf.trigger)} → {wf.actionTypes.map(actionLabel).join(", ")} · version {wf.currentVersion} · {workflowStatusLabel(wf)}</Text>
        {room.canManage && <Box style={ui.row}>
          <Action title={wf.status === "active" ? "Pause" : "Resume"} disabled={busy}
            onPress={() => change(workflowPath(conversation, wf.id), "PATCH",
              { status: wf.status === "active" ? "paused" : "active" })} />
          {wf.definition && <Action title="Publish a new version" disabled={busy} onPress={() => {
            if (wf.definition) setEditing({ id: wf.id, version: wf.currentVersion, draft: draftFromDefinition(wf.definition) });
          }} />}
        </Box>}
        {room.canSeeRuns && <Action title="Run history" expanded={history?.id === wf.id} disabled={busy}
          onPress={() => {
            const close = history?.id === wf.id;
            setHistory(undefined);
            if (!close) void run(async current => {
              const raw = await client.request(root + workflowRunsPath(conversation, wf.id));
              if (current()) setHistory({ id: wf.id, runs: parseRuns(raw) });
            });
          }} />}
        {room.canSeeRuns && history?.id === wf.id && (
          history.runs.length ? history.runs.map(row => <Text key={row.id} style={ui.subtitle}>
            {runStatusLabel(row)} · version {row.version} · {row.createdAt}
            {row.steps.map(step => step.taskId ? " · Task " + step.taskId : "").join("")}
          </Text>) : <Text>No runs yet.</Text>
        )}
      </Box>
    ))}
    {room?.canManage && <>
      {!room.serviceAccounts.length && <Text style={ui.subtitle}>An administrator must first assign a service account to this room.</Text>}
      <Action title="New automation" disabled={busy || !room.serviceAccounts.length} onPress={() => {
        const account = room.serviceAccounts[0];
        setEditing({ draft: { name: "", serviceAccountId: account.id, trigger: "message.posted", keyword: "",
          actions: [{ type: account.actions[0] ?? "message.post" }] } });
      }} />
    </>}
    <AdminError message={error} />
    <Action title="Refresh automations" disabled={busy} onPress={refresh} />
  </Box>;
}

function AutomationEditor({ room, editor, busy, error, onClose, onSave }: {
  room: RoomAutomation; editor: Editor; busy: boolean; error: string;
  onClose: () => void; onSave: (draft: WorkflowDraft) => void;
}) {
  const { work } = useWorkspace();
  const [draft, setDraft] = useState(editor.draft);
  const account = room.serviceAccounts.find(item => item.id === draft.serviceAccountId);
  const owners = work?.people.filter(person => person.active !== false) ?? [];
  const update = (patch: Partial<WorkflowDraft>) => setDraft(before => ({ ...before, ...patch }));
  const replace = (index: number, action: WorkflowAction) =>
    update({ actions: draft.actions.map((old, i) => i === index ? action : old) });
  const invalid = workflowDraftProblem(draft) ||
    (draft.actions.some(a => !account?.actions.includes(a.type)) && "Choose actions allowed for this service account.") ||
    (draft.actions.some(a => a.type === "webhook.call" && !room.endpoints.some(e => e.id === a.endpointId)) && "Choose an available webhook.") ||
    (draft.actions.some(a => a.type === "task.create" && !owners.some(p => p.id === a.ownerId)) && "Choose an active task owner.");
  return <Box style={{ gap: space.sm }}>
    <Text style={ui.name} accessibilityRole="header">{editor.id ? "Edit automation" : "New automation"}</Text>
    <AdminField label="Automation name" value={draft.name} onChange={name => update({ name })} disabled={busy} />
    <AdminChoice label="Trigger" value={draft.trigger} disabled={busy}
      options={(Object.keys(TRIGGER_LABELS) as TriggerType[]).map(value => ({ value, label: TRIGGER_LABELS[value] }))}
      onChange={trigger => update({ trigger, keyword: "" })} />
    {draft.trigger === "message.posted" && <AdminField label="Keyword (optional)" value={draft.keyword}
      onChange={keyword => update({ keyword })} disabled={busy} />}
    <AdminChoice label="Service account" value={draft.serviceAccountId} disabled={busy}
      options={room.serviceAccounts.map(s => ({ value: s.id, label: s.name }))}
      onChange={serviceAccountId => update({ serviceAccountId })} />
    {draft.actions.map((action, i) => <Box key={i} style={{ gap: space.xs }}>
      <AdminChoice label={"Action " + (i + 1)} value={action.type} disabled={busy}
        options={(account?.actions ?? []).map(value => ({ value, label: ACTION_LABELS[value] }))}
        onChange={(type: ActionType) => { if (type !== action.type) replace(i, { type }); }} />
      {action.type === "message.post" ? <AdminField label="Message to post" value={action.body ?? ""}
        multiline disabled={busy} onChange={body => replace(i, { ...action, body })} />
        : action.type === "webhook.call" ? <AdminChoice label="Webhook" value={action.endpointId ?? ""}
          disabled={busy} options={room.endpoints.map(e => ({ value: e.id, label: e.name + " · " + e.host }))}
          onChange={endpointId => replace(i, { ...action, endpointId })} />
        : <>
          <AdminField label="Task title" value={action.title ?? ""} disabled={busy}
            onChange={title => replace(i, { ...action, title })} />
          <AdminChoice label="Owner" value={action.ownerId ?? ""} disabled={busy}
            options={owners.map(owner => ({ value: owner.id, label: owner.name + (owner.employeeId ? " · " + owner.employeeId : "") }))}
            onChange={ownerId => replace(i, { ...action, ownerId })} />
          <AdminChoice label="Priority" value={action.priority ?? "medium"} disabled={busy}
            options={TASK_PRIORITIES.map(value => ({ value, label: value }))}
            onChange={priority => replace(i, { ...action, priority })} />
        </>}
      {draft.actions.length > 1 && <Action title={"Remove action " + (i + 1)} disabled={busy}
        onPress={() => update({ actions: draft.actions.filter((_, j) => i !== j) })} />}
    </Box>)}
    <Action title="Add action" disabled={busy || draft.actions.length >= MAX_WORKFLOW_ACTIONS}
      onPress={() => update({ actions: [...draft.actions, { type: account?.actions[0] ?? "message.post" }] })} />
    {invalid && <Text style={ui.subtitle}>{invalid}</Text>}
    <AdminError message={error} />
    <Action title={editor.id ? "Publish version" : "Create automation"} primary busy={busy}
      disabled={!!invalid} onPress={() => onSave(draft)} />
    <Action title="Cancel" disabled={busy} onPress={onClose} />
  </Box>;
}
