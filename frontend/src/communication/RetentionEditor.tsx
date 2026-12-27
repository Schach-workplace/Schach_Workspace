// Connect 2.0 T051.02: the retention fields of the company policy and of one
// room. Saving always shows the server's count of what would be deleted and
// asks for confirmation before anything shorter is applied.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ConfirmationOptions } from '../../../shared/auth/confirmation';
import { useConfirmation } from '../components/ConfirmationDialog';
import { ApiError } from '../data/api';
import { communicationRequest } from './api';
import {
  changedRetention,
  effectText,
  parseDays,
  policyErrorText,
  refusedEffect,
  retentionNotice,
  RETENTION_FIELDS,
  roomRetentionPath,
  isForever,
  ruleText,
  type EffectiveRetention,
  type RetentionClass,
  type RetentionEffect,
  type RetentionValues,
  type RoomRetention,
} from '../../../shared/communication/policy';

export function policyError(e: unknown): string {
  const code = e instanceof ApiError ? e.code : undefined;
  return policyErrorText(code) ?? (e as Error).message;
}

/**
 * Shows an effect, asks, and commits. When something changed since the review
 * the server refuses with new numbers: those are shown and asked again, as
 * often as it happens. Returns undefined when the person cancels.
 */
export async function commitReviewed<T>(
  confirm: (options: ConfirmationOptions) => Promise<boolean>,
  first: RetentionEffect,
  words: (effect: RetentionEffect) => ConfirmationOptions,
  commit: (confirmation: string) => Promise<T>,
): Promise<T | undefined> {
  let effect = first;
  let changed = false;
  for (;;) {
    if (effect.requiresConfirmation) {
      const options = words(effect);
      const description = changed
        ? 'This changed since you reviewed it. ' + options.description
        : options.description;
      if (!(await confirm({ ...options, description }))) return undefined;
    }
    try {
      return await commit(effect.confirmation);
    } catch (e) {
      const next = e instanceof ApiError ? refusedEffect(e.code, e.effect) : null;
      if (!next) throw e;
      effect = next;
      changed = true;
    }
  }
}

type Texts = Record<keyof RetentionValues, string>;
const textsOf = (values: RetentionValues): Texts => ({
  messageRetentionDays: values.messageRetentionDays?.toString() ?? '',
  fileRetentionDays: values.fileRetentionDays?.toString() ?? '',
  recordingRetentionDays: values.recordingRetentionDays?.toString() ?? '',
});

export function RetentionEditor<T>({
  companyId,
  path,
  version,
  values,
  fallback,
  limits,
  onSaved,
  onConflict,
}: {
  companyId: string;
  /** Base path: POST {path}/preview, PATCH {path}. */
  path: string;
  version: number;
  values: RetentionValues;
  /** What an empty field means. */
  fallback: EffectiveRetention;
  limits: Record<RetentionClass, number>;
  onSaved: (view: T) => void;
  onConflict: () => void;
}) {
  const confirm = useConfirmation();
  const id = useId();
  const [texts, setTexts] = useState(() => textsOf(values));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  // Synchronize a new policy version before the form becomes interactive.
  // A delayed passive effect can overwrite the user's first edit.
  useLayoutEffect(() => {
    setTexts(textsOf(values));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, path]);
  const parsed = RETENTION_FIELDS.map((f) => ({
    ...f,
    ...parseDays(texts[f.field], limits[f.kind]),
  }));
  const invalid = parsed.some((p) => p.error);
  const next = Object.fromEntries(parsed.map((p) => [p.field, p.value])) as unknown as RetentionValues;
  const change = changedRetention(values, next);
  const dirty = Object.keys(change).length > 0;

  async function save() {
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const effect = await communicationRequest<RetentionEffect>(companyId, path + '/preview', {
        method: 'POST',
        body: change,
      });
      const view = await commitReviewed(
        confirm,
        effect,
        (seen) => ({
          title: seen.total > 0 ? 'Delete this content?' : 'Keep content for less time?',
          description: effectText(seen),
          confirmLabel: seen.total > 0 ? 'Delete and save' : 'Save shorter retention',
        }),
        (confirmation) =>
          communicationRequest<T>(companyId, path, {
            method: 'PATCH',
            body: { ...change, expectedVersion: version, confirmation },
          }),
      );
      if (view === undefined) return;
      setSaved('Retention saved.');
      onSaved(view);
    } catch (e) {
      setError(policyError(e));
      if (e instanceof ApiError && e.code === 'version_conflict') onConflict();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="policy-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && dirty && !invalid) void save();
      }}
    >
      <div className="policy-fields">
        {parsed.map((p) => (
          <div key={p.field} className="policy-field">
            <Label htmlFor={id + p.field}>{p.label} (days)</Label>
            <Input
              id={id + p.field}
              inputMode="numeric"
              disabled={busy}
              value={texts[p.field]}
              placeholder={isForever(fallback[p.kind].days) ? 'Forever' : String(fallback[p.kind].days)}
              aria-invalid={!!p.error}
              aria-describedby={id + p.field + 'help'}
              onChange={(event) => {
                setTexts({ ...texts, [p.field]: event.target.value });
                setSaved('');
              }}
            />
            <small id={id + p.field + 'help'} className={p.error ? 'connect-error' : 'muted'}>
              {p.error || `Empty uses ${ruleText(fallback[p.kind])}.`}
            </small>
          </div>
        ))}
      </div>
      <p className="muted">
        A file is never kept longer than its message. Recordings are never kept longer than{' '}
        {limits.recordings} days.
      </p>
      <Button
        type="submit"
        variant="secondary"
        size="workspace"
        className="button button-secondary"
        disabled={busy || !dirty || invalid}
      >
        {busy ? 'Checking…' : 'Review and save'}
      </Button>
      {saved && <p role="status">{saved}</p>}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </form>
  );
}

/** What applies to one room, and its override for a retention editor. */
export default function RoomRetentionPanel({
  companyId,
  conversationId,
}: {
  companyId: string;
  conversationId: string;
}) {
  const [view, setView] = useState<RoomRetention | null>(null);
  const current = useRef(0);
  const load = () => {
    const run = ++current.current;
    communicationRequest<RoomRetention>(companyId, roomRetentionPath(conversationId))
      .then((v) => run === current.current && setView(v))
      // A server without T051, or a room that just closed: show nothing.
      .catch(() => run === current.current && setView(null));
  };
  useEffect(() => {
    setView(null);
    load();
    return () => {
      current.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, conversationId]);
  if (!view?.retention) return null;
  return (
    <div className="connect-settings-block">
      <h3>Retention</h3>
      <p>{retentionNotice(view)}</p>
      {view.canEdit && (
        <RetentionEditor<RoomRetention>
          companyId={companyId}
          path={roomRetentionPath(conversationId)}
          version={view.version}
          values={view.overrides}
          fallback={view.companyDefault}
          limits={view.limits}
          onSaved={setView}
          onConflict={load}
        />
      )}
    </div>
  );
}
