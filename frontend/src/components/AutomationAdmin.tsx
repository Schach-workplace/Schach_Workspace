import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useEffect, useRef, useState } from 'react';
import { request } from '../data/api';
import { startCalendarSignIn, takeCalendarReturn } from '../calendarReturn';
import {
  ACTION_LABELS,
  calendarAuthorizePath,
  calendarCallbackPath,
  calendarPath,
  featurePath,
  featuresPath,
  parseFeatures,
  serviceAccountPath,
  serviceAccountsPath,
  serviceTokenPath,
  serviceTokensPath,
  webhookPath,
  webhooksPath,
  type ActionType,
  type TenantFeatures,
} from '../../../shared/communication/automation';

// T050: company settings for automations and the calendar connector.
//  - Admins: the tenant flags (off by default; the product decision is to
//    switch them on only after the security review, and the OAuth review for
//    the calendar connector), service accounts, scoped tokens (shown once)
//    and webhook endpoints (signing secret shown once).
//  - Everyone, when the connector is on and configured: connect or
//    disconnect their own calendar.

interface Token {
  id: string;
  name: string;
  roomIds: string[];
  actions: ActionType[];
  expiresAt: string;
  state: string;
}
interface Account {
  id: string;
  name: string;
  roomIds: string[];
  actions: ActionType[];
  status: string;
  tokens: Token[];
}
interface Endpoint {
  id: string;
  name: string;
  url: string;
  status: string;
}

