import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import type { ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { Avatar as AvatarRoot, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Progress } from '@/components/ui/progress';
import * as Dialog from '@/components/ui/dialog';
import { useDialogBack } from './DialogHistory';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Circle,
  Clock3,
  Flag,
  LoaderCircle,
  X,
} from 'lucide-react';
import type { Person, Priority, Task, TaskStatus, WorkspaceData } from '../types';

export const statuses: TaskStatus[] = [
  'backlog',
  'todo',
  'in_progress',
  'blocked',
  'in_review',
  'done',
  'cancelled',
];
export const statusLabel: Record<TaskStatus, string> = {
  backlog: 'Backlog',
  todo: 'To do',
  in_progress: 'In progress',
  blocked: 'Blocked',
  in_review: 'In review',
  done: 'Done',
  cancelled: 'Cancelled',
};
export const priorities: Priority[] = ['critical', 'high', 'medium', 'low'];
export const cx = (...values: (string | false | null | undefined)[]) =>
  values.filter(Boolean).join(' ');
export const isOpen = (t: Pick<Task, 'status'>) => !['done', 'cancelled'].includes(t.status);
export function today(timezone = 'UTC') {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
export function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function dateLabel(date: string, options?: Intl.DateTimeFormatOptions) {
  if (!date) return 'No date';
  return new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    ...(options || { day: 'numeric', month: 'short' }),
  });
}
export function relativeTime(value: string) {
  const hours = Math.max(0, (Date.now() - new Date(value).getTime()) / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(hours * 60))}m ago`;
  if (hours < 24) return `${Math.floor(hours)}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
