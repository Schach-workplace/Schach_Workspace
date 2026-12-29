import { FieldGroup } from '@/components/ui/field';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { FieldSet, FieldLegend } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../store';
import { request } from '../data/api';
import { demoAttentionPreferences } from '@workspace/demo';
import { ErrorMessage, Field } from './UI';
import { BellRing, LoaderCircle } from 'lucide-react';
import '../styles/shell.css';
import type { AttentionPreference } from '../types';
export default function AttentionPreferences() {
  const store = useWorkspace();
  const [pref, setPref] = useState<AttentionPreference | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState('');
  const company = store.companyId;
  const user = store.session?.user.id ?? '';
  const scope = useRef('');
  scope.current = `${company}:${user}`;
  useEffect(() => {
    const abort = new AbortController();
    setPref(null);
    setError('');
    const load =
      store.mode === 'demo'
        ? demoAttentionPreferences(company, user)
        : request<{ preferences: AttentionPreference }>(
            `/companies/${encodeURIComponent(company)}/attention/preferences`,
            { signal: abort.signal },
          ).then((r) => r.preferences);
    load
      .then((p) => {
        if (!abort.signal.aborted) setPref(p);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [company, user, store.mode, reload]);
  const update = (patch: Partial<AttentionPreference>) =>
    setPref((p) => (p ? { ...p, ...patch } : p));
  async function save() {
    if (submitting.current || !pref) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const captured = scope.current;
    try {
      const result = (await store.mutate('/attention/preferences', pref, 'PATCH')) as {
        preferences?: AttentionPreference;
      };
      // Ignore a late result after a company/account switch; otherwise adopt
      // the server's saved preferences rather than guessing the next version.
      if (scope.current !== captured) return;
      if (result.preferences) setPref(result.preferences);
      else setPref((p) => (p ? { ...p, version: p.version + 1 } : p));
    } catch (e) {
      if (scope.current !== captured) return;
      const failure = e as { status?: number; code?: string; message: string };
      if (failure.status === 409 && failure.code === 'version_conflict') {
        setNotice('These preferences changed elsewhere. The current version has been reloaded.');
        setReload((n) => n + 1);
      } else setError(failure.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <Card as="section" className="panel settings-section pref-panel">
      <div className="section-header">
        <div>
          <h2>Attention delivery preferences</h2>
          <p>All clocks use {store.data?.company.timezone}. Snooze changes Inbox timing only.</p>
        </div>
        <BellRing size={19} />
      </div>
      <div className="pref-body">
        <ErrorMessage error={error || notice} />
        {!pref && !error && (
          <p className="decision-status" role="status">
            <LoaderCircle size={15} className="spin" />
            Loading preferences…
          </p>
        )}
        {pref && (
          <FieldGroup
            as="form"
            className="pref-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="pref-group">
              <div className="pref-group-text">
                <h3>Working hours</h3>
                <p>Reminders are delivered only on these days and hours.</p>
              </div>
              <div className="pref-group-controls">
                <Label className="pref-toggle">
                  <Input
                    type="checkbox"
                    checked={pref.workingHoursEnabled}
                    disabled={busy}
                    onChange={(e) => update({ workingHoursEnabled: e.target.checked })}
                  />
                  Enable working hours
                </Label>
                {pref.workingHoursEnabled && (
                  <>
                    <FieldSet className="pref-days">
                      <FieldLegend>Working weekdays</FieldLegend>
                      {[
                        'Monday',
                        'Tuesday',
                        'Wednesday',
                        'Thursday',
                        'Friday',
                        'Saturday',
                        'Sunday',
                      ].map((day, i) => (
                        <Label key={day}>
                          <Input
                            type="checkbox"
                            checked={pref.workingDays.includes(i + 1)}
                            disabled={busy}
                            onChange={(e) =>
                              update({
                                workingDays: e.target.checked
                                  ? [...pref.workingDays, i + 1]
                                  : pref.workingDays.filter((d) => d !== i + 1),
                              })
                            }
                          />
                          {day}
                        </Label>
                      ))}
                    </FieldSet>
                    <div className="pref-pair">
                      <Field label="Working hours start">
                        <Input
                          aria-label="Working hours start"
                          type="time"
                          value={pref.workingStart}
                          disabled={busy}
                          onChange={(e) => update({ workingStart: e.target.value })}
                        />
                      </Field>
                      <Field label="Working hours end">
                        <Input
                          aria-label="Working hours end"
                          type="time"
                          value={pref.workingEnd}
                          disabled={busy}
                          onChange={(e) => update({ workingEnd: e.target.value })}
                        />
                      </Field>
                    </div>
                  </>
                )}
              </div>
            </div>
            <div className="pref-group">
              <div className="pref-group-text">
                <h3>Quiet hours</h3>
                <p>No reminders are delivered between these times. Set both or neither.</p>
              </div>
              <div className="pref-group-controls">
                <div className="pref-pair">
                  <Field label="Quiet hours start">
                    <Input
                      aria-label="Quiet hours start"
                      type="time"
                      value={pref.quietStart}
                      disabled={busy}
                      onChange={(e) => update({ quietStart: e.target.value })}
                    />
                  </Field>
                  <Field label="Quiet hours end">
                    <Input
                      aria-label="Quiet hours end"
                      type="time"
                      value={pref.quietEnd}
                      disabled={busy}
                      onChange={(e) => update({ quietEnd: e.target.value })}
                    />
                  </Field>
                </div>
                <Button
                  type="button"
                  className="button button-secondary button-small pref-clear"
                  disabled={busy || (!pref.quietStart && !pref.quietEnd)}
                  onClick={() => update({ quietStart: '', quietEnd: '' })}
                >
                  Disable quiet hours
                </Button>
              </div>
            </div>
            <div className="pref-group">
              <div className="pref-group-text">
                <h3>Escalation</h3>
                <p>Send items still open after a delay to a colleague.</p>
              </div>
              <div className="pref-group-controls">
                <Label className="pref-toggle">
                  <Input
                    type="checkbox"
                    checked={pref.escalationEnabled}
                    disabled={busy}
                    onChange={(e) => update({ escalationEnabled: e.target.checked })}
                  />
                  Enable escalation
                </Label>
                {pref.escalationEnabled && (
                  <>
                    <div className="pref-pair">
                      <Field label="Escalation after minutes">
                        <Input
                          aria-label="Escalation after minutes"
                          type="number"
                          min={1}
                          max={129600}
                          value={pref.escalationAfterMinutes}
                          disabled={busy}
                          onChange={(e) =>
                            update({ escalationAfterMinutes: Number(e.target.value) })
                          }
                        />
                      </Field>
                      <Field label="Escalation recipient">
                        <WorkspaceSelect
                          aria-label="Escalation recipient"
                          value={pref.escalationUserId}
                          disabled={busy}
                          onValueChange={(selectedValue) =>
                            update({ escalationUserId: selectedValue })
                          }
                        >
                          <SelectOption value="">Choose a person</SelectOption>
                          {store.data?.people
                            .filter((p) => p.active && p.id !== user)
                            .map((p) => (
                              <SelectOption key={p.id} value={p.id}>
                                {p.name}
                              </SelectOption>
                            ))}
                        </WorkspaceSelect>
                      </Field>
                    </div>
                    <p className="pref-note">
                      The recipient must also have current authority for each source.
                    </p>
                  </>
                )}
              </div>
            </div>
            <div className="form-actions">
              <Button
                variant="default"
                size="workspace"
                className="button button-primary"
                disabled={busy}
                type="submit"
              >
                {busy ? 'Saving…' : 'Save attention preferences'}
              </Button>
            </div>
          </FieldGroup>
        )}
      </div>
    </Card>
  );
}
