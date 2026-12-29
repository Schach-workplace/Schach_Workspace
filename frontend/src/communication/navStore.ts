import { webEnv } from '@/webEnv';
// T019: the web navigation snapshot (spaces, categories, favorites, collapsed
// sections). The server decides visibility and rights; this hook only loads,
// caches (scoped, cleared by resetConnectScope via "connect_nav") and applies
// the user's own favorite and collapse changes optimistically.
//
// Freshness (T019 review item 7): there is no realtime frame for space and
// category changes, so the snapshot is reloaded when the window regains focus
// or becomes visible (throttled), and once whenever a room points to a space
// or category the snapshot does not list.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_NAV,
  NAV_PATH,
  NAV_SECTIONS_PATH,
  navCacheKey,
  navReloadThrottle,
  navScopeGeneration,
  normalizeNav,
  readNavCache,
  roomPreferencesPath,
  unknownNavRefs,
  withCollapsed,
  withFavorite,
  writeNavCache,
  type NavRoom,
  type NavSnapshot,
} from '../../../shared/communication/spaces';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

export function useConnectNav(
  company: string,
  user: string,
  command: Command,
  enabled = true,
  rooms: readonly NavRoom[] = [],
) {
  const key = navCacheKey({
    serverOrigin: webEnv.VITE_API_URL || window.location.origin,
    companyId: company,
    userId: user,
  });
  const [state, setState] = useState<{ key: string; nav: NavSnapshot }>(() => ({
    key,
    nav: readNavCache(key) ?? EMPTY_NAV,
  }));
  const commandRef = useRef(command);
  commandRef.current = command;
  const live = useRef(key);
  live.current = key;
  const generation = useRef(0);
  const apply = useCallback((forKey: string, nav: NavSnapshot, scope?: number) => {
    if (live.current !== forKey) return;
    // A snapshot requested before a scope reset (logout, company switch)
    // neither refills the cache nor reaches the screen.
    if (!writeNavCache(forKey, nav, scope)) return;
    setState({ key: forKey, nav });
  }, []);
  const [loaded, setLoaded] = useState('');
  const reload = useCallback(async () => {
    if (!enabled || !company || !user) return;
    const forKey = key;
    const current = ++generation.current;
    const scope = navScopeGeneration();
    const raw = await commandRef.current<Partial<NavSnapshot>>(NAV_PATH, undefined, 'GET');
    if (current === generation.current) {
      apply(forKey, normalizeNav(raw), scope);
      setLoaded(forKey);
    }
  }, [key, enabled, company, user, apply]);
  useEffect(() => {
    setState({ key, nav: readNavCache(key) ?? EMPTY_NAV });
    // A failed load keeps the cached (or empty) snapshot: rooms stay listed
    // in the default groups.
    void reload().catch(() => {});
  }, [key, reload]);
  useEffect(() => {
    if (!enabled) return;
    const allow = navReloadThrottle();
    allow(); // the mount load above counts as the first one
    const onFocus = () => {
      if (document.visibilityState !== 'hidden' && allow()) void reload().catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [enabled, reload]);
  const nav = state.key === key ? state.nav : (readNavCache(key) ?? EMPTY_NAV);
  // A room in an unknown space or category: reload once per new set.
  // Only after a snapshot for this scope has loaded (the mount load covers
  // the first render).
  const unknown = loaded === key ? unknownNavRefs(rooms, nav) : '';
  const asked = useRef('');
  useEffect(() => {
    if (!unknown || asked.current === unknown) return;
    asked.current = unknown;
    void reload().catch(() => {});
  }, [unknown, reload]);
  const toggleFavorite = useCallback(
    async (id: string, favorite: boolean) => {
      const forKey = key;
      generation.current++;
      apply(forKey, withFavorite(readNavCache(forKey) ?? nav, id, favorite));
      try {
        await commandRef.current(roomPreferencesPath(id), { favorite }, 'PATCH');
      } finally {
        await reload().catch(() => {});
      }
    },
    [key, nav, apply, reload],
  );
  const toggleSection = useCallback(
    async (section: string, collapsed: boolean) => {
      const forKey = key;
      generation.current++;
      apply(forKey, withCollapsed(readNavCache(forKey) ?? nav, section, collapsed));
      try {
        await commandRef.current(NAV_SECTIONS_PATH, { key: section, collapsed }, 'PUT');
      } catch (e) {
        await reload().catch(() => {});
        throw e;
      }
    },
    [key, nav, apply, reload],
  );
  return { nav, reload, toggleFavorite, toggleSection };
}
