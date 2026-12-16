// T019: the mobile navigation snapshot (spaces, categories, favorites,
// collapsed sections). Same contract as the web hook: the server decides
// visibility and rights; this hook loads, caches (scoped by server, company
// and user; cleared by resetConnectScope via "connect_nav") and applies the
// user's own favorite and collapse changes optimistically.
import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "./client";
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
} from "../../shared/communication/spaces";

export function useConnectNav(company: string, user: string, enabled = true) {
  const key = navCacheKey({ serverOrigin: client.endpoint, companyId: company, userId: user });
  const [state, setState] = useState<{ key: string; nav: NavSnapshot }>(() => ({
    key,
    nav: readNavCache(key) ?? EMPTY_NAV,
  }));
  const live = useRef(key);
  live.current = key;
  const generation = useRef(0);
  const apply = useCallback((forKey: string, nav: NavSnapshot) => {
    if (live.current !== forKey) return;
    writeNavCache(forKey, nav);
    setState({ key: forKey, nav });
  }, []);
  const reload = useCallback(async () => {
    if (!enabled || !company || !user) return;
    const forKey = key;
    const current = ++generation.current;
    const session = client.generation;
    const raw = await client.request<Partial<NavSnapshot>>(`/companies/${company}${NAV_PATH}`);
    // A sign-out or account switch during the request drops the answer.
    if (current === generation.current && session === client.generation) apply(forKey, normalizeNav(raw));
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
        await client.request(`/companies/${company}${roomPreferencesPath(id)}`, "PATCH", { favorite });
      } finally {
        await reload().catch(() => {});
      }
    },
    [key, company, nav, apply, reload],
  );
  const toggleSection = useCallback(
    async (section: string, collapsed: boolean) => {
      const forKey = key;
      generation.current++;
      apply(forKey, withCollapsed(readNavCache(forKey) ?? nav, section, collapsed));
      try {
        await client.request(`/companies/${company}${NAV_SECTIONS_PATH}`, "PUT", { key: section, collapsed });
      } catch (e) {
        await reload().catch(() => {});
        throw e;
      }
    },
    [key, company, nav, apply, reload],
  );
  return { nav, reload, toggleFavorite, toggleSection };
}
