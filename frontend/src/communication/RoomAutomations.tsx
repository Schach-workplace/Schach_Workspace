import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useEffect, useRef, useState } from 'react';
import {
  ACTION_LABELS,
  MAX_WORKFLOW_ACTIONS,
  TASK_PRIORITIES,
  TRIGGER_LABELS,
  actionLabel,
  draftFromDefinition,
  featuresPath,
  parseFeatures,
  parseRoomAutomation,
  parseRuns,
  roomAutomationPath,
  runStatusLabel,
  triggerLabel,
  workflowBody,
  workflowDraftProblem,
  workflowPath,
  workflowRunsPath,
  workflowStatusLabel,
  workflowVersionsPath,
  workflowsPath,
  type ActionType,
  type RoomAutomation,
  type TriggerType,
  type WorkflowAction,
  type WorkflowDraft,
  type WorkflowRun,
  type WorkflowSummary,
} from '../../../shared/communication/automation';

// T050: a room's automations. Shown only when the tenant flag is on. Every
// member sees which automations act in the room and their status; room
// owners, moderators and admins publish versions, pause or resume, and read
// the run history (the user-visible result of every run).

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

const emptyDraft = (): WorkflowDraft => ({
  name: '',
  serviceAccountId: '',
  trigger: 'message.posted',
  keyword: '',
  actions: [{ type: 'message.post', body: '' }],
});

