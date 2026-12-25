// A page that lies over another one, for example the details over a chat. The screen reader must hear only the top one.
// iPhone needs accessibilityViewIsModal for that. Android does not know it, so there everything beneath is hidden.
import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

type Pages = { open: readonly string[]; show: (id: string) => () => void };
const PagesContext = createContext<Pages | null>(null);

/** Around a page and all pages that can lie over it. */
export function OverPages({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<readonly string[]>([]);
  const show = useCallback((id: string) => {
    setOpen((now) => [...now, id]);
    return () => setOpen((now) => now.filter((other) => other !== id));
  }, []);
  const pages = useMemo(() => ({ open, show }), [open, show]);
  return <PagesContext.Provider value={pages}>{children}</PagesContext.Provider>;
}

const heard = (covered: boolean) => (covered ? ("no-hide-descendants" as const) : ("auto" as const));

/** The page at the bottom. */
export function BasePage({ children }: { children: ReactNode }) {
  const pages = useContext(PagesContext);
  return (
    <View importantForAccessibility={heard(!!pages?.open.length)} style={styles.base}>
      {children}
    </View>
  );
}

/** One page above. The newest is heard, the ones under it are not. */
export function OverPage({ children }: { children: ReactNode }) {
  const id = useId();
  const pages = useContext(PagesContext);
  const show = pages?.show;
  const top = pages?.open.at(-1);
  useLayoutEffect(() => show?.(id), [id, show]);
  return (
    <View
      accessibilityViewIsModal
      importantForAccessibility={heard(!!top && top !== id && !!pages?.open.includes(id))}
      style={styles.over}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: { flex: 1 },
  over: { ...StyleSheet.absoluteFill },
});
