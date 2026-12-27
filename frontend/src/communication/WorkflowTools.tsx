import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useEffect, useState, useEffectEvent, useRef } from 'react';
import type { Conversation, Message } from './types';
import type { WorkspaceData, Task } from '../types';
import { ownsScope } from '../components/UI';
import {
  canPinMore,
  linkLabel,
  messageLinksPath,
  parseMessageLinks,
  parseRoomTabs,
  pinTabBody,
  pinnableTasks,
  revisionNote,
  roomTabPath,
  roomTabsPath,
  tabLabel,
  type MessageLink,
  type RoomTab,
} from '../../../shared/communication/workLinks';
import { ApiError } from '../data/api';
import RoomAutomations from './RoomAutomations';
import AutomatedBadge from './AutomatedBadge';
import '../styles/connect-dialogs.css';
interface Intake {
  id: string;
  title: string;
  summary: string;
  state: string;
  version: number;
  departmentId: string;
  taskId: string;
  createdBy?: string;
  createdAt: string;
}
interface ExpenseLink {
  id: string;
  title: string;
  status: string;
  amountMinor: number;
  currency: string;
}
export default function WorkflowTools({
  conversation,
  source,
  data,
  command,
  onClose,
  onTask,
  onProject,
  onSource,
  requestId,
}: {
  conversation: Conversation | null;
  requestId?: string;
  source: Message | null;
  data: WorkspaceData;
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
  onClose: () => void;
  onTask?: (id: string) => void;
  onProject?: (id: string) => void;
  onSource?: (id: string) => void;
}) {
  const [mode, setMode] = useState<'request' | 'expense'>('request');
  const maySort = (item: Intake) =>
    ['founder', 'ceo', 'admin'].includes(data.me.role) ||
    (data.me.role === 'head' && item.departmentId === data.me.departmentId);
  // A task that is not in the list yet stays possible: the server decides then
  const taskDone = (item: Intake) =>
    (data.tasks.find((task) => task.id === item.taskId)?.status ?? 'done') === 'done';
  const [title, setTitle] = useState(source?.body.slice(0, 200) ?? '');
  const [summary, setSummary] = useState('');
  const [department, setDepartment] = useState(data.me.departmentId ?? '');
  const [category, setCategory] = useState('');
  const [vendor, setVendor] = useState('');
  const [invoice, setInvoice] = useState('');
  const [expenseDate, setExpenseDate] = useState('');
  const [amount, setAmount] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [preview, setPreview] = useState<{ audienceUserIds: string[]; notice: string } | null>(
    null,
  );
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [requests, setRequests] = useState<Intake[]>([]);
  const [links, setLinks] = useState<Task[]>([]);
  const [expenseLinks, setExpenseLinks] = useState<ExpenseLink[]>([]);
  const [owner, setOwner] = useState(data.me.id);
  const [due, setDue] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [split, setSplit] = useState('');
  const [actions, setActions] = useState<string[]>([]);
  const [sources, setSources] = useState<
    Record<
      string,
      { messageId: string; revision: number; currentRevision: number; outOfDate: boolean }[]
    >
  >({});
  // T049: room tabs (existing project/task IDs) and the selected message's
  // link previews. Both are re-checked by the server at every read; an item
  // the reader cannot open now arrives as a uniform "unavailable" entry.
  // Each list is kept, keyed by its room or message, until the next answer
  // arrives: a refresh never blanks it, and another room or message never
  // shows it. A failed read still clears it.
  const [tabState, setTabState] = useState<{ key: string; tabs: RoomTab[] }>({ key: '', tabs: [] });
  const [linkState, setLinkState] = useState<{ key: string; links: MessageLink[] }>({ key: '', links: [] });
  const tabKey = conversation?.id ?? '';
  const linkKey = conversation && source ? `${conversation.id}:${source.id}:${source.revision}` : '';
  const tabs = tabState.key === tabKey ? tabState.tabs : [];
  const messageLinks = linkState.key === linkKey ? linkState.links : [];
  const [tabProject, setTabProject] = useState('');
  const [tabError, setTabError] = useState('');
  const alive = useRef(true);
  const revision = useRef(0);
  async function refresh() {
    const current = ++revision.current;
    setLinks([]);
    setSources({});
    setRequests([]);
    setExpenseLinks([]);
    // A 404 is the uniform "nothing here for you" (or an older server
    // without these surfaces): shown as no tabs or links. Any other failure
    // (403, 5xx, network) is a real error and is shown, not hidden as empty.
    const failures: string[] = [];
    const optional = (p: Promise<unknown>) =>
      p.catch((e: unknown) => {
        if (!(e instanceof ApiError && e.status === 404))
          failures.push((e as Error).message || 'Request failed.');
        return null;
      });
    const [tabRows, linkRows] = await Promise.all([
      conversation
        ? optional(command<unknown>(roomTabsPath(conversation.id), undefined, 'GET'))
        : Promise.resolve(null),
      conversation && source
        ? optional(command<unknown>(messageLinksPath(conversation.id, source.id), undefined, 'GET'))
        : Promise.resolve(null),
    ]);
    if (!alive.current || revision.current !== current) return;
    setTabState({ key: tabKey, tabs: parseRoomTabs(tabRows) });
    setLinkState({ key: linkKey, links: parseMessageLinks(linkRows) });
    setTabError(failures.length ? 'Room tabs or links could not be loaded: ' + failures[0] : '');
    const [r, t, e] = await Promise.all([
      requestId
        ? command<{ request: Intake }>(
            `/communication/requests/${requestId}`,
            undefined,
            'GET',
          ).then((r) => ({ requests: [r.request] }))
        : command<{ requests: Intake[] }>('/communication/requests', undefined, 'GET'),
      conversation
        ? command<{ tasks: Task[] }>(
            `/conversations/${conversation.id}/work-links`,
            undefined,
            'GET',
          )
        : Promise.resolve({ tasks: [] as Task[] }),
      conversation
        ? command<{ expenses: ExpenseLink[] }>(
            `/conversations/${conversation.id}/expense-links`,
            undefined,
            'GET',
          )
        : Promise.resolve({ expenses: [] as ExpenseLink[] }),
    ]);
    if (!alive.current || revision.current !== current) return;
    const checked = await Promise.all(
      t.tasks.map(async (task) => {
        try {
          const v = await command<{
            sources: {
              messageId: string;
              revision: number;
              currentRevision: number;
              outOfDate: boolean;
            }[];
          }>(`/conversations/${conversation?.id}/work-links/${task.id}/sources`, undefined, 'GET');
          return [task.id, v.sources] as const;
        } catch {
          return [task.id, null] as const;
        }
      }),
    );
    if (!alive.current || revision.current !== current) return;
    const accessible = new Set(checked.filter(([, s]) => s).map(([id]) => id));
    setRequests(r.requests);
    setLinks(t.tasks.filter((t) => accessible.has(t.id)));
    setSources(Object.fromEntries(checked.filter(([, s]) => s).map(([id, s]) => [id, s!])));
    setExpenseLinks(e.expenses);
  }
  const refreshEvent = useEffectEvent(() => {
    void refresh().catch((e) => {
      if (alive.current) setError(e.message);
    });
  });
  useEffect(() => {
    alive.current = true;
    refreshEvent();
    const timer = conversation ? setInterval(() => refreshEvent(), 15000) : undefined;
    const event = () => refreshEvent();
    window.addEventListener('schach-work-event', event);
    return () => {
      alive.current = false;
      revision.current++;
      clearInterval(timer);
      window.removeEventListener('schach-work-event', event);
    };
  }, [conversation?.id, requestId, source?.id, source?.revision]);
  async function pin(kind: 'project' | 'task', targetId: string) {
    if (!conversation || !targetId) return;
    try {
      await command(roomTabsPath(conversation.id), pinTabBody(kind, targetId));
      setTabProject('');
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function unpin(tab: RoomTab) {
    if (!conversation) return;
    try {
      await command(roomTabPath(conversation.id, tab.id), undefined, 'DELETE');
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const canPin = !!conversation && data.me.role !== 'viewer' && canPinMore(tabs);
  const pinnable = new Set(pinnableTasks(links, tabs).map((t) => t.id));
  const change = () => {
    setPreview(null);
    setConfirmed(false);
  };
  const conversion = {
    retryKey: key,
    anchorMessageId: source?.id,
    sources: source ? [{ messageId: source.id, revision: source.revision }] : [],
    expectedPolicyVersion: conversation?.version,
    publication: { excerpt: summary, attachmentIds: [] },
    expense: {
      departmentId: department,
      categoryId: category,
      title,
      description: '',
      vendor,
      invoiceNumber: invoice,
      expenseDate,
      amountMinor: Number(amount),
      projectId: '',
      taskId: '',
      receiptExceptionReason: '',
    },
  };
  async function publish(create: boolean) {
    if (!source || !conversation) return;
    setBusy(true);
    try {
      if (mode === 'expense') {
        if (!/^\d+$/.test(amount) || !Number.isSafeInteger(Number(amount)))
          throw new Error('Enter an exact integer amount in minor units.');
        const result = await command<{ audienceUserIds: string[]; notice: string }>(
          `/conversations/${conversation?.id}/expense-conversions${create ? '' : '/preview'}`,
          conversion,
        );
        if (!create) {
          setPreview(result);
          return;
        }
      } else {
        if (!create) {
          setPreview(
            await command<{ audienceUserIds: string[]; notice: string }>(
              `/conversations/${conversation?.id}/requests/preview`,
              {
                retryKey: key,
                anchorMessageId: source.id,
                sourceRevision: source.revision,
                expectedPolicyVersion: conversation?.version,
                departmentId: department,
                title,
                summary,
              },
            ),
          );
          return;
        }
        await command(`/conversations/${conversation?.id}/requests`, {
          retryKey: key,
          anchorMessageId: source.id,
          sourceRevision: source.revision,
          expectedPolicyVersion: conversation?.version,
          departmentId: department,
          title,
          summary,
        });
      }
      setKey(crypto.randomUUID());
      await refresh();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function assign(item: Intake) {
    try {
      await command(`/communication/requests/${item.id}/assign`, {
        expectedVersion: item.version,
        task: {
          title: item.title,
          description: item.summary,
          ownerId: owner,
          reviewerId: reviewer,
          requiresApproval: !!reviewer,
          departmentId: item.departmentId,
          projectId: '',
          parentId: '',
          priority: 'medium',
          status: 'todo',
          dueDate: due,
          startDate: '',
          estimatedHours: 0,
          tags: [],
          checklist: [],
          dependencies: [],
          collaborators: [],
          recurrence: 'none',
        },
      });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const [closing, setClosing] = useState<{ item: Intake; state: string } | null>(null);
  const [outcomeReason, setOutcomeReason] = useState('');
  async function close(item: Intake, state: string, reason: string) {
    if (busy || !reason.trim()) return;
    setBusy(true);
    try {
      await command(
        `/communication/requests/${item.id}`,
        { expectedVersion: item.version, state, reason },
        'PATCH',
      );
      setClosing(null);
      setOutcomeReason('');
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Published work and finance" className="connect-workflow">
      <h3>Published work and finance</h3>
      <p className="connect-hint">
        {conversation
          ? 'Links are shown only when you can read both the source and the destination record.'
          : 'This intake contains independently published content. Triage does not grant private conversation access.'}
      </p>
      {conversation && (
        <div role="group" aria-label="Room tabs" className="connect-workflow-tabs">
          <h4>Room tabs</h4>
          {tabError && (
            <p role="alert" className="connect-error">
              {tabError}
            </p>
          )}
          {tabs.length === 0 && !tabError && (
            <p className="connect-hint">No project or task is pinned to this room.</p>
          )}
          {tabs.map((tab) => (
            <article key={tab.id} className="connect-workflow-item">
              <p>{tabLabel(tab)}</p>
              {tab.state === 'available' && tab.kind === 'task' && tab.targetId && (
                <Button
                  className="button button-secondary button-small"
                  onClick={() => onTask?.(tab.targetId!)}
                >
                  Open tab task
                </Button>
              )}
              {tab.state === 'available' && tab.kind === 'project' && tab.targetId && onProject && (
                <Button
                  className="button button-secondary button-small"
                  onClick={() => onProject(tab.targetId!)}
                >
                  Open tab project
                </Button>
              )}
              {tab.canRemove && (
                <Button
                  className="button button-secondary button-small"
                  onClick={() => void unpin(tab)}
                >
                  Remove tab
                </Button>
              )}
            </article>
          ))}
          {canPin && data.projects?.length > 0 && (
            <div className="connect-workflow-assign">
              <Label>
                Pin a project
                <WorkspaceSelect value={tabProject} onValueChange={setTabProject}>
                  <SelectOption value="">Choose project</SelectOption>
                  {data.projects.map((p) => (
                    <SelectOption key={p.id} value={p.id}>
                      {p.name}
                    </SelectOption>
                  ))}
                </WorkspaceSelect>
              </Label>
              <Button
                className="button button-secondary button-small"
                disabled={!tabProject}
                onClick={() => void pin('project', tabProject)}
              >
                Pin project as tab
              </Button>
            </div>
          )}
        </div>
      )}
      {source && conversation && (
        <div role="group" aria-label="Work published from this message" className="connect-workflow-tabs">
          <h4>Published from this message</h4>
          {/* T050: the source (and the draft title taken from it) was written by a workflow. */}
          <AutomatedBadge automation={source.automation} />
          {messageLinks.length === 0 && (
            <p className="connect-hint">Nothing you can see was published from this message.</p>
          )}
          {messageLinks.map((link, i) => (
            <p key={link.state === 'available' ? link.kind + link.id : 'unavailable-' + i}>
              {linkLabel(link)}
              {link.state === 'available' && revisionNote(link) ? ' · ' + revisionNote(link) : ''}
            </p>
          ))}
        </div>
      )}
      {links.map((t) => (
        <article key={t.id} className="connect-workflow-item">
          <p>
            {t.code} · {t.title} · {t.status} · {t.dueDate || 'No deadline'}
          </p>
          <Button className="button button-secondary button-small" onClick={() => onTask?.(t.id)}>
            Open task: {t.title}
          </Button>
          {canPin && pinnable.has(t.id) && (
            <Button
              className="button button-secondary button-small"
              onClick={() => void pin('task', t.id)}
            >
              Pin as room tab
            </Button>
          )}
          {sources[t.id]?.map((source) => (
            <p key={source.messageId}>
              {source.outOfDate
                ? 'Source changed; published excerpt remains its reviewed revision.'
                : 'Published source is current.'}{' '}
              Revision {source.revision} · current {source.currentRevision}
              <Button
                className="button button-secondary button-small"
                onClick={() => onSource?.(source.messageId)}
              >
                Open current source
              </Button>
            </p>
          ))}
        </article>
      ))}
      {expenseLinks.map((e) => (
        <p key={e.id} className="connect-workflow-item">
          {e.title} · {e.status} · {e.currency} {e.amountMinor / 100}
        </p>
      ))}
      {source && !source.removed && conversation && !conversation.archived &&
        !conversation.postingBlocked && conversation.permissions?.post !== false &&
        data.me.role !== 'viewer' && (
        <div className="connect-workflow-form">
          <Label>
            Publish as
            <WorkspaceSelect
              value={mode}
              onValueChange={(selectedValue) => {
                setMode(selectedValue as typeof mode);
                change();
              }}
            >
              <SelectOption value="request">Operational intake request</SelectOption>
              <SelectOption value="expense">Incurred-expense draft</SelectOption>
            </WorkspaceSelect>
          </Label>
          <Label>
            Published title
            <Input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                change();
              }}
            />
          </Label>
          <Label>
            Selected summary / excerpt
            <Textarea
              value={summary}
              onChange={(e) => {
                setSummary(e.target.value);
                change();
              }}
            />
          </Label>
          <Label>
            Responsible department
            <WorkspaceSelect
              value={department}
              onValueChange={(selectedValue) => {
                setDepartment(selectedValue);
                change();
              }}
            >
              <SelectOption value="">Choose department</SelectOption>
              {data.departments.map((d) => (
                <SelectOption key={d.id} value={d.id}>
                  {d.name}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </Label>
          {mode === 'expense' && (
            <>
              <Label>
                Category
                <WorkspaceSelect
                  value={category}
                  onValueChange={(selectedValue) => {
                    setCategory(selectedValue);
                    change();
                  }}
                >
                  <SelectOption value="">Choose category</SelectOption>
                  {data.expenseCategories
                    .filter((c) => c.active)
                    .map((c) => (
                      <SelectOption key={c.id} value={c.id}>
                        {c.name}
                      </SelectOption>
                    ))}
                </WorkspaceSelect>
              </Label>
              <Label>
                Vendor
                <Input
                  value={vendor}
                  onChange={(e) => {
                    setVendor(e.target.value);
                    change();
                  }}
                />
              </Label>
              <Label>
                Invoice number
                <Input
                  value={invoice}
                  onChange={(e) => {
                    setInvoice(e.target.value);
                    change();
                  }}
                />
              </Label>
              <Label>
                Incurred date
                <Input
                  type="date"
                  value={expenseDate}
                  onChange={(e) => {
                    setExpenseDate(e.target.value);
                    change();
                  }}
                />
              </Label>
              <Label>
                Exact amount in minor units ({data.company.currency})
                <Input
                  inputMode="numeric"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    change();
                  }}
                />
              </Label>
            </>
          )}
          {preview && (
            <div className="connect-disclosure" role="group" aria-label="Publication review">
              <h3>Review before publishing</h3>
              <p className="connect-disclosure-notice">{preview.notice}</p>
              <p className="connect-disclosure-title">
                Current audience:{' '}
                {preview.audienceUserIds
                  .map((uid) => data.people.find((p) => p.id === uid)?.name ?? 'Company member')
                  .join(', ')}
              </p>
              <Label className="connect-disclosure-ack">
                <Input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I reviewed the selected publication and work audience
              </Label>
            </div>
          )}
          <div className="connect-dialog-footer">
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              className={'button ' + (preview ? 'button-secondary' : 'button-primary')}
              disabled={busy || !title.trim() || !department}
              onClick={() => void publish(false)}
            >
              Preview publication
            </Button>
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              disabled={busy || !preview || !confirmed}
              onClick={() => void publish(true)}
            >
              Publish selected record
            </Button>
          </div>
          <Collapsible className="connect-workflow-split">
            <CollapsibleTrigger>Split into separate work actions</CollapsibleTrigger>
            <CollapsibleContent forceMount>
              <Label>
                Explicit split action titles, one per line
                <Textarea value={split} onChange={(e) => setSplit(e.target.value)} />
              </Label>
              <Button
                className="button button-secondary button-small"
                disabled={busy || split.split('\n').filter(Boolean).length < 2}
                onClick={() =>
                  void command<{ actionIds: string[] }>(
                    `/conversations/${conversation?.id}/work-actions`,
                    {
                      retryKey: key,
                      anchorMessageId: source.id,
                      sourceRevision: source.revision,
                      expectedPolicyVersion: conversation?.version,
                      titles: split.split('\n').filter(Boolean),
                    },
                  )
                    .then((v) => setActions(v.actionIds))
                    .catch((e) => setError(e.message))
                }
              >
                Declare separate work actions
              </Button>
            </CollapsibleContent>
          </Collapsible>
          {actions.length > 0 && (
            <p>
              Declared {actions.length} separate actions. Their identifiers are retained by the
              server for task conversion.
            </p>
          )}
        </div>
      )}
      <h4>Authorized intake queue</h4>
      {requests.length === 0 && <p className="connect-hint">No intake requests you can see yet.</p>}
      {requests.map((item) => (
        <article key={item.id} className="connect-workflow-item">
          <strong>
            {item.title} · {item.state}
          </strong>
          <p>{item.summary}</p>
          <small>Created {new Date(item.createdAt).toLocaleString()}</small>
          {item.state === 'open' &&
            maySort(item) && (
              <div className="connect-workflow-assign">
                <Label>
                  Task owner
                  <WorkspaceSelect
                    value={owner}
                    onValueChange={(selectedValue) => setOwner(selectedValue)}
                  >
                    {data.people
                      .filter((p) => p.active && p.role !== 'viewer' && ownsScope(data, p.id))
                      .map((p) => (
                        <SelectOption key={p.id} value={p.id}>
                          {p.name}
                        </SelectOption>
                      ))}
                  </WorkspaceSelect>
                </Label>
                <Label>
                  Independent reviewer
                  <WorkspaceSelect
                    value={reviewer}
                    onValueChange={(selectedValue) => setReviewer(selectedValue)}
                  >
                    <SelectOption value="">No review</SelectOption>
                    {data.people
                      .filter((p) => p.active && p.role !== 'viewer' && p.id !== owner)
                      .map((p) => (
                        <SelectOption key={p.id} value={p.id}>
                          {p.name}
                        </SelectOption>
                      ))}
                  </WorkspaceSelect>
                </Label>
                <Label>
                  Task due date
                  <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
                </Label>
                <Button
                  className="button button-primary button-small"
                  disabled={!due}
                  onClick={() => void assign(item)}
                >
                  Assign through task workflow
                </Button>
              </div>
            )}
          {!['resolved', 'cancelled'].includes(item.state) && data.me.role !== 'viewer' && (
            <>
              {item.taskId && (maySort(item) || item.createdBy === data.me.id) && taskDone(item) && (
                <Button
                  className="button button-secondary button-small"
                  onClick={() => {
                    setClosing({ item, state: 'resolved' });
                    setOutcomeReason('');
                  }}
                >
                  Resolve after task acceptance
                </Button>
              )}
              <Button
                className="button button-secondary button-small"
                onClick={() => {
                  setClosing({ item, state: 'cancelled' });
                  setOutcomeReason('');
                }}
              >
                Cancel with reason
              </Button>
            </>
          )}
        </article>
      ))}
      {closing && (
        <div className="connect-workflow-form">
          <Label>
            Intake outcome reason
            <Textarea
              aria-label="Intake outcome reason"
              value={outcomeReason}
              maxLength={4000}
              disabled={busy}
              onChange={(e) => setOutcomeReason(e.target.value)}
            />
          </Label>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={busy || !outcomeReason.trim()}
            onClick={() => void close(closing.item, closing.state, outcomeReason)}
          >
            Confirm intake {closing.state}
          </Button>
        </div>
      )}
      {/* T050: room automations (only when the tenant flag is on). */}
      {conversation && <RoomAutomations conversationId={conversation.id} people={data.people ?? []} command={command} />}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </section>
  );
}
