import { FieldGroup } from '@/components/ui/field';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Label } from '@/components/ui/label';
import IntelligenceLauncher from './IntelligenceLauncher';
import CompletedTaskStatusDialog from './CompletedTaskStatusDialog';
import CommitmentTimezoneSelect from './CommitmentTimezoneSelect';
import ExecutionRecovery from './ExecutionRecovery';
import { clearAttemptScope } from '../data/businessAttempts';
import { ApiError } from '../data/api';
import { describeActivity } from '../../../shared/taskActivity';
import { checklistProgress } from '../../../shared/checklistProgress';
import {
  canAddChecklistItem,
  outcomeHint,
  pendingChecklistError,
  taskEffort,
  taskFieldsError,
  taskTags,
  taskTitleError,
} from '../../../shared/taskValidation';
import { canEditTaskDefinition } from '../../../shared/taskDefinition';
import { taskSections } from '../../../shared/workspaceNavigation';
import TaskTemplates from './TaskTemplates';
import TaskImpact from './TaskImpact';
import ScheduleReview from './ScheduleReview';
import {
  useBusinessAttempt,
  beginAttempt,
  businessKey,
  markAttemptCommitted,
  retireAttempt,
} from '../data/businessAttempts';
import { deadlineCandidates, localDeadline, deadlineChanged } from '../data/deadlines';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import * as Dialog from '@/components/ui/dialog';
import { useDialogBack } from './DialogHistory';
import { useConfirmation } from './ConfirmationDialog';
import '../styles/work.css';
import {
  ArrowDownToLine,
  ArrowRight,
  CalendarClock,
  CalendarDays,
  ChevronDown,
  CircleAlert,
  GitBranch,
  LayoutTemplate,
  ListChecks,
  Check,
  CheckCheck,
  ClipboardList,
  Clock3,
  FileText,
  History,
  LoaderCircle,
  MessageSquare,
  Paperclip,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useTaskDetail, useWorkspace } from '../store';
import { useRecordDraft, useUserDraftState, type RecordDraftMemory } from './useRecordDraft';
import type { CreateTaskInput, Task, Person } from '../types';
import {
  Avatar,
  canEditTask,
  canManage,
  canStructureTask,
  dateLabel,
  ErrorMessage,
  Field,
  personName,
  priorities,
  relativeTime,
  SaveButton,
  statuses,
  statusLabel,
  StatusBadge,
  today,
} from './UI';

type Draft = Omit<CreateTaskInput, 'estimatedHours'> & {
  estimatedHours: number | string;
  progress: number;
  blockerReason: string;
  deadlineChangeReason: string;
};

function isTaskField(target: EventTarget | null) {
  return target instanceof HTMLElement && target.matches('input, textarea, select');
}

