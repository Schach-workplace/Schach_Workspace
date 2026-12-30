import { webEnv } from '@/webEnv';
import {
  filterBusinessAttemptsForGraph,
  sameBusinessActorBasis,
  type BusinessActorBasis,
} from '../../shared/business/attempts';
import { resetConnectScope } from './communication/scope';
import { useOfflineQueue } from './communication/offlineQueue';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useLayoutEffect,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { usesWorkspacePaths, writeWorkspaceHistory } from './navigation/location';
import { destinationURL, routeId } from './navigation/destinations';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { readPages, affectedScopes, eventScopes, readDetail } from './data/readScopes';
import type {
  Person,
  Expense,
  Task,
  FinanceEvent,
  Attachment,
  MutationResult,
  Session,
  WorkspaceData,
  WorkspaceStore,
} from './types';
import { ApiError, fetchAttachment, fetchExpenseReceipt, request } from './data/api';
import {
  currentDemoSession,
  demoDownload,
  demoDownloadExpenseReceipt,
  demoRemoveExpenseReceipt,
  demoUploadExpenseReceipt,
  demoLogin,
  demoLogout,
  demoMutate,
  demoUpload,
  initialDemoSession,
  readDemoWorkspace,
  resetDemo as resetDemoData,
} from '@workspace/demo';

const MODE = webEnv.VITE_DATA_MODE === 'demo' ? 'demo' : 'api';
const Ctx = createContext<WorkspaceStore | null>(null);
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 10_000, refetchOnWindowFocus: true } },
});
function readPreference() {
  try {
    return localStorage.getItem(`schach.workspace.${MODE}.company`) ?? '';
  } catch {
    return '';
  }
}
function rememberCompany(id: string) {
  try {
    localStorage.setItem(`schach.workspace.${MODE}.company`, id);
  } catch {
    /* An optional device preference. */
  }
}

