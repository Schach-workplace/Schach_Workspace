// Connect 2.0 T027.01–02: scheduled send on the web. The schedule dialog
// names the time zone explicitly and asks which instant of a repeated hour;
// the list above the composer shows the sender's pending and failed schedules
// of the room, with edit, cancel and dismiss. The server decides: it resolves
// the time again, dispatches exactly once and reports a lost race (409).
import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Modal } from '../components/UI';
import { ApiError } from '../data/api';
import { messageBodyProblem, messagePreview } from '../../../shared/communication/richText';
import {
  defaultScheduleLocal,
  describeScheduleTime,
  deviceTimeZone,
  localTimeIn,
  resolveSchedule,
  roomSchedules,
  scheduledOverview,
  scheduleConflictText,
  scheduleEditRequest,
  scheduleFailureText,
  scheduledCancelPath,
  scheduledDismissPath,
  scheduledEditPath,
  scheduledListPath,
  scheduledStore,
  type ScheduleChoice,
  type ScheduledMessage,
} from '../../../shared/communication/scheduling';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

function zoneList(current: string): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  let zones: string[] = [];
  try {
    zones = intl.supportedValuesOf?.('timeZone') ?? [];
  } catch {
    zones = [];
  }
  return [...new Set([current, 'UTC', ...zones])];
}

export interface ScheduleValue {
  local: string;
  zone: string;
  choice: ScheduleChoice;
}

/**
 * Date, time and IANA zone, with the resolved instant read back in the chosen
 * zone and, when it differs, in this device's zone.
 */
export function ScheduleTimeFields({
  initialLocal,
  initialZone,
  onChange,
  now = Date.now,
}: {
  initialLocal?: string;
  initialZone?: string;
  onChange: (value: ScheduleValue) => void;
  now?: () => number;
}) {
  const device = useMemo(() => deviceTimeZone(), []);
  const [zone, setZone] = useState(initialZone || device);
  const [local, setLocal] = useState(() => initialLocal || defaultScheduleLocal(now(), zone));
  const [fold, setFold] = useState('');
  const id = useId();
  const choice = resolveSchedule(local, zone, now(), fold);
  const zones = useMemo(() => zoneList(zone), [zone]);
  useEffect(() => {
    onChange({ local, zone, choice });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local, zone, fold]);
  return (
    <fieldset className="connect-schedule-fields">
      <legend>Send at</legend>
      <Label htmlFor={id + '-date'}>
        Date
        <Input
          id={id + '-date'}
          type="date"
          required
          value={local.slice(0, 10)}
          onChange={(e) => {
            setFold('');
            setLocal(e.target.value + 'T' + (local.slice(11) || '09:00'));
          }}
        />
      </Label>
      <Label htmlFor={id + '-time'}>
        Time
        <Input
          id={id + '-time'}
          type="time"
          required
          value={local.slice(11)}
          onChange={(e) => {
            setFold('');
            setLocal(local.slice(0, 10) + 'T' + e.target.value);
          }}
        />
      </Label>
      <Label htmlFor={id + '-zone'}>
        Time zone
        <select
          id={id + '-zone'}
          className="connect-schedule-zone"
          value={zone}
          onChange={(e) => {
            setFold('');
            setZone(e.target.value);
          }}
        >
          {zones.map((z) => (
            <option key={z} value={z}>
              {z === device ? `${z} (this device)` : z}
            </option>
          ))}
        </select>
      </Label>
      {choice.candidates.length > 1 && (
        <fieldset className="connect-schedule-fold">
          <legend>This time happens twice in {zone}. Send at:</legend>
          {choice.candidates.map((candidate) => (
            <Label key={candidate}>
              <input
                type="radio"
                name={id + '-fold'}
                value={candidate}
                checked={fold === candidate}
                onChange={() => setFold(candidate)}
              />
              {describeScheduleTime(candidate, zone)}
            </Label>
          ))}
        </fieldset>
      )}
      {choice.sendAt ? (
        <p className="connect-schedule-readback" aria-live="polite">
          Sends {describeScheduleTime(choice.sendAt, zone)}
          {zone !== device && <> · your time {describeScheduleTime(choice.sendAt, device)}</>}
        </p>
      ) : (
        choice.problem && <p role="alert">{choice.problem}</p>
      )}
    </fieldset>
  );
}

