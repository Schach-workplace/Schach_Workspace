import { useQuery } from '@tanstack/react-query';
import type { HistoricalSnapshot } from '../../../shared/reports/types';
import { csvCell } from '../components/UI';
import type { TaskStatus, WorkspaceStore } from '../types';
import { ApiError, request } from './api';
import type { PlanningView } from './planning';

export type TaskQuestionMode =
  'pending' | 'overdue' | 'deadlines' | 'today' | 'next_week' | 'review' | 'my_reviews';
export type ReportQuestionSelection =
  | TaskQuestionMode
  | 'task_detail'
  | 'project_status'
  | 'work_summary'
  | 'period_report'
  | 'historical';
type DimensionFilters = { departmentId?: string; ownerId?: string; projectId?: string };
type ReportDates = { from: string; to: string };

export type ReportQuestion =
  | { intent: 'task_list'; filters: DimensionFilters & { mode: TaskQuestionMode; cursor?: string } }
  | { intent: 'task_detail'; filters: { taskId: string } | { taskRef: string } }
  | { intent: 'project_status'; filters: { projectId: string } }
  | { intent: 'work_summary'; filters: DimensionFilters & Partial<ReportDates> }
  | { intent: 'period_report'; filters: (DimensionFilters & ReportDates) | { snapshotId: string } };

export type ReportQuestionCapabilities = {
  enabled: boolean;
  wordingRouting?: boolean;
  projectChat?: boolean;
  workspaceChat?: boolean;
  intents: {
    intent: ReportQuestion['intent'];
    modes?: TaskQuestionMode[];
    filters?: (keyof DimensionFilters)[];
  }[];
};

type RecordedPerson = { id?: string; name?: string; state: 'active' | 'inactive' | 'unknown' };
export type ReportQuestionTask = {
  id: string;
  title: string;
  code: string;
  status: TaskStatus;
  priority: string;
  owner: RecordedPerson;
  reviewer?: RecordedPerson;
  due: { mode: string; date: string; at?: string; timezone?: string } | null;
  dueState: 'valid' | 'undated' | 'invalid';
  advice?: { reason: 'overdue' | 'due_today' | 'review_requested'; advisory: true };
};

export type ReportQuestionResult = {
  intent: ReportQuestion['intent'];
  basis: string;
  asOf: string;
  timezone: string;
  metricVersion: number;
  metrics: { total: number };
  tasks: ReportQuestionTask[];
  sources: { kind: 'task' | 'historical_report'; id: string; apiPath: string }[];
  coverage: {
    scope: string;
    unknownOwners: number;
    inactiveOwners: number;
    undatedTasks: number;
    invalidDeadlines: number;
  };
  pagination: { hasMore: boolean; nextCursor: string | null };
  window?: { from?: string; to?: string; unusableDeadlines?: number };
  choices?: { id: string; code: string; title: string }[];
  detail?: {
    blockerReason?: string;
    deadlineChangeReason?: string;
    dependencies: {
      id: string;
      code: string;
      title: string;
      status: TaskStatus;
      owner: RecordedPerson;
      unresolved: boolean;
    }[];
    dependenciesTruncated?: boolean;
  };
  project?: {
    id: string;
    name: string;
    status: string;
    due?: string;
    counts: Partial<Record<TaskStatus, number>>;
  };
  workload?: PlanningView;
  period?: {
    cohort: number;
    done: number;
    accepted: number;
    overdue: number;
    pending: number;
    blocked: number;
    ontime: number;
    originals: number;
  };
  historical?: HistoricalSnapshot['summary'];
};

export const questionOptions: { value: ReportQuestionSelection; label: string }[] = [
  { value: 'pending', label: 'Pending tasks' },
  { value: 'overdue', label: 'Overdue tasks' },
  { value: 'deadlines', label: 'All task deadlines' },
  { value: 'today', label: 'My next actions today' },
  { value: 'next_week', label: 'Commitments next week' },
  { value: 'review', label: 'Pending task reviews' },
  { value: 'my_reviews', label: 'Reviews assigned to me' },
  { value: 'task_detail', label: 'Task ownership and blockers' },
  { value: 'project_status', label: 'Project status' },
  { value: 'work_summary', label: 'Workload summary' },
  { value: 'period_report', label: 'Current management report' },
  { value: 'historical', label: 'Historical report by snapshot' },
];

export function questionIntent(selection: ReportQuestionSelection): ReportQuestion['intent'] {
  if (selection === 'historical') return 'period_report';
  if (
    selection === 'task_detail' ||
    selection === 'project_status' ||
    selection === 'work_summary' ||
    selection === 'period_report'
  )
    return selection;
  return 'task_list';
}

export function supportedQuestionOptions(capabilities: ReportQuestionCapabilities) {
  return questionOptions.filter(({ value }) => {
    const intent = questionIntent(value);
    const type = capabilities.intents.find((entry) => entry.intent === intent);
    return !!type && (intent !== 'task_list' || !!type.modes?.includes(value as TaskQuestionMode));
  });
}

