import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '../store';
import { request, ApiError } from './api';
import { useAwayRead } from './away';
import { readPages } from './readScopes';
import { demoAttentionRead, demoAttentionDetail } from '@workspace/demo';
import type { AttentionView } from '../types';
export function useAttention({
  state = 'open',
  decisionsOnly = false,
  sourceTaskId = '',
}: { state?: string; decisionsOnly?: boolean; sourceTaskId?: string } = {}) {
  const store = useWorkspace();
  const queryClient = useQueryClient();
  const user = store.session?.user.id ?? store.data?.me.id ?? '';
  const company = store.companyId ?? store.data?.company.id ?? '';
  const prefix = ['workspace', store.mode, user, company, 'attention'];
  const queryKey = [...prefix, store.data?.readBasis, state, decisionsOnly, sourceTaskId];
  const { foreground, quiet } = useAwayRead({
    scope: JSON.stringify(queryKey),
    busy: queryClient.isFetching({ queryKey, exact: true }) > 0,
    clear: () => {
      void queryClient.cancelQueries({ queryKey: prefix });
      queryClient.removeQueries({ queryKey: prefix });
    },
    load: () => void queryClient.invalidateQueries({ queryKey: prefix }),
    recheck: () => queryClient.refetchQueries({ queryKey, exact: true }, { cancelRefetch: false }),
  });
  const query = useQuery({
    queryKey,
    enabled: !!store.data && foreground,
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      store.mode === 'demo'
        ? demoAttentionRead(company, user, state, decisionsOnly)
        : readPages<AttentionView>(
            `/companies/${encodeURIComponent(company)}/attention?state=${state}&decisionsOnly=${decisionsOnly}${sourceTaskId ? `&sourceKind=task&sourceId=${encodeURIComponent(sourceTaskId)}&kind=blocker` : ''}`,
            'items',
            signal,
          ),
  });
  const reading = query.isFetching && !quiet;
  const ready = foreground && !!store.data && query.isFetchedAfterMount && !reading && !query.error;
  return {
    items: ready ? (query.data ?? []) : [],
    ready,
    loading: foreground && !!store.data && (query.isPending || reading),
    error: query.error,
    denied: query.error instanceof ApiError && [401, 403, 404].includes(query.error.status),
    retry: () => query.refetch(),
    prefix,
    foreground,
  };
}
export async function attentionDetail(
  mode: 'api' | 'demo',
  company: string,
  user: string,
  id: string,
  signal?: AbortSignal,
) {
  return mode === 'demo'
    ? { item: await demoAttentionDetail(company, user, id) }
    : request<{ item: AttentionView }>(
        `/companies/${encodeURIComponent(company)}/attention/${encodeURIComponent(id)}`,
        { signal },
      );
}