export default function TaskDrawer(props: {
  taskId: string;
  onClose: () => void;
  initialProject?: string;
}) {
  useDialogBack(true, props.onClose);
  const [assistanceOpen, setAssistanceOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const detail = useTaskDetail(props.taskId, editing);
  useEffect(() => {
    if (!detail.task) setEditing(false);
  }, [detail.task]);
  const store = useWorkspace();
  const data = store.data;
  const memory = useRecordDraft(
    JSON.stringify([
      store.mode,
      store.session?.user.id,
      store.companyId,
      props.taskId,
      data?.readBasis,
      data?.me.role,
      data?.me.departmentId,
      data?.me.managerId,
    ]),
    detail.accessRevoked ||
      (!!data && props.taskId !== 'new' && !data.tasks.some((t) => t.id === props.taskId)),
  );
  return (
    <>
      <IntelligenceLauncher
        controlledOpen={assistanceOpen}
        onClose={() => setAssistanceOpen(false)}
        choices={
          detail.task
            ? [
                {
                  label: 'Selected task fields',
                  source: {
                    kind: 'task_fields',
                    id: detail.task.id,
                    expectedVersion: detail.task.version,
                    selectedFieldSet: 'narrative',
                  },
                },
                ...(detail.task.comments ?? []).map((c) => ({
                  label: 'Task comment: ' + c.body.slice(0, 80),
                  source: {
                    kind: 'task_comment' as const,
                    id: c.id,
                    parentId: props.taskId,
                    selectedFieldSet: 'body',
                  },
                })),
              ]
            : []
        }
      />
      <Dialog.Dialog open modal={!assistanceOpen} onOpenChange={(open) => !open && props.onClose()}>
        <Dialog.DialogPortal>
          <Dialog.DialogOverlay className="dialog-overlay" />
          <Dialog.DialogSurface
            className="task-sheet"
            onInteractOutside={(event) => {
              if (assistanceOpen) event.preventDefault();
            }}
            onFocusCapture={(event) =>
              setEditing(event.currentTarget.contains(event.target) && isTaskField(event.target))
            }
            onBlurCapture={(event) =>
              setEditing(
                event.currentTarget.contains(event.relatedTarget) &&
                  isTaskField(event.relatedTarget),
              )
            }
            onOpenAutoFocus={(event) => {
              if (assistanceOpen) event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              if (assistanceOpen) event.preventDefault();
            }}
          >
            {props.taskId !== 'new' && !detail.task ? (
              <>
                <header className="sheet-header">
                  <span className="sheet-breadcrumb">Tasks</span>
                  <Dialog.DialogClose className="icon-button" aria-label="Close task details">
                    <X size={20} />
                  </Dialog.DialogClose>
                </header>
                <div className="sheet-title">
                  <Dialog.DialogTitle>Task details</Dialog.DialogTitle>
                  <Dialog.DialogDescription role={detail.error ? 'alert' : 'status'}>
                    {detail.error || 'Loading task details…'}
                  </Dialog.DialogDescription>
                </div>
              </>
            ) : (
              <TaskDrawerBody
                {...props}
                onAssist={() => setAssistanceOpen(true)}
                memory={memory}
                resolvedTask={detail.task}
                resolvedPeople={detail.people}
              />
            )}
          </Dialog.DialogSurface>
        </Dialog.DialogPortal>
      </Dialog.Dialog>
    </>
  );
}
function TaskDrawerBody({
  onAssist,
  memory,
  resolvedTask,
  resolvedPeople,
  taskId,
  onClose: closeCaller,
  initialProject = '',
}: {
  onAssist: () => void;
  memory: RecordDraftMemory;
  resolvedTask?: Task;
  resolvedPeople?: Person[];
  taskId: string;
  onClose: () => void;
  initialProject?: string;
}) {
  const store = useWorkspace();
  const confirm = useConfirmation();
  const completionOwner = useMemo(() => ({}), [memory, taskId]);
  const activeCompletionOwner = useRef<object | null>(null);
  useLayoutEffect(() => {
    activeCompletionOwner.current = completionOwner;
    return () => {
      if (activeCompletionOwner.current === completionOwner) activeCompletionOwner.current = null;
    };
  }, [completionOwner]);
  const currentCompletion = () => activeCompletionOwner.current === completionOwner;
  const onClose = () => {
    if (currentCompletion()) closeCaller();
  };
  const data = {
    ...store.data!,
    people: Array.from(
      new Map([...store.data!.people, ...(resolvedPeople ?? [])].map((p) => [p.id, p])).values(),
    ),
  };
  const task = resolvedTask;
  const business = useBusinessAttempt<CreateTaskInput>('task-create');
  const makeDraft = (t?: Task): Draft =>
    t
      ? {
          title: t.title,
          description: t.description,
          ownerId: t.ownerId,
          reviewerId: t.reviewerId,
          departmentId: t.departmentId,
          projectId: t.projectId,
          parentId: t.parentId,
          priority: t.priority,
          status: t.status,
          dueDate: t.dueDate,
          deadlineMode: t.deadlineMode ?? 'all_day',
          dueAt: t.dueAt ?? '',
          dueTimezone: t.dueTimezone ?? '',
          startDate: t.startDate,
          estimatedHours: t.estimatedHours,
          tags: [...t.tags],
          checklist: t.checklist.map((c) => ({ ...c })),
          dependencies: [...t.dependencies],
          collaborators: [...t.collaborators],
          recurrence: t.recurrence,
          requiresApproval: t.requiresApproval,
          progress: t.progress,
          blockerReason: t.blockerReason,
          deadlineChangeReason: '',
        }
      : {
          title: '',
          description: '',
          ownerId: data.me.id,
          reviewerId: data.me.managerId,
          departmentId: data.me.departmentId,
          projectId: initialProject,
          parentId: '',
          priority: 'medium',
          status: 'todo',
          dueDate: '',
          deadlineMode: 'all_day',
          dueAt: '',
          dueTimezone: '',
          startDate: today(data.company.timezone),
          estimatedHours: 0,
          tags: [],
          checklist: [],
          dependencies: [],
          collaborators: [],
          recurrence: 'none',
          requiresApproval: false,
          progress: 0,
          blockerReason: '',
          deadlineChangeReason: '',
        };
  const [draft, setDraft] = useState<Draft>(() => ({
    ...makeDraft(task),
    ...(!task ? business.attempt?.payload : {}),
    ...((memory.patch as Partial<Draft>) ?? {}),
  }));
  // An inferred department describes the owner. Only a manual choice narrows the list.
  const [ownerFilter, setOwnerFilter] = useUserDraftState(memory, 'ownerFilter', '');
  const departments = data.taskAssignments?.departments ?? data.departments;
  const owners =
    data.taskAssignments?.owners ??
    data.people
      .filter((p) => p.active && p.role !== 'viewer')
      .map((p) => ({
        ...p,
        reviewerId:
          p.managerId || data.departments.find((d) => d.id === p.departmentId)?.headId || '',
      }));
  const ownerOptions = owners.filter((p) => !ownerFilter || p.departmentId === ownerFilter);
  const reviewers = data.people.filter((p) => p.active && p.role !== 'viewer');
  const assignedReviewer = owners.find((p) => p.id === draft.reviewerId);
  const [wallTime, setWallTime] = useUserDraftState(
    memory,
    'wallTime',
    task?.dueAt
      ? localDeadline(task.dueAt, task.dueTimezone || data.company.timezone).slice(11)
      : '16:00',
  );
  const [foldChoice, setFoldChoice] = useUserDraftState(
    memory,
    'foldChoice',
    task?.dueAt ? new Date(task.dueAt).toISOString() : '',
  );
  const candidates =
    draft.deadlineMode === 'timed' && draft.dueDate
      ? deadlineCandidates(
          draft.dueDate + 'T' + wallTime,
          draft.dueTimezone || data.company.timezone,
        )
      : [];
  const [version, setVersion] = useState(
    (memory.baseVersion as number | undefined) ?? task?.version ?? 0,
  );
  const [dirty, setDirtyState] = useState(!!memory.dirty);
  const setDirty = (next: boolean) => {
    if (next) {
      memory.baseVersion ??= version;
      memory.dirty = true;
    } else
      for (const key of [
        'patch',
        'baseVersion',
        'dirty',
        'tagText',
        'wallTime',
        'foldChoice',
        'ownerFilter',
      ])
        delete memory[key];
    setDirtyState(next);
  };
  const [tab, setTab] = useUserDraftState(memory, 'tab', 'details');
  const [error, setError] = useState('');
  const [returnToProgress, setReturnToProgress] = useState<Task>();
  const [checkText, setCheckText] = useUserDraftState(memory, 'checkText', '');
  const checkInput = useRef<HTMLInputElement>(null);
  const [showPendingError, setShowPendingError] = useState(false);
  const [comment, setComment] = useUserDraftState(memory, 'comment', '');
  const [tagText, setTagText, setFetchedTagText] = useUserDraftState(
    memory,
    'tagText',
    task?.tags.join(', ') || '',
  );
  const [reviewComment, setReviewComment] = useUserDraftState(memory, 'reviewComment', '');
  const [nudge, setNudge] = useUserDraftState(memory, 'nudge', '');
  const [hours, setHours] = useUserDraftState(memory, 'hours', '1');
  const [timeDate, setTimeDate] = useUserDraftState(
    memory,
    'timeDate',
    today(data.company.timezone),
  );
  const [timeNote, setTimeNote] = useUserDraftState(memory, 'timeNote', '');
  const fileRef = useRef<HTMLInputElement>(null);
  const [tool, setTool] = useState('');
  const toggleTool = (id: string, open: boolean) =>
    setTool((current) => (open ? id : current === id ? '' : current));
  // Planning tools whose submission is in flight or whose frozen attempt still
  // needs recovery open themselves so the recovery notice is never hidden.
  const [pendingTools, setPendingTools] = useState<Record<string, boolean>>({});
  const reportPending = useMemo(() => {
    const report = (id: string) => (pending: boolean) => {
      setPendingTools((current) =>
        !!current[id] === pending ? current : { ...current, [id]: pending },
      );
      if (pending) setTool(id);
    };
    return { schedule: report('schedule'), checklist: report('checklist') };
  }, []);
  const pendingChip = (id: string) =>
    pendingTools[id] ? <Badge className="pill pill-orange">Needs attention</Badge> : null;
  const writable = canEditTask(data, task);
  const lockedDefinition = task && !canEditTaskDefinition(data.me.id, task) ? task : undefined;
  const fieldsLocked =
    !writable || store.saving || task?.status === 'done' || (!task && !!business.attempt);
  const canSave = writable && task?.status !== 'done' && (!task || dirty || !!checkText.trim());
  const reviewerRequired = draft.requiresApproval || draft.status === 'in_review';
  const checklistCompletion = checklistProgress(draft.checklist);
  const pendingError = pendingChecklistError(checkText, draft.checklist.length);
  const canAdd = canAddChecklistItem(checkText, draft.checklist.length);
  const pendingHelp = (showPendingError || !canAdd) && pendingError;
  const structural = !task || canStructureTask(data, task);
  const canComment = data.me.role !== 'viewer';
  const canNudge = data.me.role !== 'viewer' && (writable || task?.reviewerId === data.me.id);
  const canEvidence =
    canNudge || (data.me.role !== 'viewer' && !!task?.collaborators.includes(data.me.id));
  const canLogTime = canEvidence;
  const canReview =
    task &&
    task.status === 'in_review' &&
    task.ownerId !== data.me.id &&
    (task.reviewerId === data.me.id || ['founder', 'ceo', 'admin'].includes(data.me.role));
  useEffect(() => {
    if (task && !dirty) {
      setDraft(makeDraft(task));
      setVersion(task.version);
      setFetchedTagText(task.tags.join(', '));
    }
  }, [task, dirty]); // Retain unsaved edits when a newer version arrives.
  const updateDraft = (patch: Partial<Draft>) => {
    if (!task && business.attempt) return;
    memory.patch = { ...((memory.patch as Partial<Draft>) ?? {}), ...patch };
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
  };
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => updateDraft({ [key]: value });
  function changeOwner(id: string) {
    const owner = ownerOptions.find((p) => p.id === id);
    if (!owner) return;
    const patch: Partial<Draft> = { ownerId: id, departmentId: owner.departmentId };
    if (!task) {
      patch.reviewerId = owner.reviewerId !== id ? owner.reviewerId : '';
    } else if (draft.reviewerId === id) {
      patch.reviewerId = '';
    }
    updateDraft(patch);
  }
  function changeDepartment(departmentId: string) {
    setOwnerFilter(departmentId);
    const owner = owners.find((p) => p.id === draft.ownerId);
    if (owner && owner.departmentId === departmentId) {
      updateDraft({ departmentId });
      return;
    }
    updateDraft({
      departmentId,
      ownerId: '',
      ...(!task ? { reviewerId: '' } : {}),
    });
  }
  function addChecklistItem() {
    if (!canAdd) return;
    set('checklist', [
      ...draft.checklist,
      { id: crypto.randomUUID(), text: checkText.trim(), done: false },
    ]);
    setCheckText('');
    setShowPendingError(false);
    checkInput.current?.focus();
  }
  async function perform(fn: () => Promise<unknown>) {
    setError('');
    try {
      await fn();
    } catch (e) {
      if (!task && e instanceof ApiError && [401, 403, 404].includes(e.status))
        clearAttemptScope(business.scope);
      if (currentCompletion())
        setError(
          e instanceof Error ? e.message : 'The change could not be saved. Please try again.',
        );
    }
  }
  const submitting = useRef(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canSave || store.saving || submitting.current) return;
    if (!draft.ownerId) {
      setError('Choose an accountable owner before saving.');
      return;
    }
    if (pendingError && (task || !business.attempt)) {
      setShowPendingError(true);
      checkInput.current?.focus();
      return;
    }
    submitting.current = true;
    await perform(async () => {
      let dueAt = '';
      if (draft.deadlineMode === 'timed') {
        if (candidates.length === 0)
          throw new Error('This local time does not exist. Choose another time.');
        if (candidates.length > 1 && !candidates.includes(foldChoice))
          throw new Error('Choose an offset for this repeated local time.');
        dueAt = candidates.length === 1 ? candidates[0] : foldChoice;
      }
      const checklist = draft.checklist.map((item) => ({ ...item, text: item.text.trim() }));
      const cleaned = {
        ...draft,
        title: draft.title.trim(),
        estimatedHours: taskEffort(draft.estimatedHours),
        ...(lockedDefinition
          ? {
              title: lockedDefinition.title,
              description: lockedDefinition.description,
              startDate: lockedDefinition.startDate,
            }
          : {}),
        checklist,
        dueAt,
        dueTimezone:
          draft.deadlineMode === 'timed' ? draft.dueTimezone || data.company.timezone : '',
        tags: taskTags(tagText),
      };
      const problem = taskTitleError(cleaned.title) || taskFieldsError(cleaned);
      if (problem) throw new Error(problem);
      if (task) {
        const { deadlineChangeReason, progress, ...patch } = cleaned;
        await store.mutate(
          `/tasks/${task.id}`,
          {
            ...patch,
            ...(!checklistCompletion ? { progress } : {}),
            ...(deadlineChanged(cleaned, task) ? { deadlineChangeReason } : {}),
            version,
          },
          'PATCH',
          onClose,
        );
        return;
      } else {
        const {
          progress: _progress,
          blockerReason: _blocker,
          deadlineChangeReason: _deadlineReason,
          ...input
        } = cleaned;
        const attempt = beginAttempt(
          business.scope,
          business.attempt?.payload ?? input,
          businessKey(),
          { path: '/tasks', method: 'POST' },
        );
        if (attempt.state === 'committed') {
          retireAttempt(business.scope, attempt.retryKey);
          onClose();
          return;
        }
        await store.mutate(
          '/tasks',
          { ...attempt.payload, retryKey: attempt.retryKey },
          'POST',
          (result) =>
            markAttemptCommitted(business.scope, attempt.retryKey, {
              ids: result.id ? [result.id] : [],
            }),
        );
        retireAttempt(business.scope, attempt.retryKey);
      }
      onClose();
    });
    submitting.current = false;
  }
  async function postComment(event: FormEvent) {
    event.preventDefault();
    if (!task || !comment.trim()) return;
    await perform(async () => {
      await store.mutate(`/tasks/${task.id}/comments`, { body: comment.trim() });
      if (currentCompletion()) setComment('');
    });
  }
  async function logTime(event: FormEvent) {
    event.preventDefault();
    if (!task) return;
    await perform(async () => {
      await store.mutate(`/tasks/${task.id}/time`, {
        hours: Number(hours),
        date: timeDate,
        note: timeNote,
      });
      if (currentCompletion()) {
        setTimeNote('');
        setHours('1');
      }
    });
  }
  const reviewBox = canReview && task && (
    <div className="wk-review">
      <div className="wk-review-head">
        <ShieldCheck size={16} />
        <h3>Your review is needed</h3>
      </div>
      <p>
        {task.reviewerId === data.me.id
          ? 'You are the assigned independent reviewer.'
          : `You can decide as a company leader. Assigned reviewer: ${task.reviewerId ? personName(data, task.reviewerId) : 'none'}.`}{' '}
        Owner: {personName(data, task.ownerId)}.
      </p>
      <p>
        {dirty
          ? 'Save your task edits before making a review decision.'
          : 'Check the outcome, evidence and acceptance criteria before approving.'}
      </p>
      <Textarea
        aria-label="Review feedback"
        rows={2}
        value={reviewComment}
        onChange={(e) => setReviewComment(e.target.value)}
        placeholder="Add review feedback…"
      />
      <div className="review-actions wk-actions">
        {!dirty && !reviewComment.trim() && (
          <span className="wk-hint">Feedback is required to request changes.</span>
        )}
        <Button
          variant="secondary"
          size="workspace"
          className="button button-secondary"
          disabled={store.saving || dirty || !reviewComment.trim()}
          onClick={() =>
            perform(async () => {
              await store.mutate(`/tasks/${task.id}/review`, {
                decision: 'request_changes',
                comment: reviewComment,
                version: task.version,
              });
              if (currentCompletion()) setReviewComment('');
            })
          }
        >
          Request changes
        </Button>
        <Button
          className="button button-dark"
          disabled={store.saving || dirty}
          onClick={() =>
            perform(async () => {
              await store.mutate(`/tasks/${task.id}/review`, {
                decision: 'approve',
                comment: reviewComment,
                version: task.version,
              });
              if (currentCompletion()) setReviewComment('');
            })
          }
        >
          <Check size={15} />
          Accept work
        </Button>
      </div>
    </div>
  );
  const activity = task
    ? data.activities
        .filter((a) => a.taskId === task.id)
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];
  return (
    <>
      {returnToProgress && task && writable && (
        <CompletedTaskStatusDialog
          task={returnToProgress}
          currentVersion={task.version}
          status="in_progress"
          onClose={() => setReturnToProgress(undefined)}
          onSaved={() => {
            if (currentCompletion()) setDirty(false);
          }}
        />
      )}
      <header className="sheet-header">
        <div className="sheet-breadcrumb">
          <ClipboardList size={17} />
          <span>{task ? task.code : 'New task'}</span>
          {task && (
            <>
              <span className="slash">/</span>
              <StatusBadge status={task.status} />
            </>
          )}
        </div>
        <Dialog.DialogClose className="icon-button" aria-label="Close task details">
          <X size={20} />
        </Dialog.DialogClose>
      </header>
      <div className="sheet-title">
        <div className="wk-title-row">
          <Dialog.DialogTitle>{task ? task.title : 'Make the next step clear.'}</Dialog.DialogTitle>
          {task && (
            <Button className="button button-secondary button-small" onClick={onAssist}>
              Local assistance
            </Button>
          )}
        </div>
        <Dialog.DialogDescription>
          {task
            ? `Created by ${personName(data, task.createdBy)} · ${dateLabel(task.createdAt)} · Version ${task.version}`
            : 'One outcome. One owner. A shared commitment.'}
        </Dialog.DialogDescription>
      </div>
      {task && (
        <div className="sheet-tabs" role="group" aria-label="Task sections">
          {taskSections.map(({ value, label }) => {
            const Icon = { details: ClipboardList, activity: MessageSquare, evidence: Paperclip }[
              value
            ];
            return (
              <Button
                key={value}
                aria-pressed={tab === value}
                onClick={() => setTab(value)}
                className={tab === value ? 'active' : ''}
              >
                <Icon size={15} />
                {label}
                {value === 'activity' && task.comments.length > 0 && ` · ${task.comments.length}`}
              </Button>
            );
          })}
        </div>
      )}
      <div className="sheet-scroll">
        <ErrorMessage error={error} />
        {task && dirty && task.version !== version && (
          <div className="notice notice-warning">
            This task was updated while you were editing. Your changes are preserved.{' '}
            <Button
              type="button"
              className="text-button"
              onClick={async () => {
                if (
                  !(await confirm({
                    title: 'Load the latest version?',
                    description: 'What you typed here is lost.',
                    confirmLabel: 'Load latest version',
                  }))
                )
                  return;
                setDraft(makeDraft(task));
                setOwnerFilter('');
                setVersion(task.version);
                setFetchedTagText(task.tags.join(', '));
                setDirty(false);
              }}
            >
              Load latest version
            </Button>
          </div>
        )}
        {!writable && <div className="notice">Task fields are read-only for your role.</div>}
        {task?.status === 'done' && tab === 'details' && (
          <div className="notice">
            <strong>Accepted task.</strong> Task fields are locked while the status is Done.
            {writable && (
              <Button
                type="button"
                className="text-button"
                disabled={store.saving}
                onClick={() => setReturnToProgress(task)}
              >
                Return to In progress
                <ArrowRight size={14} />
              </Button>
            )}
          </div>
        )}
        {tab === 'details' && task?.status === 'blocked' && task.blockerReason && (
          <div className="wk-blocked" role="note">
            <CircleAlert size={15} />
            <span>
              <strong>Blocked:</strong> {task.blockerReason}
            </span>
          </div>
        )}
        {tab === 'details' && task && task.status === 'in_review' && !canReview && (
          <div className="wk-review wk-review-waiting">
            <div className="wk-review-head">
              <ShieldCheck size={16} />
              <h3>Waiting for independent review</h3>
            </div>
            <p>
              {task.ownerId === data.me.id
                ? 'You submitted this work, so you cannot accept it yourself. '
                : ''}
              {task.reviewerId
                ? `${personName(data, task.reviewerId)} (assigned reviewer) or a company leader can accept the result.`
                : 'A company leader can accept the result.'}{' '}
              The owner cannot approve their own work.
            </p>
          </div>
        )}
        {tab === 'details' && canReview && reviewBox}
        {tab === 'details' && (
          <>
            {!task && (
              <Collapsible className="wk-tool wk-tool-top">
                <CollapsibleTrigger>
                  <span className="wk-tool-icon">
                    <LayoutTemplate size={15} />
                  </span>
                  <span className="wk-tool-text">
                    <strong>Start from a template</strong>
                    <span>Prefill a reviewed task from an authorized template.</span>
                  </span>
                  <ChevronDown size={15} className="wk-tool-chevron" />
                </CollapsibleTrigger>
                <CollapsibleContent forceMount>
                  <div className="wk-tool-body">
                    <TaskTemplates
                      embedded
                      initialProject={initialProject}
                      onCreated={() => onClose()}
                    />
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )}
            <FieldGroup as="form" onSubmit={save} id="task-edit-form">
              {!task && business.attempt && (
                <p role="alert">
                  The previous request may already have created work. Retry the same frozen details
                  before starting another task.
                </p>
              )}
              {!task && (
                <ExecutionRecovery
                  action={{
                    attempt: business.attempt,
                    busy: store.saving,
                    abandon: () => {
                      if (!submitting.current) {
                        clearAttemptScope(business.scope);
                        setError('');
                      }
                    },
                  }}
                />
              )}
              <FieldSet disabled={fieldsLocked} className="plain-fieldset">
                {lockedDefinition && (
                  <p className="field-help">
                    The title, outcome and start date are read-only for the assignee.
                  </p>
                )}
                <Field label="Task title" required>
                  <Input
                    required
                    autoFocus={!task}
                    readOnly={!!lockedDefinition}
                    value={lockedDefinition?.title ?? draft.title}
                    onChange={(e) => set('title', e.target.value)}
                    placeholder="What needs to get done?"
                    className="task-title-input"
                  />
                </Field>
                <Field
                  label="Outcome & context"
                  hint={`Describe what a successful result looks like. ${outcomeHint(lockedDefinition?.description ?? draft.description)}`}
                >
                  <Textarea
                    readOnly={!!lockedDefinition}
                    value={lockedDefinition?.description ?? draft.description}
                    onChange={(e) => set('description', e.target.value)}
                    rows={4}
                    placeholder="Give the owner the context they need…"
                  />
                </Field>
                <div className="form-section-heading">
                  <CheckCheck size={17} />
                  <h3>Add checklist</h3>
                  <span aria-live="polite">
                    {checklistCompletion
                      ? `${checklistCompletion.completed}/${draft.checklist.length} complete · ${checklistCompletion.percent}%`
                      : '0/0'}
                  </span>
                </div>
                <div className="checklist">
                  {draft.checklist.map((c, index) => (
                    <div className="checklist-item" key={c.id}>
                      <Label className={fieldsLocked ? undefined : 'checklist-toggle'}>
                        <Input
                          type="checkbox"
                          aria-label={fieldsLocked ? undefined : `Complete criterion ${index + 1}`}
                          checked={c.done}
                          onChange={(e) =>
                            set(
                              'checklist',
                              draft.checklist.map((v) =>
                                v.id === c.id ? { ...v, done: e.target.checked } : v,
                              ),
                            )
                          }
                        />
                        {fieldsLocked && <span className={c.done ? 'checked' : ''}>{c.text}</span>}
                      </Label>
                      {!fieldsLocked && (
                        <Input
                          className={`checklist-text${c.done ? ' checked' : ''}`}
                          aria-label={`Acceptance criterion ${index + 1}`}
                          placeholder="Acceptance criterion"
                          required
                          pattern={String.raw`.*\S.*`}
                          value={c.text}
                          onChange={(e) =>
                            set(
                              'checklist',
                              draft.checklist.map((item) =>
                                item.id === c.id ? { ...item, text: e.target.value } : item,
                              ),
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault();
                          }}
                        />
                      )}
                      <Button
                        type="button"
                        className="icon-button"
                        aria-label={`Remove ${c.text}`}
                        onClick={async () => {
                          if (
                            !(await confirm({
                              title: 'Remove this checklist item?',
                              description: `“${c.text}” will be removed when you save the task.`,
                              confirmLabel: 'Remove checklist item',
                            }))
                          )
                            return;
                          set(
                            'checklist',
                            draft.checklist.filter((v) => v.id !== c.id),
                          );
                        }}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </div>
                  ))}
                </div>
                <div className="inline-input">
                  <Input
                    ref={checkInput}
                    aria-label="New checklist item"
                    aria-describedby={pendingHelp ? 'pending-checklist-help' : undefined}
                    aria-invalid={!!pendingHelp}
                    placeholder="Add a checklist item"
                    value={checkText}
                    onChange={(e) => {
                      setShowPendingError(false);
                      setCheckText(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        addChecklistItem();
                      }
                    }}
                  />
                  <Button
                    variant="secondary"
                    size="workspace"
                    type="button"
                    className="button button-secondary"
                    disabled={!canAdd}
                    onClick={addChecklistItem}
                  >
                    <Plus size={15} />
                    Add
                  </Button>
                </div>
                {pendingHelp && (
                  <span id="pending-checklist-help" role="alert">
                    {pendingHelp}
                  </span>
                )}
                <div className="form-grid">
                  <Field
                    label="Accountable owner"
                    required
                    hint={
                      ownerFilter && !ownerOptions.length
                        ? 'No eligible owners in this department.'
                        : undefined
                    }
                  >
                    <WorkspaceSelect
                      required
                      searchPlaceholder="Search people"
                      disabled={!structural}
                      value={draft.ownerId}
                      onValueChange={changeOwner}
                    >
                      <SelectOption value="">Choose a person</SelectOption>
                      {ownerOptions.map((p) => (
                        <SelectOption key={p.id} value={p.id}>
                          {p.name}
                        </SelectOption>
                      ))}
                    </WorkspaceSelect>
                  </Field>
                  <Field label="Status">
                    <WorkspaceSelect
                      value={draft.status}
                      onValueChange={(selectedValue) =>
                        set('status', selectedValue as Draft['status'])
                      }
                    >
                      {(task
                        ? statuses
                        : statuses.filter((s) => s === 'todo' || s === 'backlog')
                      ).map((s) => (
                        <SelectOption
                          key={s}
                          value={s}
                          disabled={s === 'done' && draft.requiresApproval}
                        >
                          {statusLabel[s]}
                        </SelectOption>
                      ))}
                    </WorkspaceSelect>
                  </Field>
                  <Field label="Department">
                    <WorkspaceSelect
                      searchPlaceholder="Search departments"
                      disabled={!structural}
                      value={draft.departmentId}
                      onValueChange={changeDepartment}
                    >
                      <SelectOption value="">All departments</SelectOption>
                      {departments.map((d) => (
                        <SelectOption key={d.id} value={d.id}>
                          {d.name}
                        </SelectOption>
                      ))}
                    </WorkspaceSelect>
                  </Field>
                  <Field label="Project">
                    <WorkspaceSelect
                      disabled={!structural}
                      value={draft.projectId}
                      onValueChange={(selectedValue) => set('projectId', selectedValue)}
                    >
                      <SelectOption value="">No project</SelectOption>
                      {data.projects.map((p) => (
                        <SelectOption key={p.id} value={p.id}>
                          {p.name}
                        </SelectOption>
                      ))}
                    </WorkspaceSelect>
                  </Field>
                  <Field label="Priority">
                    <WorkspaceSelect
                      value={draft.priority}
                      onValueChange={(selectedValue) =>
                        set('priority', selectedValue as Draft['priority'])
                      }
                    >
                      {priorities.map((p) => (
                        <SelectOption key={p} value={p}>
                          {p[0].toUpperCase() + p.slice(1)}
                        </SelectOption>
                      ))}
                    </WorkspaceSelect>
                  </Field>
                  {task && !checklistCompletion && (
                    <Field label="Progress estimate" required>
                      <div className="input-suffix">
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          required
                          value={draft.progress}
                          onChange={(e) => set('progress', Number(e.target.value))}
                        />
                        <span>%</span>
                      </div>
                    </Field>
                  )}
                  <Field label="Start date">
                    <Input
                      type="date"
                      readOnly={!!lockedDefinition}
                      value={lockedDefinition?.startDate ?? draft.startDate}
                      onChange={(e) => set('startDate', e.target.value)}
                    />
                  </Field>
                  <Field label="Deadline" required>
                    <Input
                      required
                      type="date"
                      min={(lockedDefinition?.startDate ?? draft.startDate) || undefined}
                      value={draft.dueDate}
                      onChange={(e) => set('dueDate', e.target.value)}
                    />
                  </Field>
                </div>
                <div className="form-grid">
                  <Field label="Deadline type">
                    <WorkspaceSelect
                      value={draft.deadlineMode ?? 'all_day'}
                      onValueChange={(selectedValue) => {
                        set('deadlineMode', selectedValue as 'all_day' | 'timed');
                        set('dueTimezone', selectedValue === 'timed' ? data.company.timezone : '');
                        set('dueAt', '');
                        setFoldChoice('');
                      }}
                    >
                      <SelectOption value="all_day">All day</SelectOption>
                      <SelectOption value="timed">At a specific time</SelectOption>
                    </WorkspaceSelect>
                  </Field>
                  {draft.deadlineMode === 'timed' && (
                    <>
                      <Field label="Commitment time" required>
                        <Input
                          type="time"
                          required
                          value={wallTime}
                          onChange={(e) => {
                            setWallTime(e.target.value);
                            setFoldChoice('');
                            setDirty(true);
                          }}
                        />
                      </Field>
                      <Field label="Commitment timezone" required>
                        <CommitmentTimezoneSelect
                          value={draft.dueTimezone ?? ''}
                          workspaceTimezone={data.company.timezone}
                          onChange={(timezone) => {
                            set('dueTimezone', timezone);
                            setFoldChoice('');
                          }}
                        />
                      </Field>
                      {candidates.length > 1 && (
                        <Field label="Repeated time — choose offset" required>
                          <WorkspaceSelect
                            required
                            value={foldChoice}
                            onValueChange={(selectedValue) => setFoldChoice(selectedValue)}
                          >
                            <SelectOption value="">Select occurrence</SelectOption>
                            {candidates.map((value) => (
                              <SelectOption key={value} value={value}>
                                {value} (UTC instant)
                              </SelectOption>
                            ))}
                          </WorkspaceSelect>
                        </Field>
                      )}
                    </>
                  )}
                </div>
                {task?.originalDueDate && (
                  <div className="detail-note">
                    <CalendarDays size={14} />
                    Original commitment:{' '}
                    <strong>
                      {task.originalDeadlineMode === 'timed'
                        ? `${task.originalDueAt} (${task.originalDueTimezone})`
                        : dateLabel(task.originalDueDate)}
                    </strong>
                    {task.dueDate !== task.originalDueDate && (
                      <span>· Current deadline changed</span>
                    )}
                  </div>
                )}
                {task &&
                  deadlineChanged(
                    {
                      dueDate: draft.dueDate,
                      deadlineMode: draft.deadlineMode,
                      dueTimezone: draft.dueTimezone,
                      dueAt:
                        draft.deadlineMode === 'timed'
                          ? candidates.length === 1
                            ? candidates[0]
                            : foldChoice
                          : '',
                    },
                    task,
                  ) && (
                    <Field
                      label="Why is the deadline changing?"
                      hint="The original commitment stays in the audit history."
                      required
                    >
                      <Textarea
                        required
                        value={draft.deadlineChangeReason}
                        onChange={(e) => set('deadlineChangeReason', e.target.value)}
                        placeholder="Explain the change in circumstances…"
                        rows={2}
                      />
                    </Field>
                  )}
                {draft.status === 'blocked' && (
                  <Field label="What is blocking this task?" required>
                    <Textarea
                      required
                      rows={2}
                      value={draft.blockerReason}
                      onChange={(e) => set('blockerReason', e.target.value)}
                      placeholder="Name the blocker and the help needed…"
                    />
                  </Field>
                )}
                <div className="form-section-heading">
                  <ShieldCheck size={17} />
                  <h3>Review & delivery</h3>
                </div>
                <div className="form-grid">
                  <Field label="Reviewer" required={reviewerRequired}>
                    <WorkspaceSelect
                      aria-required={reviewerRequired}
                      disabled={!structural || (!!task && task.ownerId === data.me.id)}
                      value={draft.reviewerId}
                      onValueChange={(selectedValue) => {
                        set('reviewerId', selectedValue);
                        if (task) set('requiresApproval', !!selectedValue);
                      }}
                    >
                      <SelectOption value="">No reviewer</SelectOption>
                      {assignedReviewer && !reviewers.some((p) => p.id === assignedReviewer.id) && (
                        <SelectOption value={assignedReviewer.id}>
                          {assignedReviewer.name}
                        </SelectOption>
                      )}
                      {reviewers
                        .filter((p) => p.id !== draft.ownerId)
                        .map((p) => (
                          <SelectOption key={p.id} value={p.id}>
                            {p.name}
                          </SelectOption>
                        ))}
                    </WorkspaceSelect>
                  </Field>
                  <Field label="Estimated effort" hint="Leave blank to save 0 hours.">
                    <div className="input-suffix">
                      <Input
                        inputMode="decimal"
                        value={draft.estimatedHours}
                        onChange={(e) => set('estimatedHours', e.target.value)}
                      />
                      <span>hours</span>
                    </div>
                  </Field>
                </div>
                <Label className="check-field">
                  <Input
                    type="checkbox"
                    disabled={!structural || !!task?.requiresApproval}
                    checked={draft.requiresApproval}
                    onChange={(e) => set('requiresApproval', e.target.checked)}
                  />
                  <span>Require independent approval before completion</span>
                </Label>
                {draft.requiresApproval && (
                  <p className="field-help">
                    Submit work as “In review”. An assigned reviewer or company leader can accept
                    the result. The owner cannot approve their own work.
                  </p>
                )}
                <Collapsible className="advanced-fields">
                  <CollapsibleTrigger>
                    Dependencies, collaborators & recurring work
                  </CollapsibleTrigger>
                  <CollapsibleContent forceMount>
                    <Field
                      label="Depends on"
                      hint="Dependencies must be complete before acceptance."
                    >
                      <WorkspaceSelect
                        multiple
                        disabled={!structural}
                        value={draft.dependencies}
                        onValueChange={(selectedValues) => set('dependencies', selectedValues)}
                      >
                        {data.tasks
                          .filter((t) => t.id !== task?.id)
                          .map((t) => (
                            <SelectOption key={t.id} value={t.id}>
                              {t.code} · {t.title}
                            </SelectOption>
                          ))}
                      </WorkspaceSelect>
                    </Field>
                    <Field label="Parent task">
                      <WorkspaceSelect
                        disabled={!structural}
                        value={draft.parentId}
                        onValueChange={(selectedValue) => set('parentId', selectedValue)}
                      >
                        <SelectOption value="">No parent task</SelectOption>
                        {data.tasks
                          .filter((t) => t.id !== task?.id)
                          .map((t) => (
                            <SelectOption key={t.id} value={t.id}>
                              {t.code} · {t.title}
                            </SelectOption>
                          ))}
                      </WorkspaceSelect>
                    </Field>
                    <Field label="Collaborators">
                      <WorkspaceSelect
                        multiple

                        value={draft.collaborators}
                        onValueChange={(selectedValues) => set('collaborators', selectedValues)}
                      >
                        {data.people
                          .filter((p) => p.active)
                          .map((p) => (
                            <SelectOption key={p.id} value={p.id}>
                              {p.name}
                            </SelectOption>
                          ))}
                      </WorkspaceSelect>
                    </Field>
                    <div className="form-grid">
                      <Field
                        label="Repeat"
                        hint={
                          draft.deadlineMode === 'timed'
                            ? 'A repeating task needs an all-day deadline. Take the time away first.'
                            : undefined
                        }
                      >
                        <WorkspaceSelect
                          disabled={
                            !structural ||
                            (draft.deadlineMode === 'timed' && draft.recurrence === 'none')
                          }
                          value={draft.recurrence}
                          onValueChange={(selectedValue) =>
                            set('recurrence', selectedValue as Draft['recurrence'])
                          }
                        >
                          <SelectOption value="none">Does not repeat</SelectOption>
                          <SelectOption value="daily">Daily</SelectOption>
                          <SelectOption value="weekly">Weekly</SelectOption>
                          <SelectOption value="monthly">Monthly</SelectOption>
                        </WorkspaceSelect>
                      </Field>
                      <Field label="Tags" hint="Separate tags with commas.">
                        <Input
                          value={tagText}
                          onChange={(e) => {
                            setTagText(e.target.value);
                            setDirty(true);
                          }}
                          placeholder="launch, operations"
                        />
                      </Field>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </FieldSet>
              {canSave && (
                <div className="form-actions task-save">
                  <span>
                    {task ? `Editing version ${version}` : 'Every task has a clear owner.'}
                  </span>
                  <SaveButton saving={store.saving}>
                    {task
                      ? 'Save changes'
                      : business.attempt
                        ? 'Retry same submission'
                        : 'Create task'}
                  </SaveButton>
                </div>
              )}
            </FieldGroup>
            {task && (
              <section className="wk-tools" aria-label="Planning tools">
                <div className="wk-tools-title">
                  <ListChecks size={16} />
                  <h3>Planning tools</h3>
                </div>
                <Collapsible
                  className="wk-tool"
                  open={tool === 'schedule' || !!pendingTools.schedule}
                  onOpenChange={(expanded) => toggleTool('schedule', expanded)}
                >
                  <CollapsibleTrigger>
                    <span className="wk-tool-icon">
                      <CalendarClock size={15} />
                    </span>
                    <span className="wk-tool-text">
                      <strong>Reviewed schedule</strong>
                      <span>Propose new dates with a reason, preview, then confirm.</span>
                    </span>
                    {pendingChip('schedule')}
                    <ChevronDown size={15} className="wk-tool-chevron" />
                  </CollapsibleTrigger>
                  <CollapsibleContent forceMount>
                    <div className="wk-tool-body">
                      <ScheduleReview
                        embedded
                        tasks={[task]}
                        onDone={() => toggleTool('schedule', false)}
                        onPendingChange={reportPending.schedule}
                      />
                    </div>
                  </CollapsibleContent>
                </Collapsible>
                <Collapsible
                  className="wk-tool"
                  open={tool === 'impact'}
                  onOpenChange={(expanded) => toggleTool('impact', expanded)}
                >
                  <CollapsibleTrigger>
                    <span className="wk-tool-icon">
                      <GitBranch size={15} />
                    </span>
                    <span className="wk-tool-text">
                      <strong>Dependency impact</strong>
                      <span>Linked work and how its commitments have moved.</span>
                    </span>
                    <ChevronDown size={15} className="wk-tool-chevron" />
                  </CollapsibleTrigger>
                  <CollapsibleContent forceMount>
                    <div className="wk-tool-body">
                      <TaskImpact embedded taskId={task.id} />
                    </div>
                  </CollapsibleContent>
                </Collapsible>
                <Collapsible
                  className="wk-tool"
                  open={tool === 'checklist' || !!pendingTools.checklist}
                  onOpenChange={(expanded) => toggleTool('checklist', expanded)}
                >
                  <CollapsibleTrigger>
                    <span className="wk-tool-icon">
                      <LayoutTemplate size={15} />
                    </span>
                    <span className="wk-tool-text">
                      <strong>Reusable checklist</strong>
                      <span>Append a saved set of acceptance checks.</span>
                    </span>
                    {pendingChip('checklist')}
                    <ChevronDown size={15} className="wk-tool-chevron" />
                  </CollapsibleTrigger>
                  <CollapsibleContent forceMount>
                    <div className="wk-tool-body">
                      <TaskTemplates
                        embedded
                        task={task}
                        onPendingChange={reportPending.checklist}
                      />
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </section>
            )}
          </>
        )}
        {tab === 'activity' && task && (
          <>
            <h3 className="subsection-title">Conversation</h3>
            <div className="comments">
              {task.comments.length === 0 && (
                <p className="muted small">No comments yet. Share an update or ask a question.</p>
              )}
              {task.comments.map((c) => (
                <article className="comment" key={c.id}>
                  <Avatar person={data.people.find((p) => p.id === c.userId)} />
                  <div>
                    <div className="comment-byline">
                      <strong>{personName(data, c.userId)}</strong>
                      <time>{relativeTime(c.createdAt)}</time>
                    </div>
                    <p>{c.body}</p>
                  </div>
                </article>
              ))}
            </div>
            {canComment && (
              <FieldGroup as="form" onSubmit={postComment} className="comment-form">
                <Textarea
                  aria-label="Write a comment"
                  required
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Share progress, context, or a question…"
                />
                <Button
                  variant="default"
                  size="workspace"
                  type="submit"
                  className="button button-primary"
                  disabled={store.saving || !comment.trim()}
                >
                  <Send size={14} />
                  Post comment
                </Button>
              </FieldGroup>
            )}
            {canNudge && task.ownerId !== data.me.id && (
              <FieldGroup
                as="form"
                className="nudge-box"
                onSubmit={(e) => {
                  e.preventDefault();
                  perform(async () => {
                    await store.mutate(`/tasks/${task.id}/nudge`, {
                      message: nudge || 'Please share a progress update on this task.',
                    });
                    setNudge('');
                  });
                }}
              >
                <h3>Ask for an update</h3>
                <p>Send an in-app notification to {personName(data, task.ownerId)}.</p>
                <div className="inline-input">
                  <Input
                    aria-label="Nudge message"
                    value={nudge}
                    onChange={(e) => setNudge(e.target.value)}
                    placeholder="A quick update would help…"
                  />
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    disabled={store.saving}
                    type="submit"
                  >
                    Nudge
                    <ArrowRight size={14} />
                  </Button>
                </div>
              </FieldGroup>
            )}
            <div className="form-section-heading">
              <History size={16} />
              <h3>Audit trail</h3>
            </div>
            <div className="activity-list">
              {activity.length === 0 && (
                <p className="muted small">Changes to this task will appear here.</p>
              )}
              {activity.map((a) => {
                const entry = describeActivity(a.action, a.detail);
                return (
                  <div className="activity-row" key={a.id}>
                    <span className="activity-dot" />
                    <div>
                      <p>
                        <strong>{personName(data, a.userId)}</strong> {entry.label}
                      </p>
                      {entry.detail && <span>{entry.detail}</span>}
                      <time dateTime={a.createdAt}>
                        {new Date(a.createdAt).toLocaleString('en-GB', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                          second: '2-digit',
                          hour12: true,
                          timeZone: data.company.timezone,
                        })}
                      </time>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
        {tab === 'evidence' && task && (
          <>
            <div className="section-header">
              <div>
                <h3>Files & evidence</h3>
                <p>
                  {task.status === 'done'
                    ? 'This task is finished. Reopen it to add a file.'
                    : 'Supporting documents for a confident review.'}
                </p>
              </div>
              {canEvidence && task.status !== 'done' && (
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  disabled={store.saving}
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={14} />
                  Upload
                </Button>
              )}
            </div>
            <Input
              ref={fileRef}
              type="file"
              hidden
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) perform(() => store.upload(task.id, file));
                e.target.value = '';
              }}
            />
            <div className="attachments">
              {task.attachments.length === 0 ? (
                <div className="file-empty">
                  <Paperclip size={24} />
                  <p>No files attached</p>
                  <span>PDF, PNG, JPEG, WebP, TXT or CSV · up to 10 MB.</span>
                </div>
              ) : (
                task.attachments.map((a) => (
                  <div className="attachment" key={a.id}>
                    <FileText size={22} />
                    <div>
                      <strong>{a.fileName}</strong>
                      <span>
                        {(a.size / 1024).toFixed(1)} KB · {dateLabel(a.createdAt)}
                      </span>
                    </div>
                    <Button
                      className="icon-button"
                      aria-label={`Download ${a.fileName}`}
                      onClick={() => perform(() => store.downloadAttachment(a))}
                    >
                      <ArrowDownToLine size={17} />
                    </Button>
                  </div>
                ))
              )}
            </div>
            <div className="form-section-heading">
              <Clock3 size={17} />
              <h3>Time recorded</h3>
              <span>
                {task.actualHours}h / {task.estimatedHours}h estimated
              </span>
            </div>
            <p className="field-help">
              Self-reported time helps plan future work. It is not an employee performance rating.
            </p>
            {canLogTime && (
              <FieldGroup as="form" onSubmit={logTime} className="time-form">
                <div className="form-grid">
                  <Field label="Hours">
                    <Input
                      type="number"
                      required
                      min="0.25"
                      max="24"
                      step="0.25"
                      value={hours}
                      onChange={(e) => setHours(e.target.value)}
                    />
                  </Field>
                  <Field label="Date">
                    <Input
                      type="date"
                      required
                      value={timeDate}
                      onChange={(e) => setTimeDate(e.target.value)}
                    />
                  </Field>
                </div>
                <Field label="Work completed">
                  <Input
                    required
                    value={timeNote}
                    onChange={(e) => setTimeNote(e.target.value)}
                    placeholder="What did you work on?"
                  />
                </Field>
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  type="submit"
                  disabled={store.saving}
                >
                  <Plus size={14} />
                  Log time
                </Button>
              </FieldGroup>
            )}
            <div className="time-entries">
              {task.timeEntries.map((t) => (
                <div className="time-entry" key={t.id}>
                  <Avatar person={data.people.find((p) => p.id === t.userId)} size="xs" />
                  <div>
                    <strong>{t.note || 'Work logged'}</strong>
                    <span>
                      {personName(data, t.userId)} · {dateLabel(t.date)}
                    </span>
                  </div>
                  <b>{t.hours}h</b>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {store.saving && (
        <div className="sheet-saving" role="status">
          <LoaderCircle size={14} className="spin" />
          Saving your changes…
        </div>
      )}
    </>
  );
}
