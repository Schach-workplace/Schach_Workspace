import type { View } from '../types';

const views: Record<View, readonly string[]> = {
  connect: [
    'conversation',
    'message',
    'file',
    'board',
    'export',
    'exportKind',
    'notification',
    'intake',
  ],
  overview: [],
  'my-work': ['task'],
  tasks: ['task'],
  projects: ['project'],
  requests: [],
  meetings: ['meeting', 'occurrence'],
  calendar: [],
  workload: [],
  goals: ['goal'],
  finance: ['expense', 'extraction', 'intake', 'tool', 'candidate', 'import', 'row'],
  reports: ['job', 'snapshot'],
  people: [],
  inbox: [],
  settings: [],
  help: ['page', 'article', 'topic'],
};

export type MemberDestination = {
  kind: 'member';
  view: View;
  companyId?: string;
  recordId?: string;
  params: URLSearchParams;
  fragment?: string;
};

type PublicDestination = {
  kind: 'meet' | 'external' | 'reset-password' | 'invitation' | 'sign-in';
  fragment?: string;
};

export type Destination = MemberDestination | PublicDestination;
export const routeId = (value: string | null | undefined): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

function member(
  name: string,
  input = new URLSearchParams(),
  companyPath?: string,
  recordPath?: string,
): MemberDestination | undefined {
  const view = name === 'report' ? 'reports' : name;
  if (!Object.hasOwn(views, view)) return;
  const typedView = view as View;
  const recordKey =
    typedView === 'tasks' || typedView === 'my-work'
      ? 'task'
      : typedView === 'projects'
        ? 'project'
        : undefined;
  if (recordPath && (!recordKey || !routeId(recordPath))) return;
  const namedCompany = companyPath ?? input.get('company');
  if (
    (!companyPath && input.getAll('company').length > 1) ||
    (namedCompany !== null && !routeId(namedCompany))
  )
    return;
  const namedRecord =
    recordPath ?? (recordKey && input.getAll(recordKey).length === 1 ? input.get(recordKey) : null);
  const params = new URLSearchParams();
  for (const key of views[typedView]) {
    const value = input.get(key);
    if (key !== recordKey && routeId(value) && input.getAll(key).length === 1) {
      params.set(key, value);
    }
  }
  return {
    kind: 'member',
    view: typedView,
    companyId: namedCompany ?? undefined,
    recordId: routeId(namedRecord) ? namedRecord : undefined,
    params,
  };
}

export function parseLegacyDestination(hash: string): Destination | undefined {
  const [name, search] = hash.replace(/^#\/?/, '').split(/\?(.*)/s, 2);
  const input = new URLSearchParams(search);
  if (['meet', 'external', 'reset-password', 'invitation', 'sign-in'].includes(name)) {
    const kind = name as PublicDestination['kind'];
    return {
      kind,
      fragment: kind === 'sign-in' ? undefined : '#/' + name + (search ? '?' + search : ''),
    };
  }
  const destination = member(name, input);
  const roomInvite = destination?.view === 'connect' ? input.get('roomInvite') : null;
  return roomInvite && destination
    ? { ...destination, fragment: '#connect?' + new URLSearchParams({ roomInvite }) }
    : destination;
}

export function parseWorkspaceLocation(
  location: Pick<Location, 'pathname' | 'search' | 'hash'>,
): Destination | undefined {
  const segments = location.pathname.replace(/^\/|\/$/g, '').split('/');
  const fragment = parseLegacyDestination(location.hash);
  if (segments[0] === 'w' && routeId(segments[1])) {
    const company = segments[1];
    if (location.hash && !fragment) return member('overview', undefined, company);
    const path = member(
      segments[2] || 'overview',
      new URLSearchParams(location.search),
      company,
      segments[3],
    );
    if (segments.length <= 4 && path) {
      if (
        path.view === 'connect' &&
        fragment?.kind === 'member' &&
        fragment.view === 'connect' &&
        fragment.fragment &&
        !fragment.companyId &&
        !fragment.params.size
      ) {
        return { ...path, fragment: fragment.fragment };
      }
      // Fragment navigation from legacy links is still supported in a routed tab.
      return fragment?.kind === 'member'
        ? { ...fragment, companyId: fragment.companyId || company }
        : (fragment ?? path);
    }
    return member('overview', undefined, company);
  }
  if (fragment) return fragment;
  if (segments.length === 1 && ['meet', 'external', 'sign-in'].includes(segments[0])) {
    return { kind: segments[0] as PublicDestination['kind'] };
  }
  if (segments.length <= 2)
    return member(segments[0], new URLSearchParams(location.search), undefined, segments[1]);
}

export function destinationURL(destination: Destination, company?: string): string {
  if (destination.kind !== 'member') {
    const path =
      destination.kind === 'reset-password' || destination.kind === 'invitation'
        ? '/sign-in'
        : '/' + destination.kind;
    return path + (destination.fragment || '');
  }
  const scope = destination.companyId || company;
  const base = routeId(scope) ? '/w/' + scope : '';
  const record = routeId(destination.recordId) ? '/' + destination.recordId : '';
  const search = destination.params.toString();
  return (
    base +
    '/' +
    destination.view +
    record +
    (search ? '?' + search : '') +
    (destination.fragment || '')
  );
}

export function destinationHash(destination: MemberDestination): string {
  const params = new URLSearchParams(destination.params);
  if (destination.companyId) params.set('company', destination.companyId);
  if (destination.recordId)
    params.set(destination.view === 'projects' ? 'project' : 'task', destination.recordId);
  if (destination.fragment) {
    const secret = new URLSearchParams(destination.fragment.split('?')[1]).get('roomInvite');
    if (secret) params.set('roomInvite', secret);
  }
  const view =
    destination.view === 'reports' && (params.has('job') || params.has('snapshot'))
      ? 'report'
      : destination.view;
  return '#' + view + (params.size ? '?' + params : '');
}
