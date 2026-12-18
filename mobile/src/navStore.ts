// T019: the mobile navigation snapshot (spaces, categories, favorites,
// collapsed sections). Same contract as the web hook: the server decides
// visibility and rights; this hook loads, caches (scoped by server, company
// and user; cleared by resetConnectScope via "connect_nav") and applies the
// user's own favorite and collapse changes optimistically.
//
// Freshness (T019 review item 7): `enabled` follows the app's foreground
// state, so returning to the app reloads the snapshot; a room that points to
// a space or category the snapshot does not list triggers one reload per new
// set of unknown references.
import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "./client";
import {
  EMPTY_NAV,
  NAV_PATH,
  NAV_SECTIONS_PATH,
  navCacheKey,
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
} from "../../shared/communication/spaces";

export function useConnectNav(
  company: string,
  user: string,
  enabled = true,
  rooms: readonly NavRoom[] = [],
) {
  const key = navCacheKey({ serverOrigin: client.endpoint, companyId: company, userId: user });
  const [state, setState] = useState<{ key: string; nav: NavSnapshot }>(() => ({
    key,
    nav: readNavCache(key) ?? EMPTY_NAV,
  }));
  const live = useRef(key);
  live.current = key;
  const generation = useRef(0);
  const apply = useCallback((forKey: string, nav: NavSnapshot, scope?: number) => {
    if (live.current !== forKey) return;
    // A snapshot requested before a scope reset neither refills the cache nor
    // reaches the screen.
    if (!writeNavCache(forKey, nav, scope)) return;
    setState({ key: forKey, nav });
  }, []);
  const [loaded, setLoaded] = useState("");
  const reload = useCallback(async () => {
    if (!enabled || !company || !user) return;
    const forKey = key;
    const current = ++generation.current;
    const session = client.generation;
    const scope = navScopeGeneration();
    const raw = await client.request<Partial<NavSnapshot>>(`/companies/${company}${NAV_PATH}`);
    // A sign-out or account switch during the request drops the answer.
    if (current === generation.current && session === client.generation) {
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
  const nav = state.key === key ? state.nav : (readNavCache(key) ?? EMPTY_NAV);
  const unknown = loaded === key ? unknownNavRefs(rooms, nav) : "";
  const asked = useRef("");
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