export default function RoomAutomations({
  conversationId,
  people,
  command,
}: {
  conversationId: string;
  people: { id: string; name: string; active?: boolean }[];
  command: Command;
}) {
  const [enabled, setEnabled] = useState(false);
  const [room, setRoom] = useState<RoomAutomation | null>(null);
  const [runs, setRuns] = useState<Record<string, WorkflowRun[]>>({});
  const [editing, setEditing] = useState<{ id?: string; version?: number; draft: WorkflowDraft } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  async function load() {
    const features = parseFeatures(await command<unknown>(featuresPath, undefined, 'GET').catch(() => null));
    if (!alive.current) return;
    setEnabled(features.workflowAutomation);
    if (!features.workflowAutomation) return;
    const raw = await command<unknown>(roomAutomationPath(conversationId), undefined, 'GET').catch(() => null);
    if (alive.current) setRoom(parseRoomAutomation(raw));
  }

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  if (!enabled || !room) return null;

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The automation change failed.');
    } finally {
      setBusy(false);
    }
  }

  async function showRuns(w: WorkflowSummary) {
    const raw = await command<unknown>(workflowRunsPath(conversationId, w.id), undefined, 'GET').catch(() => null);
    setRuns((current) => ({ ...current, [w.id]: parseRuns(raw) }));
  }

  function publish() {
    if (!editing) return;
    const problem = workflowDraftProblem(editing.draft);
    if (problem) {
      setError(problem);
      return;
    }
    void act(async () => {
      if (editing.id)
        await command(workflowVersionsPath(conversationId, editing.id), workflowBody(editing.draft, editing.version), 'POST');
      else await command(workflowsPath(conversationId), workflowBody(editing.draft), 'POST');
      setEditing(null);
    });
  }

  const draft = editing?.draft;
  const update = (patch: Partial<WorkflowDraft>) =>
    setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...patch } } : current));
  const updateAction = (i: number, patch: Partial<WorkflowAction>) =>
    update({ actions: draft!.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const owners = people.filter((p) => p.active !== false);

  return (
    <section aria-label="Room automations" className="connect-workflow-tabs">
      <h4>Automations</h4>
      {room.workflows.length === 0 && <p>No automations act in this room.</p>}
      {room.workflows.map((w) => (
        <article key={w.id} aria-label={`Automation ${w.name}`}>
          <strong>{w.name}</strong>
          <p>
            {triggerLabel(w.trigger)} → {w.actionTypes.map(actionLabel).join(', ')} · version {w.currentVersion}
          </p>
          <p>{workflowStatusLabel(w)}</p>
          {room.canManage && (
            <>
              <Button
                size="workspace"
                variant="secondary"
                className="button button-secondary"
                disabled={busy}
                onClick={() =>
                  void act(() => command(workflowPath(conversationId, w.id), { status: w.status === 'active' ? 'paused' : 'active' }, 'PATCH'))
                }
              >
                {w.status === 'active' ? 'Pause' : 'Resume'}
              </Button>
              {w.definition && (
                <Button
                  size="workspace"
                  variant="secondary"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => setEditing({ id: w.id, version: w.currentVersion, draft: draftFromDefinition(w.definition!) })}
                >
                  Publish a new version
                </Button>
              )}
            </>
          )}
          {room.canSeeRuns && (
            <Button size="workspace" variant="secondary" className="button button-secondary" onClick={() => void showRuns(w)}>
              Run history
            </Button>
          )}
          {runs[w.id] && (
            <ol aria-label={`Runs of ${w.name}`}>
              {runs[w.id].length === 0 && <li>No runs yet.</li>}
              {runs[w.id].map((run) => (
                <li key={run.id}>
                  {runStatusLabel(run)} · version {run.version} · {run.createdAt}
                  {run.steps.some((s) => s.taskId) && ` · task ${run.steps.find((s) => s.taskId)!.taskId}`}
                </li>
              ))}
            </ol>
          )}
        </article>
      ))}
      {room.canManage && !editing && (
        <Button
          size="workspace"
          variant="secondary"
          className="button button-secondary"
          disabled={busy || room.serviceAccounts.length === 0}
          onClick={() => setEditing({ draft: { ...emptyDraft(), serviceAccountId: room.serviceAccounts[0]?.id ?? '' } })}
        >
          New automation
        </Button>
      )}
      {room.canManage && room.serviceAccounts.length === 0 && (
        <p>An admin must first create a service account scoped to this room.</p>
      )}
      {draft && (
        <div className="connect-workflow-form" aria-label="Automation editor">
          <Label>
            Automation name
            <Input aria-label="Automation name" value={draft.name} maxLength={120} onChange={(e) => update({ name: e.target.value })} />
          </Label>
          <Label>
            Trigger
            <select aria-label="Trigger" value={draft.trigger} onChange={(e) => update({ trigger: e.target.value as TriggerType })}>
              {(Object.keys(TRIGGER_LABELS) as TriggerType[]).map((t) => (
                <option key={t} value={t}>
                  {TRIGGER_LABELS[t]}
                </option>
              ))}
            </select>
          </Label>
          {draft.trigger === 'message.posted' && (
            <Label>
              Only messages containing (optional)
              <Input aria-label="Keyword" value={draft.keyword} maxLength={100} onChange={(e) => update({ keyword: e.target.value })} />
            </Label>
          )}
          <Label>
            Service account
            <select aria-label="Service account" value={draft.serviceAccountId} onChange={(e) => update({ serviceAccountId: e.target.value })}>
              {room.serviceAccounts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.actions.map(actionLabel).join(', ')})
                </option>
              ))}
            </select>
          </Label>
          {draft.actions.map((a, i) => (
            <fieldset key={i} aria-label={`Action ${i + 1}`}>
              <select
                aria-label={`Action ${i + 1} type`}
                value={a.type}
                onChange={(e) => updateAction(i, { type: e.target.value as ActionType })}
              >
                {(Object.keys(ACTION_LABELS) as ActionType[]).map((t) => (
                  <option key={t} value={t}>
                    {ACTION_LABELS[t]}
                  </option>
                ))}
              </select>
              {a.type === 'message.post' && (
                <Textarea aria-label={`Action ${i + 1} message`} value={a.body ?? ''} maxLength={2000} onChange={(e) => updateAction(i, { body: e.target.value })} />
              )}
              {a.type === 'task.create' && (
                <>
                  <Input aria-label={`Action ${i + 1} task title`} value={a.title ?? ''} maxLength={240} onChange={(e) => updateAction(i, { title: e.target.value })} />
                  <select aria-label={`Action ${i + 1} owner`} value={a.ownerId ?? ''} onChange={(e) => updateAction(i, { ownerId: e.target.value })}>
                    <option value="">Choose the owner</option>
                    {owners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <select aria-label={`Action ${i + 1} priority`} value={a.priority || 'medium'} onChange={(e) => updateAction(i, { priority: e.target.value })}>
                    {TASK_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {a.type === 'webhook.call' && (
                <select aria-label={`Action ${i + 1} endpoint`} value={a.endpointId ?? ''} onChange={(e) => updateAction(i, { endpointId: e.target.value })}>
                  <option value="">Choose an endpoint</option>
                  {room.endpoints.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} ({e.host})
                    </option>
                  ))}
                </select>
              )}
              {draft.actions.length > 1 && (
                <Button size="workspace" variant="secondary" className="button button-secondary" onClick={() => update({ actions: draft.actions.filter((_, j) => j !== i) })}>
                  Remove action
                </Button>
              )}
            </fieldset>
          ))}
          {draft.actions.length < MAX_WORKFLOW_ACTIONS && (
            <Button
              size="workspace"
              variant="secondary"
              className="button button-secondary"
              onClick={() => update({ actions: [...draft.actions, { type: 'message.post', body: '' }] })}
            >
              Add action
            </Button>
          )}
          <p>Published versions never change; runs record the version they ran. A run never does more than you can do now.</p>
          <Button size="workspace" className="button button-primary" disabled={busy} onClick={publish}>
            Publish
          </Button>
          <Button size="workspace" variant="secondary" className="button button-secondary" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </section>
  );
}
