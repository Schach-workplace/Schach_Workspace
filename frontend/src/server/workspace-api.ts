import 'server-only';

import { headers } from 'next/headers';

const pageSession = 'schach_page_session';

type Result<T> =
  | { status: 'ok'; data: T }
  | { status: 'disabled' | 'unauthenticated' | 'forbidden' | 'unavailable' };

export async function readPilotWorkspace<T>(companyId: string, resource: 'planning/overview-summary'): Promise<Result<T>> {
  const pilotOrigin = process.env.WORKSPACE_SSR_PILOT_ORIGIN;
  const internalOrigin = process.env.WORKSPACE_INTERNAL_API_ORIGIN;
  if (!pilotOrigin || !internalOrigin) return { status: 'disabled' };
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(companyId)) return { status: 'forbidden' };

  const requestHeaders = await headers();
  const purpose = [requestHeaders.get('purpose'), requestHeaders.get('sec-purpose')].join(' ');
  if (
    requestHeaders.has('next-router-prefetch') ||
    requestHeaders.has('next-router-segment-prefetch') ||
    /\bprefetch\b/i.test(purpose)
  ) {
    return { status: 'disabled' };
  }
  try {
    const pilot = new URL(pilotOrigin);
    const origin = new URL(internalOrigin);
    if (pilot.host !== requestHeaders.get('host') || !['http:', 'https:'].includes(origin.protocol))
      return { status: 'disabled' };
    if (pilot.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(pilot.hostname))
      return { status: 'disabled' };
    // Next's name-indexed cookie helper collapses duplicates. Check the
    // original header so this read agrees with Go's rejection of ambiguity.
    const credentials = (requestHeaders.get('cookie') ?? '').split(';').flatMap(field => {
      const separator = field.indexOf('=');
      return separator >= 0 && field.slice(0, separator).trim() === pageSession
        ? [field.slice(separator + 1).trim()]
        : [];
    });
    if (credentials.length !== 1 || !/^[0-9a-f]{64}$/.test(credentials[0]))
      return { status: 'unauthenticated' };

    const options = {
      cache: 'no-store',
      redirect: 'error',
      headers: { Cookie: `${pageSession}=${credentials[0]}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    } as const;
    const session = await fetch(new URL('/api/auth/session', origin), options);
    if (session.status === 401) return { status: 'unauthenticated' };
    if (session.status === 403) return { status: 'forbidden' };
    if (!session.ok) return { status: 'unavailable' };
    const actor = (await session.json()) as {
      companies?: { id: string }[];
      passwordChangeRequired?: boolean;
    };
    if (actor.passwordChangeRequired || !actor.companies?.some(company => company.id === companyId))
      return { status: 'forbidden' };

    const response = await fetch(new URL(`/api/companies/${companyId}/${resource}`, origin), options);
    if (response.status === 401) return { status: 'unauthenticated' };
    if ([403, 404].includes(response.status)) return { status: 'forbidden' };
    return response.ok ? { status: 'ok', data: (await response.json()) as T } : { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}