/** The schedule dialog for the composer's current draft. */
export function ScheduleDialog({
  preview,
  onClose,
  onSchedule,
}: {
  preview: string;
  onClose: () => void;
  onSchedule: (value: ScheduleValue) => Promise<void>;
}) {
  const [value, setValue] = useState<ScheduleValue | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal open title="Schedule message" description={preview} onClose={onClose}>
      <FieldGroup
        as="form"
        className="connect-dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          // A portal still bubbles through React: never submit the composer.
          e.stopPropagation();
          if (!value?.choice.sendAt || busy) return;
          setBusy(true);
          setError('');
          void onSchedule(value)
            .catch((e: Error) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        <ScheduleTimeFields onChange={setValue} />
        <p className="connect-schedule-note">
          Scheduling needs a connection now; the server sends it at that time even if this device is off.
          It is sent only if you can still post here then.
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="connect-dialog-footer">
          <Button type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={busy || !value?.choice.sendAt}
          >
            {busy ? 'Scheduling…' : 'Schedule'}
          </Button>
        </div>
      </FieldGroup>
    </Modal>
  );
}

function EditScheduleDialog({
  row,
  format,
  onClose,
  onSave,
}: {
  row: ScheduledMessage;
  format?: string;
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => Promise<void>;
}) {
  const [text, setText] = useState(row.body);
  const [value, setValue] = useState<ScheduleValue | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal open title="Edit scheduled message" onClose={onClose}>
      <FieldGroup
        as="form"
        className="connect-dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          // A portal still bubbles through React: never submit the composer.
          e.stopPropagation();
          const problem = messageBodyProblem(text, row.format ?? format ?? '');
          if (problem) return setError(problem);
          if (!value?.choice.sendAt) return setError(value?.choice.problem ?? 'Choose a time.');
          setBusy(true);
          setError('');
          void onSave(scheduleEditRequest(row, { body: text, local: value.local, zone: value.zone, choice: value.choice }))
            .catch((e: Error) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        <Label>
          Message text
          <Textarea required maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />
        </Label>
        <ScheduleTimeFields initialLocal={row.localTime} initialZone={row.timeZone} onChange={setValue} />
        {error && <p role="alert">{error}</p>}
        <div className="connect-dialog-footer">
          <Button type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="default" size="workspace" className="button button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </FieldGroup>
    </Modal>
  );
}