export function initials(name = '') {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((v) => v[0])
    .join('')
    .toUpperCase();
}
export function isOverdue(
  task: Pick<Task, 'status' | 'deadlineMode' | 'dueAt' | 'dueDate'>,
  date: string,
) {
  return (
    isOpen(task) &&
    (task.deadlineMode === 'timed'
      ? !!task.dueAt && Date.now() > Date.parse(task.dueAt)
      : !!task.dueDate && task.dueDate < date)
  );
}
export function canManage(data: WorkspaceData) {
  return ['founder', 'ceo', 'admin', 'head', 'manager'].includes(data.me.role);
}
export function canAdmin(data: WorkspaceData) {
  return ['founder', 'ceo', 'admin'].includes(data.me.role);
}
export function ownsScope(data: WorkspaceData, personId: string) {
  if (personId === data.me.id || canAdmin(data)) return true;
  const person = data.people.find((p) => p.id === personId);
  if (!person?.active) return false;
  if (data.me.role === 'head')
    return !!data.me.departmentId && person.departmentId === data.me.departmentId;
  if (data.me.role === 'manager') {
    let current: Person | undefined = person;
    const seen = new Set<string>();
    while (current?.managerId && !seen.has(current.id)) {
      seen.add(current.id);
      if (current.managerId === data.me.id) return true;
      current = data.people.find((p) => p.id === current!.managerId);
    }
  }
  return false;
}
export function canStructureTask(data: WorkspaceData, task: Task) {
  return (
    canAdmin(data) ||
    (data.me.role === 'head' &&
      !!data.me.departmentId &&
      data.me.departmentId === task.departmentId) ||
    (data.me.role === 'manager' && ownsScope(data, task.ownerId))
  );
}
export function canEditTask(data: WorkspaceData, task?: Task | null) {
  if (data.me.role === 'viewer') return false;
  return (
    !task ||
    canStructureTask(data, task) ||
    task.ownerId === data.me.id ||
    task.createdBy === data.me.id
  );
}
export function personName(data: WorkspaceData, id: string) {
  return data.people.find((p) => p.id === id)?.name || 'Unassigned';
}
export function projectName(data: WorkspaceData, id: string) {
  return data.projects.find((p) => p.id === id)?.name || 'No project';
}
export function departmentName(data: WorkspaceData, id: string) {
  return data.departments.find((p) => p.id === id)?.name || 'No department';
}
export function percent(done: number, total: number) {
  return total ? Math.round((done / total) * 100) : 0;
}
export function goalPercent(baseline: number, current: number, target: number) {
  return target === baseline
    ? 0
    : Math.min(100, Math.max(0, Math.round(((current - baseline) / (target - baseline)) * 100)));
}
export function Avatar({
  person,
  name,
  size = 'sm',
}: {
  person?: Person;
  name?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}) {
  const n = person?.name || name || 'Unassigned';
  const colors = ['apricot', 'sage', 'blue', 'purple', 'sand'];
  const index = [...n].reduce((sum, c) => sum + c.charCodeAt(0), 0) % colors.length;
  return (
    <AvatarRoot className={`avatar avatar-${size} ${colors[index]}`} title={n} aria-label={n}>
      <AvatarFallback className="workspace-avatar-fallback">{initials(n)}</AvatarFallback>
    </AvatarRoot>
  );
}
export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <Badge className={`status-badge status-${status}`}>
      {status === 'done' ? (
        <Check size={11} />
      ) : status === 'in_progress' || status === 'in_review' ? (
        <Clock3 size={11} />
      ) : (
        <Circle size={9} fill="currentColor" />
      )}
      {statusLabel[status]}
    </Badge>
  );
}
export function PriorityBadge({
  priority,
  compact = false,
}: {
  priority: Priority;
  compact?: boolean;
}) {
  const Icon = priority === 'low' ? ArrowDown : priority === 'medium' ? Flag : ArrowUp;
  return (
    <Badge
      variant="ghost"
      className={`priority priority-${priority}`}
      title={`${priority} priority`}
    >
      <Icon size={13} />
      {!compact && <span>{priority}</span>}
    </Badge>
  );
}
export function ProgressBar({
  value,
  color = 'orange',
  label,
}: {
  value: number;
  color?: string;
  label?: string;
}) {
  return (
    <Progress
      className="progress-track"
      value={Math.round(Math.min(100, Math.max(0, value)))}
      indicatorClassName={`progress-fill fill-${color}`}
      aria-label={label || 'Progress'}
    />
  );
}
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Empty className="empty-state">
      <EmptyHeader>
        <EmptyMedia className="empty-icon">{icon || <Check size={24} />}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action}
    </Empty>
  );
}
export function SectionHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="section-header">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
export function Field({
  label,
  children,
  hint,
  required = false,
  className = '',
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <Label className={`field ${className}`}>
      <span className="field-label">
        {label}
        {required && (
          <span
            aria-hidden="true"
            data-slot="required-indicator"
            className="ms-1 text-destructive before:content-['*']"
          />
        )}
      </span>
      {children}
      {hint && <small>{hint}</small>}
    </Label>
  );
}
export function Modal({
  open,
  modal = true,
  layer = 100,
  onClose,
  onEscapeKeyDown,
  title,
  description,
  headerLeading,
  headerTrailing,
  children,
  wide = false,
  showClose = true,
  className = '',
}: {
  open: boolean;
  modal?: boolean;
  layer?: number;
  onClose: () => void;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  title: string;
  description?: string;
  headerLeading?: ReactNode;
  headerTrailing?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  showClose?: boolean;
  className?: string;
}) {
  useDialogBack(open, onClose);
  return (
    <Dialog.Dialog modal={modal} open={open} onOpenChange={(v) => !v && onClose()}>
      <Dialog.DialogPortal>
        <Dialog.DialogOverlay className="dialog-overlay" style={{ zIndex: layer }} />
        <Dialog.DialogSurface
          style={{ zIndex: layer + 1 }}
          onEscapeKeyDown={onEscapeKeyDown}
          onInteractOutside={(event) => {
            if (!modal) event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            if (!modal) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            if (!modal) event.preventDefault();
          }}
          className={cx('dialog-content', wide && 'dialog-wide', className)}
        >
          <div className="dialog-header">
            {headerLeading}
            <div>
              <Dialog.DialogTitle>{title}</Dialog.DialogTitle>
              <Dialog.DialogDescription>
                {description || 'Complete the details below.'}
              </Dialog.DialogDescription>
            </div>
            {headerTrailing}
            {showClose && (
              <Dialog.DialogClose className="icon-button" aria-label="Close dialog">
                <X size={19} />
              </Dialog.DialogClose>
            )}
          </div>
          {children}
        </Dialog.DialogSurface>
      </Dialog.DialogPortal>
    </Dialog.Dialog>
  );
}
export function SaveButton({
  saving,
  children = 'Save changes',
}: {
  saving: boolean;
  children?: ReactNode;
}) {
  return (
    <Button
      variant="default"
      size="workspace"
      className="button button-primary"
      type="submit"
      disabled={saving}
    >
      {saving ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
      {saving ? 'Saving…' : children}
    </Button>
  );
}
export function ErrorMessage({ error }: { error: string }) {
  return error ? (
    <Alert variant="destructive" className="inline-error">
      {error}
    </Alert>
  ) : null;
}
export function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button className="text-button" onClick={onClick}>
      {children}
      <ChevronRight size={14} />
    </Button>
  );
}
export function downloadText(name: string, content: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function csvCell(value: unknown) {
  let v = String(value ?? '');
  if (/^[=+@\-\t\r]/.test(v)) v = `'${v}`;
  return `"${v.replace(/"/g, '""')}"`;
}
