import { clientHeaders, clientInfo } from '../../../shared/communication/clientInfo';
import { version } from '../../package.json';

/** T056: this web build, as the server sees it. */
export const webClient = clientInfo('web', version);

/** The identification header for a request to `url` (same origin only). */
export function webClientHeaders(url: string): Record<string, string> {
  if (typeof window === 'undefined') return {};
  return clientHeaders(webClient, new URL(url, window.location.href).origin === window.location.origin);
}
