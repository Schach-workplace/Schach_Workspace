// M7-T17.4: one space with its people and categories, read fresh for the page that changes it.
import { useCallback, useEffect, useState } from "react";
import {
  compareCategories,
  NAV_PATH,
  normalizeNav,
  spaceMembersPath,
  type NavCategory,
  type NavSnapshot,
  type NavSpace,
} from "../../../../../shared/communication/spaces";
import { client } from "../../../client";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export type SpaceMember = { userId: string; role: "manager" | "member"; displayName?: string };
type Known = { key: string; state: "ready" | "failed"; nav: NavSnapshot | null; members: SpaceMember[] };

/** @param id without it: a new space, then only the right to make one is read */
export function useSpace(id?: string) {
  const { company, foreground } = useWorkspace();
  const root = `/companies/${company}`;
  const key = `${root}:${id ?? ""}`;
  const [known, setKnown] = useState<Known | null>(null);

  const load = useCallback(async (): Promise<Known> => {
    try {
      const nav = normalizeNav(await client.request<Partial<NavSnapshot>>(root + NAV_PATH));
      const mine = id ? nav.spaces.find((one) => one.id === id && one.canManage) : undefined;
      const people = mine
        ? await client.request<{ members?: SpaceMember[] }>(root + spaceMembersPath(mine.id))
        : { members: [] };
      return { key, state: "ready", nav, members: people.members ?? [] };
    } catch {
      return { key, state: "failed", nav: null, members: [] };
    }
  }, [root, key, id]);
  // What is known stays when a later read gets no answer
  const take = useCallback(
    (next: Known) => setKnown((old) => (next.state === "failed" && old?.key === next.key && old.nav ? old : next)),
    [],
  );

  useEffect(() => {
    if (!foreground) return;
    let current = true;
    void load().then((next) => {
      if (current) take(next);
    });
    return () => {
      current = false;
    };
  }, [foreground, load, take]);

  const now = known?.key === key ? known : null;
  const space: NavSpace | undefined = now?.nav?.spaces.find((one) => one.id === id);
  const categories: NavCategory[] = (now?.nav?.categories ?? [])
    .filter(({ spaceId }) => spaceId === id)
    .sort(compareCategories);
  return {
    root,
    state: now?.state ?? ("loading" as const),
    canCreate: !!now?.nav?.canCreateSpace,
    space,
    categories,
    members: now?.members ?? [],
    /** Reads it again. True when the new state is here. */
    reload: async (): Promise<boolean> => {
      const next = await load();
      take(next);
      return next.state === "ready";
    },
  };
}
export type SpaceState = ReturnType<typeof useSpace>;