const phrases: Record<string, ReportQuestionSelection> = {
  'what is pending': 'pending',
  'which tasks are pending': 'pending',
  'show me pending tasks': 'pending',
  'which tasks are overdue': 'overdue',
  'show me overdue tasks': 'overdue',
  'what should i do today': 'today',
  'what is pending today': 'today',
  'which tasks are due next week': 'next_week',
  'what commitments are due next week': 'next_week',
  'which approvals are pending': 'review',
  'which reviews are pending': 'review',
  'which reviews are waiting for me': 'my_reviews',
  'who is overloaded': 'work_summary',
  "generate this week's management report": 'period_report',
  'generate this week’s management report': 'period_report',
};

export function interpretReportQuestion(raw: string) {
  const text = raw
    .trim()
    .replace(/[?!.]+$/, '')
    .replace(/\s+/g, ' ');
  const lookup = (value: string) =>
    Object.hasOwn(phrases, value)
      ? phrases[value]
      : questionOptions.find((x) => x.label.toLowerCase() === value)?.value;
  const exact = lookup(text.toLowerCase());
  if (exact) return { selection: exact };
  const task =
    /^(?:who owns|who is responsible for|what is blocking) (?:task )?(.+)$/i.exec(text) ??
    /^why is (?:task )?(.+) delayed$/i.exec(text);
  if (task) return { selection: 'task_detail' as const, reference: task[1] };
  const project = /^(?:what is the status of|show me the status of) (?:project )?(.+)$/i.exec(text);
  if (project) return { selection: 'project_status' as const, reference: project[1] };
  const scoped = /^(.+?) (?:in|for) (.+)$/i.exec(text);
  if (scoped) {
    const selection = lookup(scoped[1].toLowerCase());
    if (
      selection &&
      (questionIntent(selection) === 'task_list' ||
        selection === 'work_summary' ||
        selection === 'period_report')
    ) {
      return { selection, department: scoped[2] };
    }
  }
  return null;
}

export function reportQuestionScope(store: WorkspaceStore) {
  return JSON.stringify([
    store.companyId,
    store.session?.user.id,
    store.data?.readBasis,
    store.data?.me.role,
    store.data?.me.departmentId,
    store.data?.me.memberAccessEpoch,
    store.data?.me.membershipVersion,
  ]);
}

function reportQuestionsPath(companyId: string) {
  return `/companies/${encodeURIComponent(companyId)}/reports/questions`;
}

export function useReportQuestionCapabilities(store: WorkspaceStore) {
  const query = useQuery({
    queryKey: ['workspace', reportQuestionScope(store), 'report-question-capabilities'],
    enabled:
      store.mode === 'api' && !store.authorizing && !!store.companyId && !!store.session?.user.id,
    retry: false,
    queryFn: ({ signal }) =>
      request<ReportQuestionCapabilities>(`${reportQuestionsPath(store.companyId)}/capabilities`, {
        signal,
      }),
  });
  return store.mode === 'api' && !store.authorizing && !!store.session?.user.id && !query.isError
    ? query.data
    : undefined;
}

export function runReportQuestion(
  companyId: string,
  question: ReportQuestion,
  signal: AbortSignal,
) {
  return request<ReportQuestionResult>(reportQuestionsPath(companyId), {
    method: 'POST',
    body: question,
    signal,
  });
}

export function routeReportQuestion(companyId: string, question: string, signal: AbortSignal) {
  return request<{ selection?: TaskQuestionMode }>(`${reportQuestionsPath(companyId)}/route`, {
    method: 'POST',
    body: { question },
    signal,
  });
}

export function reportQuestionError(error: unknown) {
  if (error instanceof ApiError) {
    if ([401, 403, 404].includes(error.status))
      return 'This task, report, or filter is unavailable in your workspace.';
    if (error.status === 409) return 'This report changed. Run it again from the first page.';
  }
  return error instanceof Error ? error.message : 'Could not load this report. Try again.';
}

export function reportQuestionCSV(rows: ReportQuestionTask[]) {
  return [
    [
      'Code',
      'Task',
      'Status',
      'Owner',
      'Reviewer',
      'Due date',
      'Due time',
      'Commitment timezone',
      'Deadline coverage',
    ],
    ...rows.map((row) => [
      row.code,
      row.title,
      row.status,
      row.owner.name ?? 'Unknown',
      row.reviewer?.name ?? '',
      row.due?.date ?? '',
      row.due?.at ?? '',
      row.due?.timezone ?? '',
      row.dueState,
    ]),
  ]
    .map((row) =>
      row
        .map((value) => csvCell(/^[\s\uFEFF]*[=+@-]|^[\r\n\t]/.test(value) ? "'" + value : value))
        .join(','),
    )
    .join('\r\n');
}