function Store({ children, requestedCompanyId }: { children: ReactNode; requestedCompanyId?: string }) {
  const client = useQueryClient();
  useEffect(() => {
    const denied = (event: Event) => {
      const { status, path, code } = (
        event as CustomEvent<{ status: number; path: string; code?: string }>
      ).detail;
      const deniedCompany = path.match(/^\/companies\/([^/]+)/)?.[1];
      if (status !== 401 && deniedCompany !== encodeURIComponent(companyId)) return;
      // A request interrupted during a rollout may claim the session is gone.
      // Hide company data while the session endpoint checks the same cookie.
      if (
        status === 401 &&
        session &&
        path !== '/auth/session' &&
        (code === 'unauthenticated' || code === 'request_failed')
      ) {
        if (!verificationOwner.current) {
          verificationOwner.current = session.user.id;
          setSessionVerificationPending(true);
          void checkSession();
        }
        return;
      }
      resetConnectScope(status === 401 ? 'logout' : 'denied');
      if (status === 401) {
        authGeneration.current++;
        verificationOwner.current = null;
        setSessionVerificationPending(false);
        setRetrySession(false);
        applySession(null);
        setAuthLoading(false);
        setSessionCheckError('');
        client.clear();
      } else if (/\/(bootstrap|workspace)$/.test(path) && session) {
        const userId = session.user.id,
          generation = authGeneration.current;
        setDeniedCompanies((previous) =>
          previous.includes(companyId) ? previous : [...previous, companyId],
        );
        applySession({
          ...session,
          companies: session.companies.filter((c) => c.id !== companyId),
        });
        client.removeQueries({ queryKey: ['workspace', MODE, userId, companyId] });
        void request<Session>('/auth/session')
          .then((next) => {
            if (authGeneration.current === generation && next.user.id === userId)
              applySession({
                ...next,
                companies: next.companies.filter((c) => c.id !== companyId),
              });
          })
          .catch(() => {});
      } else
        void client.invalidateQueries({
          queryKey: ['workspace', MODE, session?.user.id ?? '', companyId, 'bootstrap'],
        });
    };
    window.addEventListener('schach-api-hard-denial', denied);
    return () => window.removeEventListener('schach-api-hard-denial', denied);
  });
  const [session, setSession] = useState<Session | null>(() =>
    MODE === 'demo' ? initialDemoSession() : null,
  );
  useEffect(() => {
    const requirePasswordChange = () => {
      resetConnectScope('denied');
      setSession((previous) =>
        previous && !previous.passwordChangeRequired
          ? { ...previous, passwordChangeRequired: true }
          : previous,
      );
    };
    window.addEventListener('schach-password-change-required', requirePasswordChange);
    return () => window.removeEventListener('schach-password-change-required', requirePasswordChange);
  }, []);
  const [selectedCompanyId, setCompanyId] = useState(() => readPreference());
  const companyId = requestedCompanyId || selectedCompanyId;
  const memberOfCompany = session?.companies.some((company) => company.id === companyId) ?? false;
  const [authLoading, setAuthLoading] = useState(MODE === 'api');
  const [sessionCheckError, setSessionCheckError] = useState('');
  const [sessionVerificationPending, setSessionVerificationPending] = useState(false);
  const [retrySession, setRetrySession] = useState(false);
  const verificationOwner = useRef<string | null>(null);
  const [pending, setPending] = useState(0);
  const [deniedCompanies, setDeniedCompanies] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const authGeneration = useRef(0);
  const applySession = useCallback((next: Session | null) => {
    setSession(next);
    setCompanyId((old) =>
      next?.companies.some((c) => c.id === old) ? old : (next?.companies[0]?.id ?? ''),
    );
  }, []);
  const checkSession = useCallback(async (signal?: AbortSignal) => {
    setAuthLoading(true);
    setSessionCheckError('');
    setRetrySession(false);
    const expectedUser = verificationOwner.current;
    const generation = authGeneration.current;
    const current = () => !signal?.aborted && authGeneration.current === generation;
    try {
      const next = await request<Session>('/auth/session', { signal });
      if (current()) {
        if (expectedUser && next.user.id === expectedUser) {
          // Revalidate workspace permissions from a fresh read before exposing
          // company data again. Drafts and retry intents belong to the same
          // confirmed account and remain available.
          const queryKey = ['workspace', MODE, expectedUser];
          await client.cancelQueries({ queryKey });
          if (!current()) return;
          client.removeQueries({ queryKey });
        }
        verificationOwner.current = null;
        setSessionVerificationPending(false);
        if (expectedUser && next.user.id !== expectedUser) {
          // The browser now has a different account's cookie. Clear the
          // previous actor's context before accepting this confirmed session.
          resetConnectScope('logout');
          client.clear();
          setDeniedCompanies([]);
        }
        applySession(next);
        if (expectedUser) setError('');
      }
    } catch (e) {
      if (current() && !(e instanceof ApiError && e.status === 401)) {
        const message = e instanceof Error ? e.message : 'Unable to verify your session.';
        setSessionCheckError(message);
        if (expectedUser) setError(message);
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) setRetrySession(true);
      }
    } finally {
      if (current()) setAuthLoading(false);
    }
  }, [applySession, client]);
  useEffect(() => {
    if (MODE !== 'api') return;
    const abort = new AbortController();
    void checkSession(abort.signal);
    return () => abort.abort();
  }, [checkSession]);
  useEffect(() => {
    if (!retrySession || authLoading) return;
    const timer = window.setTimeout(() => void checkSession(), 3000);
    return () => window.clearTimeout(timer);
  }, [retrySession, authLoading, checkSession]);
  useEffect(() => {
    if (session && !requestedCompanyId && !memberOfCompany)
      setCompanyId(session.companies[0]?.id ?? '');
  }, [session, requestedCompanyId, memberOfCompany]);
  useEffect(() => {
    if (!memberOfCompany) return;
    rememberCompany(companyId);
    if (requestedCompanyId) setCompanyId(companyId);
  }, [companyId, memberOfCompany, requestedCompanyId]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  const connectOwner = useRef('');
  const nextConnectOwner = (session?.user.id ?? '') + ':' + companyId;
  useLayoutEffect(() => {
    const previous = connectOwner.current;
    // T024: an owner without a user (the first render before the session is
    // known, or after a logout that already reset) held no private data, so
    // the session arriving is not a switch. Without this every page load would
    // wipe the drafts and queued sends it is about to restore.
    if (previous && !previous.startsWith(':') && previous !== nextConnectOwner) {
      // T018.02: a new user or company starts from empty scoped stores and
      // closed sockets; the previous company's cached reads are dropped too.
      const split = previous.indexOf(':');
      const previousUser = previous.slice(0, split);
      const previousCompany = previous.slice(split + 1);
      resetConnectScope(
        previousUser && previousUser !== (session?.user.id ?? '') ? 'logout' : 'company_switch',
      );
      if (previousCompany && previousCompany !== companyId)
        client.removeQueries({
          predicate: (query) => JSON.stringify(query.queryKey).includes(previousCompany),
        });
    }
    connectOwner.current = nextConnectOwner;
  }, [nextConnectOwner]);
  const key = ['workspace', MODE, session?.user.id ?? '', companyId];
  const bootstrapKey = [...key, 'bootstrap'];
  const scopeEnabled =
    !!session &&
    !session.passwordChangeRequired &&
    !sessionVerificationPending &&
    memberOfCompany &&
    !deniedCompanies.includes(companyId);
  const workspace = useQuery({
    queryKey: bootstrapKey,
    enabled: scopeEnabled,
    // A company must be reauthorized even when its cached response is recent.
    staleTime: 0,
    retry: (count, error) =>
      !(error instanceof ApiError && [401, 403].includes(error.status)) && count < 1,
    queryFn: ({ signal }) =>
      MODE === 'demo'
        ? readDemoWorkspace(companyId, session!.user.id)
        : request<WorkspaceData>(`/companies/${encodeURIComponent(companyId)}/bootstrap`, {
            signal,
          }),
    refetchInterval: MODE === 'api' ? 30_000 : false,
  });
  const authorized =
    scopeEnabled &&
    workspace.isFetchedAfterMount &&
    !!workspace.data &&
    !(workspace.error instanceof ApiError && [401, 403].includes(workspace.error.status));
  // T024: durable drafts and the offline queue of this company and user.
  useOfflineQueue(
    companyId,
    session?.user.id ?? '',
    MODE === 'api' && authorized,
    workspace.data?.me.role === 'viewer',
  );
  const reauthorizing =
    authLoading || !authorized || client.getQueryState(bootstrapKey)?.isInvalidated === true;
  const connectAuthorization = useRef<{
    owner: string;
    basis: string;
    actor: BusinessActorBasis;
  } | null>(null);
  const roleBasis = workspace.data
    ? [
        workspace.data.readBasis,
        workspace.data.me.role,
        workspace.data.me.departmentId,
        workspace.data.me.managerId,
        workspace.data.me.memberAccessEpoch,
      ].join(':')
    : '';
  useLayoutEffect(() => {
    if (!authorized || !roleBasis) return;
    const previous = connectAuthorization.current;
    if (previous && previous.owner === nextConnectOwner && previous.basis !== roleBasis) {
      // T018 review: the access basis changed. Every scoped store is reset
      // (drafts, export retry keys, ...); retry intents of the same actor are
      // narrowed to the new graph instead of dropped.
      const sameActor = sameBusinessActorBasis(previous.actor, workspace.data?.me);
      resetConnectScope('denied', sameActor ? ['business_attempts'] : []);
      if (sameActor)
        filterBusinessAttemptsForGraph(
          (webEnv.VITE_API_URL ?? window.location.origin) + ':' + MODE,
          companyId,
          session?.user.id ?? '',
          workspace.data!.me,
        );
    }
    connectAuthorization.current = {
      owner: nextConnectOwner,
      basis: roleBasis,
      actor: workspace.data!.me,
    };
  }, [authorized, roleBasis, nextConnectOwner]);
  const tasks = useQuery({
    queryKey: [...key, 'tasks', roleBasis],
    enabled: MODE === 'api' && authorized,
    staleTime: 0,
    queryFn: ({ signal }) =>
      readPages<Task>(
        `/companies/${encodeURIComponent(companyId)}/tasks?includeAssignment=1`,
        'tasks',
        signal,
      ),
    refetchInterval: 30000,
  });
  const finance = useQuery({
    queryKey: [...key, 'finance', roleBasis],
    enabled: MODE === 'api' && authorized,
    staleTime: 0,
    queryFn: async ({ signal }) => ({
      expenses: await readPages<Expense>(
        `/companies/${encodeURIComponent(companyId)}/expenses`,
        'expenses',
        signal,
      ),
      ...(await request<{ financeEvents: FinanceEvent[]; people?: Person[] }>(
        `/companies/${encodeURIComponent(companyId)}/finance/events`,
        { signal },
      )),
    }),
    refetchInterval: 30000,
  });
  const readError = tasks.error ?? finance.error;
  useEffect(() => {
    if (readError) {
      if (readError instanceof ApiError && (readError.status === 401 || readError.code === 'password_change_required'))
        return;
      setError(readError.message);
      if (readError instanceof ApiError && readError.status === 403) {
        setDeniedCompanies((old) => (old.includes(companyId) ? old : [...old, companyId]));
        client.removeQueries({ queryKey: key });
      }
    }
  }, [readError, companyId, client]);
  const scopedData =
    authorized && workspace.data
      ? MODE === 'demo'
        ? workspace.data
        : tasks.isFetchedAfterMount && finance.isFetchedAfterMount && tasks.data && finance.data
          ? {
              ...workspace.data,
              tasks: tasks.data,
              expenses: finance.data.expenses,
              financeEvents: finance.data.financeEvents,
              people: Array.from(
                new Map(
                  [...workspace.data.people, ...(finance.data.people ?? [])].map((p) => [p.id, p]),
                ).values(),
              ),
            }
          : null
      : null;
  // Revalidation of cached queries is fetching, even when it is no longer an initial load.
  const loading =
    authLoading ||
    (scopeEnabled &&
      !scopedData &&
      (workspace.isFetching || (authorized && (tasks.isFetching || finance.isFetching))));
  const invalidate = useCallback(
    async (path: string, user: string, company: string) => {
      const scopes = affectedScopes(path);
      await Promise.all([
        client.invalidateQueries({
          queryKey: ['workspace', MODE, user, company],
          predicate: (q) =>
            scopes.includes(String(q.queryKey[4])) ||
            (scopes.includes('details') && String(q.queryKey[4]).includes(':')),
        }),
        ...(scopes.includes('reports')
          ? [client.invalidateQueries({ queryKey: ['task-report', company, user] })]
          : []),
      ]);
    },
    [client],
  );
  const accessDenied =
    deniedCompanies.includes(companyId) ||
    (workspace.error instanceof ApiError &&
      workspace.error.code !== 'password_change_required' &&
      [401, 403].includes(workspace.error.status));
  useEffect(() => {
    if (!workspace.error) return;
    if (workspace.error instanceof ApiError && (workspace.error.status === 401 || workspace.error.code === 'password_change_required'))
      return;
    setError(workspace.error.message);
    if (!(workspace.error instanceof ApiError)) return;
    if (workspace.error.status === 403 && session && !deniedCompanies.includes(companyId)) {
      const denied = companyId;
      const userId = session.user.id;
      const generation = authGeneration.current;
      setDeniedCompanies((previous) => [...previous, denied]);
      // Discard the denied company's stale snapshot before any asynchronous session refresh.
      applySession({ ...session, companies: session.companies.filter((c) => c.id !== denied) });
      void client.cancelQueries({ queryKey: ['workspace', MODE, userId, denied] });
      client.removeQueries({ queryKey: ['workspace', MODE, userId, denied] });
      void request<Session>('/auth/session')
        .then((next) => {
          if (authGeneration.current !== generation || next.user.id !== userId) return;
          applySession({ ...next, companies: next.companies.filter((c) => c.id !== denied) });
        })
        .catch((error) => {
          if (authGeneration.current !== generation) return;
          if (error instanceof ApiError && error.status === 401) {
            applySession(null);
            client.clear();
          } else
            setError('Access to this company was removed. Refresh your session or sign in again.');
        });
    }
  }, [workspace.error, applySession, client, companyId, session, deniedCompanies]);
  useEffect(() => {
    const handler = (event: StorageEvent) => {
      if (MODE === 'demo' && event.key === 'schach.workspace.demo.v1')
        void client.invalidateQueries({ queryKey: ['workspace', 'demo'] });
    };
    window.addEventListener('storage', handler);
    return () => window.removeEventListener('storage', handler);
  }, [client]);
  useEffect(() => {
    const listener = (event: Event) => {
      const hint = (event as CustomEvent<{ company: string; user: string; kind: string }>).detail;
      if (hint.company !== companyId || hint.user !== session?.user.id) return;
      const scopes = eventScopes(hint.kind);
      if (!scopes.length) return;
      void client.invalidateQueries({
        queryKey: ['workspace', MODE, hint.user, hint.company],
        predicate: (q) =>
          scopes.includes(String(q.queryKey[4])) ||
          scopes.includes('details') ||
          (scopes.includes('task-details') && String(q.queryKey[4]).startsWith('task:')) ||
          (scopes.includes('expense-details') && String(q.queryKey[4]).startsWith('expense:')),
      });
      if (scopes.includes('reports'))
        void client.invalidateQueries({ queryKey: ['task-report', hint.company, hint.user] });
    };
    window.addEventListener('schach-work-event', listener);
    return () => window.removeEventListener('schach-work-event', listener);
  }, [companyId, session?.user.id, client]);
  const notify = useCallback((message: string) => setToast(message), []);
  const clearError = useCallback(() => setError(''), []);
  const refresh = useCallback(async () => {
    setError('');
    if (MODE === 'api' && (!session || sessionVerificationPending)) return checkSession();
    await client.invalidateQueries({
      queryKey: ['workspace', MODE, session?.user.id ?? '', companyId],
    });
  }, [checkSession, client, session, companyId, sessionVerificationPending]);
  const refreshSession = useCallback(async () => {
    const userId = session?.user.id;
    if (!userId) return null;
    const generation = authGeneration.current;
    const next =
      MODE === 'demo' ? currentDemoSession(userId) : await request<Session>('/auth/session');
    if (authGeneration.current !== generation || (next && next.user.id !== userId)) return null;
    applySession(next);
    return next;
  }, [session?.user.id, applySession]);
  const login = useCallback(
    async (email: string, password: string, code = '', recoveryCode = '') => {
      setError('');
      authGeneration.current++;
      try {
        const next =
          MODE === 'demo'
            ? await demoLogin(email, password)
            : await request<Session>('/auth/login', {
                method: 'POST',
                body: { email, password, code, recoveryCode },
              });
        client.clear();
        setDeniedCompanies([]);
        verificationOwner.current = null;
        setSessionVerificationPending(false);
        setRetrySession(false);
        applySession(next);
        notify(`Welcome, ${next.user.name.split(' ')[0]}.`);
      } catch (e) {
        setError((e as Error).message);
        throw e;
      }
    },
    [client, applySession, notify],
  );
  const logout = useCallback(async () => {
    // Private data goes first; sockets close once the server ended the session,
    // so a failed sign-out leaves the still-signed-in views working.
    resetConnectScope('denied');
    try {
      if (MODE === 'demo') await demoLogout();
      else await request('/auth/logout', { method: 'POST' });
      resetConnectScope('logout');
      authGeneration.current++;
      verificationOwner.current = null;
      setSessionVerificationPending(false);
      setRetrySession(false);
      applySession(null);
      client.clear();
      setError('');
    } catch (e) {
      setError((e as Error).message);
      throw e;
    }
  }, [applySession, client]);
  const switchCompany = useCallback(
    async (id: string) => {
      if (!session?.companies.some((c) => c.id === id))
        throw new Error('You are not a member of this company.');
      authGeneration.current++;
      setError('');
      setCompanyId(id);
      rememberCompany(id);
      if (usesWorkspacePaths() && routeId(id)) {
        writeWorkspaceHistory('/w/' + id);
      } else if (window.location.hash) {
        writeWorkspaceHistory(window.location.pathname, true);
      }
    },
    [session],
  );
  const mutate = useCallback(
    async (
      path: string,
      body: unknown = {},
      method: 'POST' | 'PATCH' = 'POST',
      onCommitted?: (result: MutationResult) => void,
    ): Promise<MutationResult> => {
      if (!session) throw new Error('Please sign in.');
      const targetCompany = companyId;
      const targetUser = session.user.id;
      const workspaceKey = ['workspace', MODE, targetUser, targetCompany, 'bootstrap'];
      const markingRead = path === '/notifications/read';
      const readInput = markingRead ? (body as { ids?: string[]; through?: string }) : {};
      const requestedIds = readInput.ids ?? [];
      // For mark-all, track the cached unread rows the request started with. A
      // notification that arrives later stays unread until the server says otherwise.
      const readIds = new Set(
        markingRead && !requestedIds.length && !readInput.through
          ? client.getQueryData<WorkspaceData>(workspaceKey)?.notifications
              .filter((notification) => !notification.read)
              .map((notification) => notification.id)
          : requestedIds,
      );
      setPending((p) => p + 1);
      setError('');
      try {
        const global = path === '/companies' || path.startsWith('/auth/');
        const endpoint = global ? path : `/companies/${encodeURIComponent(targetCompany)}${path}`;
        const result =
          MODE === 'demo'
            ? await demoMutate(targetCompany, targetUser, path, body, method)
            : await request<MutationResult>(endpoint, { method, body });
        if (readIds.size) {
          client.setQueryData<WorkspaceData>(workspaceKey, (data) =>
            data && {
              ...data,
              notifications: data.notifications.map((notification) =>
                !notification.read && readIds.has(notification.id)
                  ? { ...notification, read: true }
                  : notification,
              ),
            },
          );
        }
        onCommitted?.(result);
        try {
          await invalidate(path, targetUser, targetCompany);
        } catch {
          setError('Your change was saved. Refresh to load the current result.');
        }
        if (path === '/companies') {
          const next = await refreshSession();
          if (result.id && next?.companies.some((c) => c.id === result.id)) {
            setCompanyId(result.id);
            rememberCompany(result.id);
            if (usesWorkspacePaths() && routeId(result.id)) {
              writeWorkspaceHistory(destinationURL({
                kind: 'member', view: 'overview', companyId: result.id, params: new URLSearchParams(),
              }));
            } else if (window.location.hash) {
              // Preserve the Vite onboarding path after Settings creates a company.
              writeWorkspaceHistory(window.location.pathname, true);
            }
          }
        } else if (path === '' || path.startsWith('/people')) await refreshSession();
        if (!markingRead) {
          notify(
            path === '/tasks/import'
              ? `${result.created ?? (body as { rows?: unknown[] })?.rows?.length ?? 0} tasks imported.`
              : path === '/automations/run'
                ? `${result.created ?? 0} recurring tasks and ${result.reminders ?? 0} reminders created.`
                : path.endsWith('/nudge')
                  ? 'Update requested in the owner’s inbox.'
                  : 'Changes saved.',
          );
        }
        return result;
      } catch (e) {
        setError((e as Error).message);
        throw e;
      } finally {
        setPending((p) => p - 1);
      }
    },
    [session, companyId, client, refreshSession, notify, invalidate],
  );
  const upload = useCallback(
    async (taskId: string, file: File) => {
      if (!session) throw new Error('Please sign in.');
      const target = companyId;
      setPending((p) => p + 1);
      setError('');
      try {
        if (MODE === 'demo') await demoUpload(target, session.user.id, taskId, file);
        else {
          const form = new FormData();
          form.append('file', file);
          await request(
            `/companies/${encodeURIComponent(target)}/tasks/${encodeURIComponent(taskId)}/attachments`,
            { method: 'POST', body: form },
          );
        }
        await invalidate(`/tasks/${taskId}/attachments`, session.user.id, target);
        notify('Evidence attached.');
      } catch (e) {
        setError((e as Error).message);
        throw e;
      } finally {
        setPending((p) => p - 1);
      }
    },
    [session, companyId, client, notify, invalidate],
  );
  const downloadAttachment = useCallback(
    async (attachment: Attachment) => {
      if (!session) return;
      try {
        const blob =
          MODE === 'demo'
            ? await demoDownload(companyId, session.user.id, attachment)
            : await fetchAttachment(companyId, attachment.id);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = attachment.fileName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (e) {
        setError((e as Error).message);
        throw e;
      }
    },
    [session, companyId],
  );
  const uploadExpenseReceipt = useCallback(
    async (expenseId: string, file: File) => {
      if (!session) throw new Error('Please sign in.');
      const target = companyId;
      setPending((p) => p + 1);
      setError('');
      try {
        if (MODE === 'demo')
          await demoUploadExpenseReceipt(target, session.user.id, expenseId, file);
        else {
          const form = new FormData();
          form.append('file', file);
          await request(
            `/companies/${encodeURIComponent(target)}/expenses/${encodeURIComponent(expenseId)}/receipts`,
            { method: 'POST', body: form },
          );
        }
        await invalidate(`/expenses/${expenseId}/receipts`, session.user.id, target);
        notify('Receipt attached.');
      } catch (e) {
        setError((e as Error).message);
        throw e;
      } finally {
        setPending((p) => p - 1);
      }
    },
    [session, companyId, client, notify, invalidate],
  );
  const removeExpenseReceipt = useCallback(
    async (expenseId: string, receiptId: string) => {
      if (!session) throw new Error('Please sign in.');
      const target = companyId;
      const path = `/expenses/${encodeURIComponent(expenseId)}/receipts/${encodeURIComponent(receiptId)}`;
      setPending((p) => p + 1);
      setError('');
      try {
        if (MODE === 'demo')
          await demoRemoveExpenseReceipt(target, session.user.id, expenseId, receiptId);
        else
          await request(`/companies/${encodeURIComponent(target)}${path}`, { method: 'DELETE' });
        await invalidate(path, session.user.id, target);
        notify('Receipt removed.');
      } catch (e) {
        setError((e as Error).message);
        throw e;
      } finally {
        setPending((p) => p - 1);
      }
    },
    [session, companyId, notify, invalidate],
  );
  const downloadExpenseReceipt = useCallback(
    async (attachment: Attachment) => {
      if (!session) return;
      try {
        const blob =
          MODE === 'demo'
            ? await demoDownloadExpenseReceipt(companyId, session.user.id, attachment)
            : await fetchExpenseReceipt(companyId, attachment.id);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = attachment.fileName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (e) {
        setError((e as Error).message);
        throw e;
      }
    },
    [session, companyId],
  );
  const resetDemo = useCallback(async () => {
    if (MODE !== 'demo') throw new Error('Demo reset is unavailable in the server edition.');
    const next = await resetDemoData();
    client.clear();
    applySession(next);
    setCompanyId(next.companies[0].id);
    setError('');
    notify('Sample workspace reset.');
  }, [client, applySession, notify]);
  const value = useMemo<WorkspaceStore>(
    () => ({
      mode: MODE,
      session,
      data: accessDenied ? null : scopedData,
      authorizing: workspace.isFetching || authLoading,
      reauthorizing,
      companyId,
      loading,
      sessionCheckError,
      saving: pending > 0,
      error,
      toast,
      login,
      logout,
      switchCompany,
      refresh,
      refreshSession,
      mutate,
      upload,
      downloadAttachment,
      uploadExpenseReceipt,
      removeExpenseReceipt,
      downloadExpenseReceipt,
      notify,
      clearError,
      resetDemo,
    }),
    [
      session,
      scopedData,
      workspace.isFetching,
      reauthorizing,
      accessDenied,
      loading,
      companyId,
      authLoading,
      sessionCheckError,
      pending,
      error,
      toast,
      login,
      logout,
      switchCompany,
      refresh,
      refreshSession,
      mutate,
      upload,
      downloadAttachment,
      uploadExpenseReceipt,
      removeExpenseReceipt,
      downloadExpenseReceipt,
      notify,
      clearError,
      resetDemo,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function WorkspaceProvider({ children, requestedCompanyId }: { children: ReactNode; requestedCompanyId?: string }) {
  return (
    <QueryClientProvider client={queryClient}>
      <Store requestedCompanyId={requestedCompanyId}>{children}</Store>
    </QueryClientProvider>
  );
}
export function useWorkspace(): WorkspaceStore {
  const value = useContext(Ctx);
  if (!value) throw new Error('useWorkspace must be used inside WorkspaceProvider.');
  return value;
}

/** Calls may outlive a page or be mounted in an isolated media test. */
export function useWorkspaceCompany(companyId?: string) {
  const workspace = useContext(Ctx);
  if (!companyId || !workspace) return undefined;
  if (workspace.data?.company.id === companyId) return workspace.data.company;
  return workspace.session?.companies.find((company) => company.id === companyId);
}

// Details are independent read scopes. Mounting must reauthorize before a cached
// record can be displayed, including when returning to the same company/role.
export function useTaskDetail(id: string, editing = false) {
  const store = useWorkspace();
  const data = store.data;
  // The web store assembles every authorized list page before publishing data.
  // Its confirmed absence/version is therefore part of the selected read scope.
  const record = data?.tasks.find((t) => t.id === id);
  const client = useQueryClient();
  const queryKey = [
    'workspace',
    store.mode,
    store.session?.user.id ?? '',
    store.companyId,
    'task:' + id,
    record?.version ?? 'absent',
    data?.readBasis,
    data?.me.role,
    data?.me.departmentId,
    data?.me.managerId,
    data?.me.memberAccessEpoch,
  ];
  const result = useQuery({
    queryKey,
    enabled: store.mode === 'api' && !!record && id !== '' && id !== 'new',
    staleTime: 0,
    retry: false,
    // Scope and version changes still select a new query, and explicit invalidations still run.
    refetchInterval: store.mode === 'api' && !editing ? 30000 : false,
    refetchOnWindowFocus: !editing,
    refetchOnReconnect: !editing,
    queryFn: ({ signal }) =>
      readDetail<{ task: Task; people?: Person[] }>(
        `/companies/${encodeURIComponent(store.companyId)}/tasks/${encodeURIComponent(id)}`,
        'task',
        signal,
      ),
  });
  // Keep the mounted editor during a routine same-version poll. Explicit
  // invalidation still withholds evidence until the server reauthorizes it.
  const readable =
    record &&
    result.isFetchedAfterMount &&
    !result.isError &&
    (!result.isFetching || !client.getQueryState(queryKey)?.isInvalidated);
  return {
    task:
      store.mode === 'demo'
        ? data?.tasks.find((t) => t.id === id)
        : readable
          ? result.data?.task
          : undefined,
    loading:
      store.mode === 'api' &&
      id !== 'new' &&
      (!result.isFetchedAfterMount || result.isPending || result.isFetching),
    people: readable ? (result.data?.people ?? []) : [],
    accessRevoked:
      result.error instanceof ApiError && [401, 403, 404].includes(result.error.status),
    error:
      store.mode === 'api' && data && !record && id !== 'new'
        ? 'This record is no longer available in your authorized workspace.'
        : (result.error?.message ?? ''),
  };
}
export function useExpenseDetail(id: string) {
  const store = useWorkspace();
  const data = store.data;
  const record = data?.expenses.find((t) => t.id === id);
  const result = useQuery({
    queryKey: [
      'workspace',
      store.mode,
      store.session?.user.id ?? '',
      store.companyId,
      'expense:' + id,
      record?.version ?? 'absent',
      data?.readBasis,
      data?.me.role,
      data?.me.departmentId,
    ],
    enabled: store.mode === 'api' && !!record && !!id,
    staleTime: 0,
    retry: false,
    refetchInterval: store.mode === 'api' ? 30000 : false,
    queryFn: ({ signal }) =>
      readDetail<{ expense: Expense; people?: Person[]; financeEvents: FinanceEvent[] }>(
        `/companies/${encodeURIComponent(store.companyId)}/expenses/${encodeURIComponent(id)}`,
        'expense',
        signal,
      ),
  });
  return {
    expense:
      store.mode === 'demo'
        ? data?.expenses.find((t) => t.id === id)
        : record && result.isFetchedAfterMount && !result.isError && !result.isFetching
          ? result.data?.expense
          : undefined,
    loading:
      store.mode === 'api' &&
      (!result.isFetchedAfterMount || result.isPending || result.isFetching),
    people:
      record && result.isFetchedAfterMount && !result.isError && !result.isFetching
        ? (result.data?.people ?? [])
        : [],
    accessRevoked:
      result.error instanceof ApiError && [401, 403, 404].includes(result.error.status),
    error:
      store.mode === 'api' && data && !record && id !== 'new'
        ? 'This record is no longer available in your authorized workspace.'
        : (result.error?.message ?? ''),
  };
}