/** Loads the signed-in user's schedules into the shared store. */
export function useScheduledMessages(companyId: string, userId: string, command: Command, enabled: boolean) {
  const key = scheduledStore.key(companyId, userId);
  const rows = useSyncExternalStore(scheduledStore.subscribe, () => scheduledStore.get(key));
  const reload = useCallback(async () => {
    const answer = await command<{ scheduledMessages: ScheduledMessage[] }>(scheduledListPath(), undefined, 'GET');
    scheduledStore.set(key, answer.scheduledMessages ?? []);
  }, [command, key]);
  useEffect(() => {
    if (!enabled || !companyId || !userId) return;
    void reload().catch(() => {});
    // Refresh while the window is open, so a dispatched or failed schedule
    // leaves the list without a reload.
    const timer = window.setInterval(() => void reload().catch(() => {}), 30_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, companyId, userId]);
  return { key, rows, reload };
}

/**
 * The sender's pending and failed schedules: of one room (above the
 * composer, also when the room is read-only, so a failure reason and Cancel
 * stay reachable), or of every room (the "Scheduled messages" overview, with
 * conversationId omitted). Cancel and dismiss need no room access.
 */
export function ScheduledMessages({
  storeKey,
  rows,
  conversationId,
  format,
  command,
  reload,
  editable = true,
  roomLabel,
  onOpenRoom,
  emptyText,
}: {
  storeKey: string;
  rows: readonly ScheduledMessage[];
  /** One room's list; omitted for the overview of every room. */
  conversationId?: string;
  format?: string;
  command: Command;
  reload: () => Promise<void>;
  /** False where the sender cannot post (edit would be refused). */
  editable?: boolean;
  /** Overview: where each schedule goes (never names a lost room). */
  roomLabel?: (row: ScheduledMessage) => string;
  onOpenRoom?: (row: ScheduledMessage) => void;
  emptyText?: string;
}) {
  const mine = conversationId ? roomSchedules(rows, conversationId) : scheduledOverview(rows);
  const device = useMemo(() => deviceTimeZone(), []);
  const [editing, setEditing] = useState<ScheduledMessage | null>(null);
  const [notice, setNotice] = useState('');
  if (!mine.length && !notice && !editing) return emptyText ? <p className="connect-scheduled-empty">{emptyText}</p> : null;
  async function lostRace(e: unknown) {
    if (e instanceof ApiError && e.status === 409) {
      setNotice(scheduleConflictText(e.code));
      await reload().catch(() => {});
      return;
    }
    throw e;
  }
  return (
    <section className="connect-scheduled" aria-label="Scheduled messages">
      <ul>
        {mine.map((row) => (
          <li key={row.id} className={row.status === 'failed' ? 'connect-scheduled-failed' : undefined}>
            {roomLabel && <p className="connect-scheduled-room">To {roomLabel(row)}</p>}
            <p className="connect-scheduled-text">{messagePreview(row.body, { format: row.format }, 120) || 'Message'}</p>
            {row.status === 'failed' ? (
              <p role="alert">{scheduleFailureText(row.failureReason)}</p>
            ) : (
              <p className="connect-scheduled-when">
                Scheduled for <time dateTime={row.sendAt}>{describeScheduleTime(row.sendAt, row.timeZone)}</time>
                {row.timeZone !== device && <> · your time {localTimeIn(row.sendAt, device).replace('T', ' ')}</>}
              </p>
            )}
            <div className="connect-scheduled-actions">
              {row.status === 'scheduled' ? (
                <>
                  {editable && (
                    <Button type="button" onClick={() => setEditing(row)}>
                      Edit
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={() => {
                      setNotice('');
                      void command<{ scheduledMessage: ScheduledMessage }>(scheduledCancelPath(row.id), {
                        expectedVersion: row.version,
                      })
                        .then((answer) => {
                          scheduledStore.upsert(storeKey, answer.scheduledMessage);
                          setNotice('Scheduled message cancelled.');
                        })
                        .catch((e) => lostRace(e).catch((err: Error) => setNotice(err.message)));
                    }}
                  >
                    Cancel schedule
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(row.body).catch(() => setNotice('Copying is not available here.'));
                    }}
                  >
                    Copy text
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      void command(scheduledDismissPath(row.id), {})
                        .then(() => scheduledStore.remove(storeKey, row.id))
                        .catch((e: Error) => setNotice(e.message));
                    }}
                  >
                    Dismiss
                  </Button>
                </>
              )}
              {onOpenRoom && row.roomAccessible !== false && (
                <Button type="button" onClick={() => onOpenRoom(row)}>
                  Open conversation
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {notice && <p role="status">{notice}</p>}
      {editing && (
        <EditScheduleDialog
          row={editing}
          format={format}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            try {
              const answer = await command<{ scheduledMessage: ScheduledMessage }>(
                scheduledEditPath(editing.conversationId, editing.id),
                body,
                'PATCH',
              );
              scheduledStore.upsert(storeKey, answer.scheduledMessage);
              setNotice('Scheduled message updated.');
            } catch (e) {
              await lostRace(e);
            }
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}