export default function AutomationAdmin({ company, admin }: { company: string; admin: boolean }) {
  const base = `/companies/${encodeURIComponent(company)}`;
  const [features, setFeatures] = useState<TenantFeatures | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [rooms, setRooms] = useState<{ id: string; title: string }[]>([]);
  const [calendar, setCalendar] = useState<{ provider: string; connection: null | { accountHint: string } } | null>(null);
  const [secret, setSecret] = useState<{ label: string; value: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [accountName, setAccountName] = useState('');
  const [accountRooms, setAccountRooms] = useState<string[]>([]);
  const [accountActions, setAccountActions] = useState<ActionType[]>(['message.post']);
  const [endpointName, setEndpointName] = useState('');
  const [endpointURL, setEndpointURL] = useState('');
  const alive = useRef(true);

  async function load() {
    const f = parseFeatures(await request<unknown>(base + featuresPath).catch(() => null));
    if (!alive.current) return;
    setFeatures(f);
    if (admin && f.workflowAutomation) {
      const [a, e, c] = await Promise.all([
        request<{ serviceAccounts: Account[] }>(base + serviceAccountsPath).catch(() => ({ serviceAccounts: [] })),
        request<{ endpoints: Endpoint[] }>(base + webhooksPath).catch(() => ({ endpoints: [] })),
        request<{ conversations: { id: string; title: string; kind: string }[] }>(base + '/conversations').catch(() => ({ conversations: [] })),
      ]);
      if (!alive.current) return;
      setAccounts(Array.isArray(a.serviceAccounts) ? a.serviceAccounts : []);
      setEndpoints(Array.isArray(e.endpoints) ? e.endpoints : []);
      // Direct messages never host workflows.
      setRooms(Array.isArray(c.conversations) ? c.conversations.filter((x) => x.kind !== 'dm') : []);
    }
    if (f.calendarConnector) {
      const c = await request<{ provider: string; connection: null | { accountHint: string } }>(base + calendarPath).catch(() => null);
      if (alive.current) setCalendar(c);
    }
  }

  useEffect(() => {
    alive.current = true;
    void (async () => {
      // Completing a calendar sign-in this browser started (OAuth redirect).
      const signIn = takeCalendarReturn(company);
      if (signIn && 'error' in signIn) {
        setError(signIn.error);
      } else if (signIn) {
        await request(base + calendarCallbackPath, { method: 'POST', body: { state: signIn.state, code: signIn.code } }).catch((e) =>
          setError(e instanceof Error ? e.message : 'The calendar sign-in failed.'),
        );
      }
      await load();
    })();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company, admin]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change failed.');
    } finally {
      setBusy(false);
    }
  }

  if (!features) return null;
  const flags = features.flags;
  const showAdmin = admin && flags;
  // A connection can always be removed, also after the connector was switched off.
  const leftover = !features.calendarConnector && features.calendarConnected;
  if (!showAdmin && !features.calendarConnector && !leftover) return null;
  const toggle = (name: 'workflow_automation' | 'calendar_connector', enabled: boolean) =>
    act(() => request(base + featurePath(name), { method: 'PUT', body: { enabled } }));

  return (
    <Card as="section" className="panel settings-section" aria-label="Automations and integrations">
      <div className="section-header">
        <div>
          <h2>Automations and integrations</h2>
          <p>Room workflows, scoped service accounts, signed webhooks and the calendar connector.</p>
        </div>
      </div>
      {secret && (
        <div role="status" className="workflow-description">
          <p>
            {secret.label}. Copy it now: it is shown only once and stored only {secret.label.startsWith('Token') ? 'as a hash' : 'encrypted'}.
          </p>
          <code>{secret.value}</code>
          <Button size="workspace" variant="secondary" className="button button-secondary" onClick={() => setSecret(null)}>
            I copied it
          </Button>
        </div>
      )}
      {showAdmin && (
        <div className="workflow-description">
          <p>
            Both features are off by default. Switch them on only after the security review (and,
            for the calendar connector, the OAuth review). Every change is audited.
          </p>
          <Label>
            <input
              type="checkbox"
              aria-label="Workflow automation"
              checked={flags!.workflow_automation}
              disabled={busy}
              onChange={(e) => void toggle('workflow_automation', e.target.checked)}
            />
            Workflow automation
          </Label>
          <Label>
            <input
              type="checkbox"
              aria-label="Calendar connector"
              checked={flags!.calendar_connector}
              disabled={busy}
              onChange={(e) => void toggle('calendar_connector', e.target.checked)}
            />
            Calendar connector {features.calendarConfigured ? '' : '(not configured on this deployment)'}
          </Label>
        </div>
      )}
      {showAdmin && features.workflowAutomation && (
        <>
          <h3>Service accounts</h3>
          {accounts.map((a) => (
            <article key={a.id} aria-label={`Service account ${a.name}`}>
              <strong>{a.name}</strong> · {a.status} · {(a.actions ?? []).map((x) => ACTION_LABELS[x] ?? x).join(', ')} · {(a.roomIds ?? []).length} rooms
              {a.status === 'active' && (
                <>
                  <Button
                    size="workspace"
                    variant="secondary"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        const r = await request<{ secret: string }>(base + serviceTokensPath(a.id), {
                          method: 'POST',
                          body: { name: `${a.name} token`, roomIds: a.roomIds, actions: a.actions, expiresInDays: 90 },
                        });
                        setSecret({ label: `Token for ${a.name}`, value: r.secret });
                      })
                    }
                  >
                    New token (90 days)
                  </Button>
                  <Button
                    size="workspace"
                    variant="secondary"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() => void act(() => request(base + serviceAccountPath(a.id), { method: 'PATCH', body: { status: 'disabled' } }))}
                  >
                    Disable
                  </Button>
                </>
              )}
              <ul aria-label={`Tokens of ${a.name}`}>
                {(a.tokens ?? []).map((t) => (
                  <li key={t.id}>
                    {t.name} · {t.state} · expires {String(t.expiresAt ?? '').slice(0, 10)}
                    {t.state === 'active' && (
                      <Button
                        size="workspace"
                        variant="secondary"
                        className="button button-secondary"
                        disabled={busy}
                        onClick={() => void act(() => request(base + serviceTokenPath(a.id, t.id), { method: 'DELETE' }))}
                      >
                        Revoke
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </article>
          ))}
          <div className="connect-workflow-form" aria-label="New service account">
            <Label>
              Service account name
              <Input aria-label="Service account name" value={accountName} maxLength={120} onChange={(e) => setAccountName(e.target.value)} />
            </Label>
            <Label>
              Rooms
              <select
                aria-label="Service account rooms"
                multiple
                value={accountRooms}
                onChange={(e) => setAccountRooms(Array.from(e.target.selectedOptions).map((o) => o.value))}
              >
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </Label>
            {(Object.keys(ACTION_LABELS) as ActionType[]).map((x) => (
              <Label key={x}>
                <input
                  type="checkbox"
                  aria-label={ACTION_LABELS[x]}
                  checked={accountActions.includes(x)}
                  onChange={(e) => setAccountActions(e.target.checked ? [...accountActions, x] : accountActions.filter((y) => y !== x))}
                />
                {ACTION_LABELS[x]}
              </Label>
            ))}
            <Button
              size="workspace"
              className="button button-primary"
              disabled={busy || !accountName.trim() || accountRooms.length === 0 || accountActions.length === 0}
              onClick={() =>
                void act(async () => {
                  await request(base + serviceAccountsPath, { method: 'POST', body: { name: accountName.trim(), roomIds: accountRooms, actions: accountActions } });
                  setAccountName('');
                  setAccountRooms([]);
                })
              }
            >
              Create service account
            </Button>
          </div>
          <h3>Webhook endpoints</h3>
          {endpoints.map((e) => (
            <p key={e.id}>
              {e.name} · {e.url} · {e.status}
              {e.status === 'active' && (
                <Button
                  size="workspace"
                  variant="secondary"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => void act(() => request(base + webhookPath(e.id), { method: 'DELETE' }))}
                >
                  Disable
                </Button>
              )}
            </p>
          ))}
          <div className="connect-workflow-form" aria-label="New webhook endpoint">
            <Label>
              Endpoint name
              <Input aria-label="Endpoint name" value={endpointName} maxLength={120} onChange={(e) => setEndpointName(e.target.value)} />
            </Label>
            <Label>
              Endpoint URL (https, public address)
              <Input aria-label="Endpoint URL" value={endpointURL} maxLength={2048} onChange={(e) => setEndpointURL(e.target.value)} />
            </Label>
            <Button
              size="workspace"
              className="button button-primary"
              disabled={busy || !endpointName.trim() || !endpointURL.trim()}
              onClick={() =>
                void act(async () => {
                  const r = await request<{ secret: string }>(base + webhooksPath, { method: 'POST', body: { name: endpointName.trim(), url: endpointURL.trim() } });
                  setSecret({ label: `Signing secret for ${endpointName.trim()}`, value: r.secret });
                  setEndpointName('');
                  setEndpointURL('');
                })
              }
            >
              Add endpoint
            </Button>
          </div>
        </>
      )}
      {leftover && (
        <div className="workflow-description" aria-label="Calendar connection">
          <h3>Your calendar</h3>
          <p>
            The calendar connector is switched off. Your earlier connection is not used; you can still remove it.{' '}
            <Button
              size="workspace"
              variant="secondary"
              className="button button-secondary"
              disabled={busy}
              onClick={() => void act(() => request(base + calendarPath, { method: 'DELETE' }))}
            >
              Disconnect
            </Button>
          </p>
        </div>
      )}
      {features.calendarConnector && calendar && (
        <div className="workflow-description" aria-label="Calendar connector">
          <h3>Your calendar</h3>
          {calendar.connection ? (
            <p>
              Connected ({calendar.provider}
              {calendar.connection.accountHint ? `, ${calendar.connection.accountHint}` : ''}).
              <Button
                size="workspace"
                variant="secondary"
                className="button button-secondary"
                disabled={busy}
                onClick={() => void act(() => request(base + calendarPath, { method: 'DELETE' }))}
              >
                Disconnect
              </Button>
            </p>
          ) : (
            <Button
              size="workspace"
              variant="secondary"
              className="button button-secondary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const r = await request<{ authorizeUrl: string }>(base + calendarAuthorizePath, { method: 'POST', body: {} });
                  startCalendarSignIn(company);
                  window.location.assign(r.authorizeUrl);
                })
              }
            >
              Connect calendar
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </Card>
  );
}
