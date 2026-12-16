// T019: the web navigation snapshot (spaces, categories, favorites, collapsed
// sections). The server decides visibility and rights; this hook only loads,
// caches (scoped, cleared by resetConnectScope via "connect_nav") and applies
// the user's own favorite and collapse changes optimistically.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_NAV,
  NAV_PATH,
  NAV_SECTIONS_PATH,
  navCacheKey,
  normalizeNav,
  readNavCache,
  roomPreferencesPath,
  withCollapsed,
  withFavorite,
  writeNavCache,
  type NavSnapshot,
} from '../../../shared/communication/spaces';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

export function useConnectNav(company: string, user: string, command: Command, enabled = true) {
  const key = navCacheKey({
    serverOrigin: import.meta.env.VITE_API_URL || window.location.origin,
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
  const apply = useCallback(
    (forKey: string, nav: NavSnapshot) => {
      if (live.current !== forKey) return;
      writeNavCache(forKey, nav);
      setState({ key: forKey, nav });
    },
    [],
  );
  const reload = useCallback(async () => {
    if (!enabled || !company || !user) return;
    const forKey = key;
    const current = ++generation.current;
    const raw = await commandRef.current<Partial<NavSnapshot>>(NAV_PATH, undefined, 'GET');
    if (current === generation.current) apply(forKey, normalizeNav(raw));
  }, [key, enabled, company, user, apply]);
  useEffect(() => {
    setState({ key, nav: readNavCache(key) ?? EMPTY_NAV });
    // A failed load keeps the cached (or empty) snapshot: rooms stay listed
    // in the default groups.
    void reload().catch(() => {});
  }, [key, reload]);
  const nav = state.key === key ? state.nav : (readNavCache(key) ?? EMPTY_NAV);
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
