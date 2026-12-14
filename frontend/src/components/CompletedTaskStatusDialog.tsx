import { FieldGroup } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { useRef, useState } from 'react';
import { useWorkspace } from '../store';
import type { Task, TaskStatus } from '../types';
import { ErrorMessage, Modal, statusLabel } from './UI';

export default function CompletedTaskStatusDialog({
  task,
  currentVersion,
  status,
  onClose,
  onSaved,
}: {
  task: Pick<Task, 'id' | 'code' | 'title' | 'version' | 'requiresApproval'>;
  currentVersion: number;
  status: TaskStatus;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const store = useWorkspace();
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const changed = currentVersion !== task.version;
  const target = statusLabel[status];
  function close() {
    if (!pending.current) onClose();
  }

  async function confirm() {
    if (pending.current || store.saving || changed) return;
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      await store.mutate(`/tasks/${task.id}`, { status, version: task.version }, 'PATCH', () => {
        onSaved?.();
        onClose();
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to change the task status.');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      layer={110}
      title={`Change status to ${target}?`}
      description={`${task.code} · ${task.title}`}
      onClose={close}
    >
      <FieldGroup
        as="form"
        className="entity-form"
        onSubmit={(event) => {
          event.preventDefault();
          void confirm();
        }}
      >
        <p className="notice">
          This removes the task from Done.
          {task.requiresApproval && ' It will need another independent review before completion.'}
        </p>
        <ErrorMessage
          error={
            changed ? 'This task changed. Close this dialog and review its current status.' : error
          }
        />
        <div className="form-actions">
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            type="button"
            disabled={saving}
            onClick={close}
          >
            Cancel
          </Button>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            type="submit"
            disabled={saving || store.saving || changed}
          >
            {saving ? 'Saving…' : `Move to ${target}`}
          </Button>
        </div>
      </FieldGroup>
    </Modal>
  );
}
