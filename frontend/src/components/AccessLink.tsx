import { webEnv } from '@/webEnv';
/** Opt in after the signed clients and site associations support /access-link.
 * The original browser flow remains usable when an OS leaves this link on web. */
export function AccessLink({ route, token }: {
  route: 'invitation' | 'reset-password';
  token: string;
}) {
  if (webEnv.VITE_ACCESS_LINKS !== '1' || window.location.protocol !== 'https:' ||
    window.location.pathname !== '/' || !/^[a-f0-9]{64}$/.test(token)) return null;
  return (
    <a className="button button-secondary" referrerPolicy="no-referrer"
      href={`/access-link#/${route}?token=${token}`}>
      Continue in the Workspace app
    </a>
  );
}
