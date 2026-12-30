import { useSyncExternalStore } from 'react';
import {
  destinationHash,
  destinationURL,
  parseLegacyDestination,
  parseWorkspaceLocation,
} from './destinations';

export function usesWorkspacePaths() {
  return (
    typeof document !== 'undefined' && document.documentElement.dataset.workspaceRouter === 'path'
  );
}

export function readWorkspaceDestination() {
  return usesWorkspacePaths()
    ? parseWorkspaceLocation(window.location)
    : parseLegacyDestination(window.location.hash);
}

export function workspaceRouteHash() {
  if (!usesWorkspacePaths()) return window.location.hash;
  const destination = readWorkspaceDestination();
  return destination?.kind === 'member' ? destinationHash(destination) : window.location.hash;
}

export function subscribeWorkspaceLocation(changed: () => void) {
  window.addEventListener('hashchange', changed);
  window.addEventListener('popstate', changed);
  return () => {
    window.removeEventListener('hashchange', changed);
    window.removeEventListener('popstate', changed);
  };
}

export function useWorkspaceLocation() {
  return useSyncExternalStore(subscribeWorkspaceLocation, () => window.location.href);
}

export function workspaceHref(hash: string, company?: string) {
  const fragment = '#' + hash.replace(/^#/, '');
  if (!usesWorkspacePaths()) return fragment;
  const current = readWorkspaceDestination();
  const destination = parseLegacyDestination(fragment);
  if (!destination) return fragment;
  const scope = company || (current?.kind === 'member' ? current.companyId : undefined);
  return destinationURL(destination, scope);
}

export function writeWorkspaceHistory(url: string, replace = false, state: object | null = null) {
  const oldURL = window.location.href;
  const newURL = new URL(url, oldURL).href;
  if (newURL === oldURL && !replace) return;
  if (replace) window.history.replaceState(state, '', newURL);
  else window.history.pushState(state, '', newURL);
  if (oldURL !== newURL)
    window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL }));
}

export function replaceWorkspaceHash(hash: string) {
  writeWorkspaceHistory(workspaceHref(hash), true);
}
